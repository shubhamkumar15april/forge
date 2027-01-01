import "server-only";
import { queryKeys } from "../api/input";
import type { Context, Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { overviewAlertsSql, preferenceKey, shapeOverviewAlerts, type OverviewAlerts } from "./admin";
import { branchProjection } from "./branches";
import { brandProjection, type Brand } from "./branding";
import { sessionPayload } from "./identity/routes";
import { can, canOpenPage } from "../../lib/access/permissions";
import { unreadSql } from "./notifications";

/**
 * Everything the app shell needs when a page is opened, in one request and one
 * database round trip after the session check:
 *
 * - the session (same body as `GET /session`)
 * - the brand, or `null` when the browser's cached copy (`?brandVersion=`) is current
 * - the branch switcher list (`GET /branches`)
 * - the signed-in person's workspace preferences (`GET /me/preferences`)
 * - the header badges (`GET /overview/alerts`, front desk roles only)
 * - how many notifications are new (`GET /notifications` has the list)
 *
 * Before this, a fresh page load made five separate API calls (five Worker
 * invocations, five Postgres connections, five session checks) for the same data.
 */
type BootstrapRow = {
  brandVersion: number | null;
  branding: Brand | null;
  branches: unknown[] | null;
  prefs: Record<string, string> | null;
  alerts: { activeMembers: number; billing: boolean; maintenance: boolean; leads: boolean } | null;
  unread: number | null;
};

const workspaceKey = "workspace_preferences";

// $1 branch id and $2 branch day are shared with overviewAlertsSql, which is embedded as is.
const bootstrapSql = `
  SELECT
    (SELECT version FROM forge.brand_settings WHERE id=1) AS "brandVersion",
    (SELECT to_jsonb(r) FROM (SELECT ${brandProjection} FROM forge.brand_settings WHERE id=1) r
      WHERE r.version IS DISTINCT FROM $3::int) AS "branding",
    CASE WHEN $7::bool THEN coalesce((
      SELECT jsonb_agg(to_jsonb(r) - 'createdAt' ORDER BY r."isDefault" DESC, r."createdAt", r.id) FROM (
        SELECT ${branchProjection}, b.created_at AS "createdAt", (b.id=$1::text) AS "isCurrent",
          (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=b.id AND m.status='active') AS "activeMembers",
          (SELECT count(*)::int FROM forge.user_branches ub WHERE ub.branch_id=b.id) AS "staffCount"
        FROM forge.branches b WHERE $4::bool OR EXISTS
          (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$5::text)
      ) r), '[]'::jsonb) END AS "branches",
    CASE WHEN $7::bool THEN (
      SELECT coalesce(jsonb_object_agg(key, value::text), '{}'::jsonb) FROM forge.settings
      WHERE branch_id=$1::text AND key = ANY(ARRAY['${workspaceKey}', $6::text])
    ) END AS "prefs",
    CASE WHEN $8::bool THEN (SELECT to_jsonb(a) FROM (${overviewAlertsSql}) a) END AS "alerts",
    CASE WHEN $9::bool THEN ${unreadSql("$4", "$1", "$5")} END AS "unread"
`;

async function bootstrap(context: Context) {
  queryKeys(context, ["brandVersion"]);
  const rawVersion = context.query.get("brandVersion");
  const knownBrandVersion = rawVersion && /^\d{1,9}$/.test(rawVersion) ? Number(rawVersion) : null;
  const session = sessionPayload(context);
  const s = context.session;
  const b = s && context.branchCache?.id === s.branchId ? context.branchCache : null;
  const signedIn = Boolean(s && b && !s.mustChangePassword);
  const withAlerts = Boolean(signedIn && s && can(s, "desk.view"));
  const row = await context.db.one<BootstrapRow>(bootstrapSql, [
    signedIn ? b!.id : null,
    signedIn ? gymDay(b!.timeZone) : null,
    knownBrandVersion,
    s?.role === "owner",
    s?.userId ?? null,
    s ? preferenceKey(s.userId) : null,
    signedIn,
    withAlerts,
    Boolean(signedIn && s && canOpenPage(s, "/notifications")),
  ]);
  const prefs = row?.prefs ?? null;
  const personal = s && prefs ? prefs[preferenceKey(s.userId)] : undefined;
  const branchPreferencesJson = prefs?.[workspaceKey] ?? "{}";
  const overviewAlerts: OverviewAlerts | null = withAlerts && row?.alerts ? shapeOverviewAlerts(row.alerts) : null;
  return {
    session,
    brandingVersion: row?.brandVersion ?? 0,
    branding: row?.branding ?? null,
    branches: signedIn && row?.branches ? { currentBranchId: s!.branchId, items: row.branches } : null,
    preferences: signedIn && s ? {
      branchId: s.branchId, userId: s.userId, hasPersonalOverride: personal !== undefined, branchPreferencesJson,
      preferencesJson: personal ?? branchPreferencesJson,
    } : null,
    overviewAlerts,
    unreadNotifications: row?.unread ?? null,
  };
}

export const bootstrapRoutes: Route[] = [
  { method: "GET", path: "/bootstrap", access: "public", handler: bootstrap },
];
