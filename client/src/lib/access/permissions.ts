/**
 * What a staff member may do, one key per action a super admin can switch on or off.
 *
 * The five built-in roles keep their fixed access (`roles` below says who has what).
 * A custom role is a named list of these keys, given to a person per branch. The
 * server refuses anything the list leaves out; the browser hides it. Which API call
 * needs which key is in `server/domain/route-permissions.ts`, and a test keeps the
 * two in step.
 *
 * Actions only a super admin may ever do (branches, roles, gateway keys, erasing a
 * student) have no key here on purpose, so no custom role can include them.
 */
import { canOpenSection, sectionForHref } from "./sections";

type StaffRole = "owner" | "manager" | "reception" | "trainer";
export type OfficeRole = "manager" | "reception" | "trainer";

interface PermissionDefinition {
  key: string;
  label: string;
  /** Built-in roles that have it. */
  roles: readonly StaffRole[];
  /** Page(s) in the menu that need it. */
  hrefs?: readonly string[];
  /** Moves money or opens sensitive records; the role editor marks it. */
  sensitive?: boolean;
}

const all = ["owner", "manager", "reception", "trainer"] as const;
const desk = ["owner", "manager", "reception"] as const;
const management = ["owner", "manager"] as const;
const owner = ["owner"] as const;

export const PERMISSION_GROUPS = [
  { key: "desk", label: "Studio desk", permissions: [
    { key: "desk.view", label: "See the desk dashboard, including unpaid totals", roles: desk, hrefs: ["/overview", "/settings/desk"] },
    { key: "attendance.manage", label: "Check students in and see attendance", roles: desk, hrefs: ["/attendance"] },
    { key: "attendance.override", label: "Check in a student who has no active plan", roles: management },
    { key: "access.view", label: "See who can enter, and allow or block a student", roles: desk, hrefs: ["/access"] },
    { key: "access.rules", label: "Change door rules and a student's own entry times", roles: management },
  ] },
  { key: "students", label: "Students", permissions: [
    { key: "students.view", label: "See the student list and profiles", roles: all, hrefs: ["/members"] },
    { key: "students.edit", label: "Add and edit students and guardians", roles: desk, hrefs: ["/members/new"] },
    { key: "students.enrol", label: "Enrol, renew and pause students", roles: desk, hrefs: ["/enroll", "/renewals"] },
    { key: "students.cancel_enrolment", label: "Cancel an enrolment", roles: management },
    { key: "students.import", label: "Check a CSV file of students", roles: management, hrefs: ["/members/import"] },
    { key: "students.import_apply", label: "Add the students from a checked CSV file", roles: owner, sensitive: true },
  ] },
  { key: "classes", label: "Classes and batches", permissions: [
    { key: "classes.view", label: "See batches, classes and bookings", roles: all, hrefs: ["/classes", "/batches"] },
    { key: "classes.manage", label: "Schedule classes, book students, add students to batches", roles: desk, hrefs: ["/classes/new"] },
    { key: "batches.manage", label: "Create and edit batches, styles and levels", roles: management },
    { key: "chat.view", label: "Read and write in group chats", roles: all, hrefs: ["/chat"] },
    { key: "chat.manage", label: "Add or remove students from group chats and delete messages", roles: desk },
    { key: "live.host", label: "Run the live classes they are host or co-host of", roles: all, hrefs: ["/live"] },
    { key: "live.manage", label: "Schedule live classes, invite students and run every live class", roles: desk },
    { key: "live.record", label: "Save live class recordings on their own computer", roles: management, sensitive: true },
  ] },
  { key: "money", label: "Fees and money", permissions: [
    { key: "billing.view", label: "See invoices, payments and autopay", roles: desk, hrefs: ["/billing"] },
    { key: "billing.collect", label: "Create invoices, record payments, send payment links and set up autopay", roles: desk },
    { key: "billing.void", label: "Cancel an invoice", roles: management, sensitive: true },
    { key: "billing.refund", label: "Record refunds", roles: owner, sensitive: true },
    { key: "plans.view", label: "See fee plans", roles: desk, hrefs: ["/plans"] },
    { key: "plans.manage", label: "Create fee plans and change prices", roles: owner, sensitive: true },
    { key: "expenses.manage", label: "See and add expenses", roles: management, hrefs: ["/expenses"] },
    { key: "accounting.export", label: "Download the accounting file", roles: owner, sensitive: true },
  ] },
  { key: "growth", label: "Enquiries and reports", permissions: [
    { key: "leads.manage", label: "See and follow up enquiries", roles: desk, hrefs: ["/leads"] },
    { key: "reports.view", label: "See analytics, payment notifications and reports", roles: management, hrefs: ["/insights", "/reports", "/notifications"] },
  ] },
  { key: "studio", label: "Studio", permissions: [
    { key: "instructors.view", label: "See the instructor list", roles: desk, hrefs: ["/trainers"] },
    { key: "instructors.manage", label: "Add and edit instructors and their hours", roles: management },
    { key: "practice.manage", label: "Write practice plans and skill reviews for own students", roles: ["trainer"], hrefs: ["/workouts", "/assessments"] },
    { key: "inventory.view", label: "See costumes and merchandise", roles: desk, hrefs: ["/inventory"] },
    { key: "inventory.manage", label: "Change costume and merchandise stock", roles: management },
    { key: "equipment.view", label: "See equipment and update own tasks", roles: ["owner", "manager", "trainer"], hrefs: ["/assets"] },
    { key: "equipment.manage", label: "Add equipment and give out tasks", roles: management },
    { key: "announcements.manage", label: "Write announcements", roles: management },
    { key: "app.manage", label: "Manage the student app", roles: management, hrefs: ["/student-app"] },
    { key: "courses.manage", label: "Create courses and coupons, upload lessons, give courses to students", roles: management, hrefs: ["/courses"] },
    { key: "app.replies", label: "See who is coming to an app event", roles: all },
  ] },
  { key: "admin", label: "Administration", permissions: [
    { key: "messages.manage", label: "Queue student reminders and record message consent", roles: desk },
    { key: "messages.send", label: "Send the waiting reminders", roles: management },
    { key: "biometrics.manage", label: "Run biometric devices and match students to them", roles: management },
    { key: "settings.view", label: "See branch settings", roles: management, hrefs: ["/settings/branch", "/settings/integrations"] },
    { key: "staff.manage", label: "Create staff and student logins, and reset passwords", roles: management, hrefs: ["/accounts"], sensitive: true },
    { key: "audit.view", label: "Read the audit log", roles: owner, hrefs: ["/audit"], sensitive: true },
  ] },
] as const satisfies readonly { key: string; label: string; permissions: readonly PermissionDefinition[] }[];

export type Permission = (typeof PERMISSION_GROUPS)[number]["permissions"][number]["key"];

const definitions: readonly PermissionDefinition[] = PERMISSION_GROUPS.flatMap((group) => [...group.permissions]);
export const PERMISSION_KEYS = definitions.map((item) => item.key) as Permission[];
const known = new Set<string>(PERMISSION_KEYS);

export function rolePermissions(role: string | null | undefined): Permission[] {
  return definitions.filter((item) => (item.roles as readonly string[]).includes(role ?? "")).map((item) => item.key as Permission);
}

/**
 * What a custom role based on `base` may contain. Instructors only ever see their own
 * students, so an instructor-based role can narrow the instructor's access but not add to it.
 */
export function grantablePermissions(base: OfficeRole): Permission[] {
  if (base === "trainer") return rolePermissions("trainer");
  return PERMISSION_KEYS.filter((key) => key !== "practice.manage");
}

/** Some actions make no sense without the screen they live on, or the lists that screen reads. */
const NEEDS: Partial<Record<Permission, readonly Permission[]>> = {
  "attendance.manage": ["students.view"], "attendance.override": ["attendance.manage"], "access.rules": ["access.view"],
  "students.view": ["instructors.view"], "students.edit": ["students.view"],
  "students.enrol": ["students.view", "plans.view"], "students.cancel_enrolment": ["students.view"], "students.import_apply": ["students.import"],
  "classes.view": ["instructors.view"], "classes.manage": ["classes.view", "students.view"], "batches.manage": ["classes.view"], "chat.manage": ["chat.view", "students.view"],
  "live.manage": ["live.host", "classes.view", "students.view"], "live.record": ["live.host"],
  "billing.collect": ["billing.view", "students.view"], "billing.void": ["billing.view"], "billing.refund": ["billing.view"],
  "plans.manage": ["plans.view"], "instructors.manage": ["instructors.view"], "inventory.manage": ["inventory.view"],
  "equipment.manage": ["equipment.view"], "messages.send": ["messages.manage"], "practice.manage": ["students.view"], "courses.manage": ["students.view"],
};

/** Keeps known keys the base role may hold, in a stable order, and adds the screens they need. */
export function normalizePermissions(value: readonly unknown[], base: OfficeRole): Permission[] {
  const chosen = new Set(value.filter((item): item is Permission => typeof item === "string" && known.has(item)));
  // A Set visits what is added while it is being walked, so needs of needs are covered too.
  for (const key of chosen) for (const needed of NEEDS[key] ?? []) chosen.add(needed);
  return grantablePermissions(base).filter((key) => chosen.has(key));
}

export interface PermissionHolder {
  role?: string | null;
  /** Menu sections a super admin left on for a built-in role, or null for all of them. */
  sectionAccess?: readonly string[] | null;
  /** The keys of a custom role, or null for a built-in role. */
  permissions?: readonly string[] | null;
}

export function can(user: PermissionHolder | null | undefined, permission: Permission): boolean {
  if (!user?.role) return false;
  if (user.role === "owner") return true;
  if (user.permissions) return user.permissions.includes(permission);
  return (rolePermissions(user.role) as string[]).includes(permission);
}

/** The key a page needs, or null when any signed-in person may open it. */
export function permissionForHref(href: string): Permission | null {
  const path = href.split(/[?#]/)[0] ?? "";
  let best: { key: string; length: number } | null = null;
  for (const item of definitions) {
    for (const prefix of item.hrefs ?? []) {
      if ((path === prefix || path.startsWith(`${prefix}/`)) && (!best || prefix.length > best.length)) best = { key: item.key, length: prefix.length };
    }
  }
  return best ? (best.key as Permission) : null;
}

const OWNER_PAGES = ["/retention", "/admin", "/accounts/roles", "/settings/locations", "/settings/team"];

function customRoleCanOpen(permissions: readonly string[], href: string): boolean {
  const path = href.split(/[?#]/)[0] ?? "";
  if (OWNER_PAGES.some((page) => path === page || path.startsWith(`${page}/`))) return false;
  const key = permissionForHref(path);
  return key === null || permissions.includes(key);
}

/** Whether a menu item or shortcut leads somewhere this person may go. `roles` is the item's built-in role list. */
export function canOpenPage(user: PermissionHolder | null | undefined, href: string, roles?: readonly string[]): boolean {
  const role = user?.role;
  if (role && user.permissions) {
    if (href === "/portal") return role === "trainer";
    return customRoleCanOpen(user.permissions, href);
  }
  if (!canOpenSection(role, user?.sectionAccess, sectionForHref(href))) return false;
  if (roles) return Boolean(role && roles.includes(role));
  const key = permissionForHref(href);
  return key === null || can(user, key);
}

/** Where someone lands after signing in. */
export function homePage(user: PermissionHolder | null | undefined): string {
  if (user?.role === "trainer" || user?.role === "member") return "/portal";
  const permissions = user?.permissions;
  if (!permissions || permissions.includes("desk.view")) return "/overview";
  for (const item of definitions) if (item.hrefs?.[0] && permissions.includes(item.key)) return item.hrefs[0];
  return "/my-account";
}
