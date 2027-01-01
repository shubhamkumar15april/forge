import { identify, created, etag, matchVersion, type Context, type Route } from "../api/context";
import { choice, json, object, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { owners } from "../domain/access";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { normalizePermissions, PERMISSION_KEYS, type OfficeRole } from "../../lib/access/permissions";

/**
 * Custom staff roles. Only a super admin may read or change them. A role belongs to the whole
 * academy; which person holds it is stored per branch in `user_branches`, so someone can be a
 * branch admin in one branch and have a smaller role in another.
 */
const MAX_ROLES = 50;
const BASES = ["manager", "reception", "trainer"] as const;

type StaffRole = { id: string; name: string; description: string | null; baseRole: OfficeRole; permissions: string[]; version: number };
const fields = `r.id,r.name,r.description,r.base_role AS "baseRole",r.permissions,r.version`;

function roleInput(body: Data) {
  const baseRole = choice(body.baseRole, "baseRole", BASES);
  if (!Array.isArray(body.permissions)) invalid("permissions must be a list.");
  if (body.permissions.some((key) => !(PERMISSION_KEYS as unknown[]).includes(key))) invalid("One or more permissions are not recognised.");
  const permissions = normalizePermissions(body.permissions, baseRole);
  if (!permissions.length) invalid("Choose at least one thing this role can do.");
  return { name: string(body.name, "Role name", 60), description: optional(body.description, "Description", 200), baseRole, permissions };
}

async function nameIsFree(context: Context, name: string, ownId = "") {
  if (["super admin", "branch admin", "front desk", "instructor", "student"].includes(name.toLowerCase())) {
    conflict("That is the name of a built-in role. Choose another name.");
  }
  if (await context.db.one("SELECT 1 FROM forge.staff_roles WHERE lower(name)=lower($1) AND id<>$2", [name, ownId])) {
    conflict("A role with this name already exists.");
  }
}

async function listRoles(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows(`
    SELECT ${fields},(SELECT count(DISTINCT ub.user_id)::int FROM forge.user_branches ub WHERE ub.staff_role_id=r.id) AS "peopleCount"
    FROM forge.staff_roles r ORDER BY lower(r.name) LIMIT ${MAX_ROLES}
  `);
  return { items };
}

async function createRole(context: Context) {
  const actor = identify(context);
  const next = roleInput(await json(context));
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-staff-roles'))");
    const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.staff_roles");
    if ((count?.n ?? 0) >= MAX_ROLES) conflict(`Keep at most ${MAX_ROLES} custom roles. Delete one you no longer use.`);
    await nameIsFree(context, next.name);
    const roleId = id("role");
    await insert(context.db, "staff_roles", {
      id: roleId, name: next.name, description: next.description, base_role: next.baseRole, permissions: next.permissions,
      version: 1, created_by: actor.userId, created_at: new Date(), updated_by: actor.userId, updated_at: new Date(),
    });
    await audit(context, "staff_role.created", "staff_role", roleId, { name: next.name, baseRole: next.baseRole, permissions: next.permissions });
    return created(context, "/roles", { id: roleId, ...next, version: 1, peopleCount: 0 });
  });
}

async function lockedRole(context: Context): Promise<StaffRole> {
  const role = await context.db.one<StaffRole>(`SELECT ${fields} FROM forge.staff_roles r WHERE r.id=$1 FOR UPDATE`, [context.params.id]);
  if (!role) missing("Role not found.");
  matchVersion(context, role.version);
  return role;
}

/** Takes effect on each person's next click: the session check reads the role every time. */
async function updateRole(context: Context) {
  const actor = identify(context);
  const next = roleInput(await json(context));
  return context.db.transaction(async () => {
    const role = await lockedRole(context);
    await nameIsFree(context, next.name, role.id);
    if ((next.baseRole === "trainer") !== (role.baseRole === "trainer")
      && await context.db.one("SELECT 1 FROM forge.user_branches WHERE staff_role_id=$1 LIMIT 1", [role.id])) {
      conflict("People already have this role. Make a new role instead of switching it between office staff and instructor.");
    }
    await context.db.rows(`
      UPDATE forge.staff_roles SET name=$2,description=$3,base_role=$4,permissions=$5::text[],version=version+1,updated_by=$6,updated_at=now() WHERE id=$1
    `, [role.id, next.name, next.description, next.baseRole, next.permissions, actor.userId]);
    await audit(context, "staff_role.updated", "staff_role", role.id, {
      name: next.name,
      added: next.permissions.filter((key) => !role.permissions.includes(key)),
      removed: role.permissions.filter((key) => !(next.permissions as string[]).includes(key)),
    });
    etag(context, role.version + 1);
    return { id: role.id, ...next, version: role.version + 1 };
  });
}

async function deleteRole(context: Context) {
  return context.db.transaction(async () => {
    const role = await lockedRole(context);
    if (await context.db.one("SELECT 1 FROM forge.user_branches WHERE staff_role_id=$1 LIMIT 1", [role.id])) {
      conflict("People still have this role. Give them another role first.", "role-in-use");
    }
    await context.db.rows("DELETE FROM forge.staff_roles WHERE id=$1", [role.id]);
    await audit(context, "staff_role.deleted", "staff_role", role.id, { name: role.name });
    return { deleted: true };
  });
}

/** Sets which custom role a person has in each of their branches; `null` goes back to the built-in role. */
async function assignRoles(context: Context) {
  const body = await json(context);
  if (!Array.isArray(body.assignments) || !body.assignments.length || body.assignments.length > 100) invalid("assignments must be a list.");
  const wanted = new Map(body.assignments.map((item) => {
    const row = object(item);
    return [string(row.branchId, "branchId", 64), optional(row.staffRoleId, "staffRoleId", 64)] as const;
  }));
  return context.db.transaction(async () => {
    const target = await context.db.one<{ id: string; role: string; version: number }>(
      "SELECT id,role,version FROM forge.users WHERE id=$1 FOR UPDATE", [context.params.id]);
    if (!target) missing("User not found.");
    matchVersion(context, target.version);
    if (!(BASES as readonly string[]).includes(target.role)) invalid("Only branch admins, front desk staff and instructors can have a custom role.");
    const branches = [...wanted.keys()];
    const assigned = await context.db.rows("SELECT branch_id FROM forge.user_branches WHERE user_id=$1 AND branch_id=ANY($2::text[])", [target.id, branches]);
    if (assigned.length !== branches.length) invalid("Give this person access to the branch before choosing a role there.");
    const roleIds = [...new Set([...wanted.values()].filter((value): value is string => value !== null))];
    const roles = await context.db.rows<{ id: string; name: string; baseRole: string }>(
      `SELECT id,name,base_role AS "baseRole" FROM forge.staff_roles WHERE id=ANY($1::text[]) FOR SHARE`, [roleIds]);
    if (roles.length !== roleIds.length) invalid("One of the chosen roles no longer exists.");
    // An instructor login is tied to an instructor profile, so the two kinds cannot be mixed.
    if (roles.some((role) => (role.baseRole === "trainer") !== (target.role === "trainer"))) {
      invalid(target.role === "trainer" ? "Choose a role that is based on Instructor." : "Choose a role that is based on Branch admin or Front desk.");
    }
    await context.db.rows(`
      UPDATE forge.user_branches ub SET staff_role_id=a.role_id
      FROM unnest($2::text[],$3::text[]) a(branch_id,role_id) WHERE ub.user_id=$1 AND ub.branch_id=a.branch_id
    `, [target.id, branches, [...wanted.values()]]);
    await context.db.rows("UPDATE forge.users SET version=version+1 WHERE id=$1", [target.id]);
    const names = new Map(roles.map((role) => [role.id, role.name]));
    await audit(context, "user.staff_role_updated", "user", target.id, {
      roles: Object.fromEntries([...wanted].map(([branchId, roleId]) => [branchId, roleId ? names.get(roleId) : "built-in"])),
    });
    etag(context, target.version + 1);
    return { id: target.id, version: target.version + 1, staffRoles: [...wanted].map(([branchId, staffRoleId]) => ({ branchId, staffRoleId })) };
  });
}

export const staffRoleRoutes: Route[] = [
  { method: "GET", path: "/roles", access: owners, handler: listRoles },
  { method: "POST", path: "/roles", access: owners, handler: createRole },
  { method: "PUT", path: "/roles/{id}", access: owners, handler: updateRole },
  { method: "DELETE", path: "/roles/{id}", access: owners, handler: deleteRole },
  { method: "PUT", path: "/users/{id}/roles", access: owners, handler: assignRoles },
];
