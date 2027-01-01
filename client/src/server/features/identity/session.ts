import "server-only";
import type { NextRequest } from "next/server";
import { identify, type Context } from "../../api/context";
import { json, string } from "../../api/input";
import { apiPrefix } from "../../api/paths";
import { forbidden, missing, Problem } from "../../api/problem";
import { roles, type Role, type Session } from "../../domain/access";
import { hash, safeEqual, signature, token } from "../../platform/crypto";
import { insert } from "../../platform/postgres";
import { authClient, verifiedAuthClaims } from "../../platform/supabase-auth";
import { audit } from "../../services/audit";
import { normalizeSectionAccess } from "../../../lib/access/sections";

export const sessionCookie = "forge_session";
const csrfCookie = "forge_csrf";

export function hasValidSessionCookie(request: NextRequest): boolean {
  const raw = request.cookies.get(sessionCookie)?.value;
  return Boolean(raw && /^[\w-]{43}$/.test(raw));
}

export function validateCsrfRequest(request: NextRequest): string | null {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return null;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const fetchSite = request.headers.get("sec-fetch-site");
  const supplied = request.headers.get("x-csrf-token") ?? "";
  const allowedOrigins = new Set<string>([request.nextUrl.origin]);
  const extraOrigins = process.env.FORGE_ALLOWED_ORIGINS?.split(",").map(s => s.trim()).filter(Boolean) ?? [];
  for (const candidate of extraOrigins) {
    try {
      allowedOrigins.add(new URL(candidate).origin);
    } catch {
      // Ignore malformed env entries
    }
  }
  const trustProxy = process.env.FORGE_TRUST_PROXY?.trim().toLowerCase() === "true";
  if (trustProxy && host && /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host)) {
    allowedOrigins.add(`https://${host}`);
    if (["localhost", "127.0.0.1"].includes(host.split(":")[0] ?? "")) {
      allowedOrigins.add(`http://${host}`);
    }
  }
  const sameOrigin = !origin || allowedOrigins.has(origin);
  const current = request.cookies.get(csrfCookie)?.value;
  if (fetchSite === "cross-site" || !sameOrigin || !current || !/^[\w-]{43}$/.test(current)
    || !safeEqual(supplied, signature(`csrf:${current}`))) {
    throw new Problem(403, "csrf-validation-failed", "The security token is missing or invalid. Refresh and retry.");
  }
  return supplied;
}

export function refreshCsrf(context: Context, rotate = false): void {
  const current = context.request.cookies.get(csrfCookie)?.value;
  const raw = !rotate && current && /^[\w-]{43}$/.test(current) ? current : token();
  if (raw !== current) context.cookie(csrfCookie, raw);
  context.csrfToken = signature(`csrf:${raw}`);
}

export function csrf(context: Context): void {
  if (["GET", "HEAD", "OPTIONS"].includes(context.request.method)) {
    const path = context.request.nextUrl.pathname;
    if (path === `${apiPrefix}/session` || path === `${apiPrefix}/bootstrap`) refreshCsrf(context);
    return;
  }
  const supplied = validateCsrfRequest(context.request);
  if (supplied) context.csrfToken = supplied;
}

function seconds(name: string, number: number, multiplier: number): number {
  const value = Number(process.env[name] ?? number);
  if (!Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger(value * multiplier)) throw new Error(`Invalid ${name}`);
  return value * multiplier;
}

function idleSeconds() { return seconds("FORGE_SESSION_IDLE_MINUTES", 30, 60); }
function absoluteSeconds() { return seconds("FORGE_SESSION_ABSOLUTE_HOURS", 12, 3600); }

/**
 * "web" is the portal on shared desk PCs: short sessions. "app" is the student app
 * on the student's own phone: signed in for weeks. Only student logins may use "app".
 */
export type ClientKind = "web" | "app";
function appIdleSeconds() { return seconds("FORGE_APP_SESSION_IDLE_DAYS", 60, 86400); }
function appAbsoluteSeconds() { return seconds("FORGE_APP_SESSION_ABSOLUTE_DAYS", 180, 86400); }

type SessionBranchColumns = {
  branchTimeZone: string; branchCurrency: string; branchDefaultCountryCode: string;
  branchFinancialYearStartMonth: number; branchIsDefault: boolean; branchVersion: number;
  staffRoleBase: Role | null;
};

export async function authenticate(context: Context): Promise<void> {
  const raw = context.request.cookies.get(sessionCookie)?.value;
  if (!raw || !/^[\w-]{43}$/.test(raw)) return;
  const claims = await verifiedAuthClaims(context);
  if (!claims) {
    context.cookie(sessionCookie, "", 0);
    return;
  }
  const row = await context.db.one<Session & SessionBranchColumns>(`
    WITH valid AS (
      SELECT s.id, u.id AS "userId", u.role, b.id AS "branchId", b.name AS "branchName",
        u.display_name AS "displayName", u.email, u.must_change_password AS "mustChangePassword",
        u.member_id AS "memberId", u.trainer_id AS "trainerId", u.auth_user_id AS "authUserId",
        s.auth_session_id AS "authSessionId", s.absolute_expires_at AS "expiresAt",
        u.section_access AS "sectionAccess",
        b.staff_role_id AS "staffRoleId", b.staff_role_name AS "staffRoleName", b.staff_role_base AS "staffRoleBase",
        b.staff_role_permissions AS "permissions",
        b.time_zone AS "branchTimeZone", b.currency AS "branchCurrency",
        b.default_country_code AS "branchDefaultCountryCode",
        b.financial_year_start_month AS "branchFinancialYearStartMonth",
        b.is_default AS "branchIsDefault", b.version AS "branchVersion"
      FROM forge.sessions s
      JOIN forge.users u ON u.id=s.user_id
      JOIN LATERAL (
        SELECT b.id, b.name, b.time_zone, b.currency, b.default_country_code, b.financial_year_start_month,
          b.is_default, b.version, sr.id AS staff_role_id, sr.name AS staff_role_name, sr.base_role AS staff_role_base,
          sr.permissions AS staff_role_permissions
        FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id
        LEFT JOIN forge.staff_roles sr ON sr.id=ub.staff_role_id AND u.role IN ('manager','reception','trainer')
        WHERE ub.user_id=u.id ORDER BY (b.id=s.active_branch_id) DESC NULLS LAST, b.is_default DESC, b.created_at, b.id LIMIT 1
      ) b ON true
      WHERE s.id=$1 AND u.auth_user_id=$2 AND s.auth_session_id=$3 AND s.revoked_at IS NULL
        AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
        AND u.status='active' AND NOT u.auth_change_pending
    ),
    touched AS (
      UPDATE forge.sessions s
      SET last_seen_at=now(), idle_expires_at=least(s.absolute_expires_at,
        now()+make_interval(secs=>CASE WHEN s.client_kind='app' THEN $5::int ELSE $4::int END))
      FROM valid v
      WHERE s.id=v.id AND s.revoked_at IS NULL AND s.last_seen_at <= now()-interval '60 seconds'
    )
    SELECT * FROM valid
  `, [hash(raw), claims.authUserId, claims.authSessionId, idleSeconds(), appIdleSeconds()]);
  if (row && roles.includes(row.role)) {
    const {
      branchTimeZone, branchCurrency, branchDefaultCountryCode, branchFinancialYearStartMonth, branchIsDefault, branchVersion,
      staffRoleBase, ...userSession
    } = row;
    // Handlers scope rows by role (an instructor sees only their own students), so a custom role
    // acts as the role it is based on; what it may do comes from its permission keys.
    if (staffRoleBase) userSession.role = staffRoleBase;
    context.session = userSession;
    // Most handlers need the active branch too; keep it so they skip a second query.
    context.branchCache = {
      id: userSession.branchId, name: userSession.branchName, timeZone: branchTimeZone, currency: branchCurrency,
      defaultCountryCode: branchDefaultCountryCode, financialYearStartMonth: branchFinancialYearStartMonth,
      isDefault: branchIsDefault, version: branchVersion,
    };
    return;
  }
  if (await signedInElsewhere(context, hash(raw), claims.authUserId)) {
    // The cookie stays until the next sign-in, so every request gives this reason, not only the first.
    context.signedInElsewhere = true;
    return;
  }
  context.cookie(sessionCookie, "", 0);
}

/**
 * Whether a student's sign-in ended because they signed in on another device. Runs only
 * after a sign-in was refused, so it costs working sessions nothing. Ended sessions are
 * deleted after a week; a phone that was offline for longer is recognised by the
 * student's other, live session.
 */
async function signedInElsewhere(context: Context, sessionId: string, authUserId: string): Promise<boolean> {
  return Boolean(await context.db.one(`
    SELECT 1 FROM forge.users u WHERE u.auth_user_id=$2 AND u.role='member' AND EXISTS (
      SELECT 1 FROM forge.sessions s WHERE s.user_id=u.id AND (
        (s.id=$1 AND s.revoke_reason='signed_in_elsewhere')
        OR (s.id<>$1 AND s.revoked_at IS NULL AND s.idle_expires_at>now() AND s.absolute_expires_at>now())))
  `, [sessionId, authUserId]));
}

export function sessionUser(
  id: string, displayName: string, role: Role, sectionAccess: string[] | null = null,
  custom: { permissions?: string[] | null; staffRoleName?: string | null } = {},
) {
  return {
    id, displayName, role,
    // Only a custom role sends its keys; the browser knows what the built-in roles may do.
    permissions: custom.permissions ?? null, roleName: custom.permissions ? custom.staffRoleName ?? null : null,
    sectionAccess: role === "owner" || custom.permissions ? null : normalizeSectionAccess(sectionAccess),
  };
}

export type User = {
  id: string;
  display_name: string;
  role: Role;
  auth_user_id: string;
  email: string;
  mfa_enabled: boolean;
  must_change_password: boolean;
  status: string;
  auth_change_pending: boolean;
  auth_password_version: string | null;
  auth_self_change: string | null;
  section_access?: string[] | null;
  locked_until: Date | null;
};

/** Students use one device at a time: a new sign-in ends the others. Staff may use several. */
async function endOtherDevices(context: Context, userId: string): Promise<void> {
  const ended = await context.db.rows(
    "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='signed_in_elsewhere' WHERE user_id=$1 AND revoked_at IS NULL AND least(idle_expires_at,absolute_expires_at)>now() RETURNING id", [userId]);
  // Alerts can show fees, so they stop on the old device too. The app turns its own back on after signing in.
  if (ended.length) await context.db.rows("DELETE FROM forge.push_subscriptions WHERE user_id=$1", [userId]);
}

/** Starts a session. Call it inside a transaction that has locked the user's row. */
export async function issue(context: Context, user: User, authSessionId: string, preferredBranch?: string, client: ClientKind = "web") {
  const branch = await context.db.one<{ id: string; roleName: string | null; baseRole: Role | null; permissions: string[] | null }>(`
    SELECT b.id,sr.name AS "roleName",sr.base_role AS "baseRole",sr.permissions
    FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id
    LEFT JOIN forge.staff_roles sr ON sr.id=ub.staff_role_id AND $3::text IN ('manager','reception','trainer') WHERE ub.user_id=$1
    ORDER BY (b.id=$2) DESC NULLS LAST, b.is_default DESC, b.created_at, b.id LIMIT 1
  `, [user.id, preferredBranch ?? null, user.role]);
  if (!branch) forbidden("This account has no branch assignment.");
  if (user.role === "member") await endOtherDevices(context, user.id);
  const raw = token();
  const createdAt = new Date();
  const lifetime = client === "app" ? appAbsoluteSeconds() : absoluteSeconds();
  const idle = client === "app" ? appIdleSeconds() : idleSeconds();
  const expiresAt = new Date(+createdAt + lifetime * 1000);
  await insert(context.db, "sessions", {
    id: hash(raw), user_id: user.id, active_branch_id: branch.id, auth_session_id: authSessionId,
    created_at: createdAt, last_seen_at: createdAt, absolute_expires_at: expiresAt,
    idle_expires_at: new Date(Math.min(+expiresAt, +createdAt + idle * 1000)), client_kind: client,
    client_summary: (context.request.headers.get("user-agent") ?? "").slice(0, 180),
  });
  context.cookie(sessionCookie, raw, lifetime);
  refreshCsrf(context, true);
  return {
    user: sessionUser(user.id, user.display_name, branch.baseRole ?? user.role, user.section_access ?? null,
      { permissions: branch.permissions, staffRoleName: branch.roleName }),
    mustChangePassword: user.must_change_password, expiresAt, csrfToken: context.csrfToken,
  };
}

export async function logout(context: Context) {
  const user = identify(context);
  await context.db.rows("UPDATE forge.sessions SET revoked_at=now(),revoke_reason='logout' WHERE id=$1 AND revoked_at IS NULL", [user.id]);
  await authClient(context).signOut({ scope: "local" });
  context.cookie(sessionCookie, "", 0);
  refreshCsrf(context, true);
  return { csrfToken: context.csrfToken };
}

export async function switchBranch(context: Context) {
  const session = identify(context);
  const { branchId } = await json(context);
  const branch = await context.db.one<{ id: string; name: string; currency: string; time_zone: string }>(
    "SELECT id,name,currency,time_zone FROM forge.branches WHERE id=$1", [string(branchId, "branchId", 64)],
  );
  if (!branch) missing("Branch not found.");
  return context.db.transaction(async () => {
    if (session.role === "owner") {
      await context.db.rows("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [session.userId, branch.id]);
    }
    if (!await context.db.one("SELECT 1 FROM forge.user_branches WHERE user_id=$1 AND branch_id=$2 FOR SHARE", [session.userId, branch.id])) {
      forbidden("You do not have access to the selected branch.");
    }
    if (!await context.db.one("UPDATE forge.sessions SET active_branch_id=$2 WHERE id=$1 AND revoked_at IS NULL RETURNING id", [session.id, branch.id])) {
      missing("Active session not found.");
    }
    await audit(context, "auth.branch_switched", "branch", branch.id, { branchName: branch.name }, { ...session, branchId: branch.id });
    return { branchId: branch.id, branchName: branch.name, currency: branch.currency, timeZone: branch.time_zone };
  });
}
