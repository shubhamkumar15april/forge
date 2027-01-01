import type { Permission } from "../../lib/access/permissions";

/**
 * Which permission each API call needs when the caller has a custom role.
 *
 * Built-in roles are still checked against the route's own `access` list. Every route that
 * needs a sign-in must appear here once: a test fails when one is missing or when a built-in
 * role's access and its permission keys disagree, and an unlisted route is refused.
 */
const BY_PERMISSION: Record<Permission, readonly string[]> = {
  "desk.view": ["GET /overview", "GET /overview/alerts"],
  "attendance.manage": ["POST /check-ins", "GET /attendance", "GET /integrations/biometrics/punches", "POST /integrations/biometrics/punches/{id}/resolve"],
  "attendance.override": ["POST /check-ins/overrides"],
  "access.view": [
    "GET /access/policy", "GET /access/summary", "GET /access/members", "GET /access/members/{id}", "POST /access/members/{id}/check",
    "POST /access/members/{id}/overrides", "GET /access/overrides", "POST /access/overrides/{id}/revoke",
  ],
  "access.rules": ["PUT /access/policy", "PUT /access/members/{id}/windows"],
  "students.view": ["GET /members", "GET /members/{id}", "GET /members/{id}/files/{kind}", "GET /members/{id}/consents", "GET /members/{id}/messaging-consent"],
  "students.edit": [
    "POST /members", "PATCH /members/{id}", "GET /members/{id}/history", "PUT /members/{id}/date-of-birth", "GET /members/{id}/guardians",
    "POST /members/{id}/guardians", "PATCH /members/{id}/guardians/{guardianId}", "DELETE /members/{id}/guardians/{guardianId}",
    "POST /members/{id}/trainer", "POST /members/{id}/app-login", "POST /member-files",
  ],
  "students.enrol": [
    "POST /enrollments", "GET /renewals", "POST /memberships/{id}/renew", "POST /memberships/{id}/freeze", "POST /memberships/{id}/resume",
    "POST /memberships/{id}/freezes/{freezeId}/cancel", "POST /memberships/{id}/follow-ups", "POST /memberships/{id}/follow-ups/{followUpId}/close",
  ],
  "students.cancel_enrolment": ["POST /memberships/{id}/cancel"],
  "students.import": ["POST /imports/members/preview"],
  "students.import_apply": ["POST /imports/{id}/apply"],
  "classes.view": [
    "GET /classes", "GET /classes/{id}", "GET /classes/{id}/bookings", "GET /batches", "GET /batches/{id}", "GET /dance-styles", "GET /dance-levels",
  ],
  "classes.manage": [
    "POST /classes", "PATCH /classes/{id}", "POST /classes/{id}/cancel", "POST /bookings", "POST /bookings/{id}/cancel",
    "POST /batches/{id}/sessions", "POST /batches/{id}/students", "POST /batches/{id}/students/{memberId}/remove",
  ],
  "batches.manage": [
    "POST /batches", "PATCH /batches/{id}", "POST /dance-styles", "PATCH /dance-styles/{id}", "POST /dance-levels", "PATCH /dance-levels/{id}",
  ],
  "chat.view": [
    "GET /chat/groups", "POST /chat/groups/{id}/ticket", "POST /chat/groups/{id}/files", "GET /chat/groups/{id}/students",
  ],
  "chat.manage": [
    "POST /chat/groups", "POST /chat/groups/{id}/remove", "POST /chat/groups/{id}/students", "POST /chat/groups/{id}/students/{memberId}/remove", "POST /chat/groups/{id}/messages/{seq}/remove",
  ],
  "live.host": ["GET /meetings", "GET /meetings/{id}", "POST /meetings/{id}/ticket", "POST /meetings/{id}/end"],
  "live.manage": [
    "POST /meetings", "PUT /meetings/video", "GET /meetings/people", "PATCH /meetings/{id}", "POST /meetings/{id}/cancel", "POST /meetings/{id}/remind", "POST /meetings/{id}/invites",
  ],
  // Recording happens on the host's own computer; the ticket says whether the room allows it.
  "live.record": [],
  "billing.view": [
    "GET /invoices", "GET /invoices/{id}", "GET /payments", "GET /payments/{id}", "GET /payment-links", "GET /autopay",
  ],
  "billing.collect": [
    "POST /invoices", "GET /payments/collectors", "POST /payments", "POST /payments/{id}/allocate", "POST /invoices/{id}/payment-link", "POST /payment-links/{id}/check",
    "POST /payment-links/{id}/cancel", "POST /autopay", "POST /autopay/{id}/check", "POST /autopay/{id}/cancel",
  ],
  "billing.void": ["POST /invoices/{id}/void"],
  "billing.refund": ["POST /payments/{id}/refunds"],
  "plans.view": ["GET /plans", "GET /plans/{id}"],
  "plans.manage": ["POST /plans", "PATCH /plans/{id}", "POST /plans/{id}/archive", "POST /plans/{id}/versions"],
  "expenses.manage": ["GET /expenses", "POST /expenses", "POST /expenses/{id}/void"],
  "accounting.export": ["GET /integrations/accounting/export"],
  "leads.manage": [
    "GET /leads", "POST /leads", "GET /leads/{id}", "PATCH /leads/{id}", "POST /leads/{id}/activities", "POST /leads/{id}/convert", "POST /leads/{id}/stage",
  ],
  "reports.view": ["GET /insights/summary", "GET /insights/attention-list", "GET /insights/analytics", "GET /reports/{name}", "GET /notifications", "GET /notifications/{id}", "POST /notifications/read"],
  "instructors.view": ["GET /trainers"],
  "instructors.manage": [
    "POST /trainers", "PATCH /trainers/{id}", "POST /trainers/{id}/availability", "DELETE /trainers/{id}/availability/{availabilityId}",
  ],
  "practice.manage": [
    "GET /members/{id}/assessments", "POST /members/{id}/assessments", "GET /members/{id}/workout-plans", "POST /members/{id}/workout-plans",
    "POST /workout-plans/{id}/versions", "POST /workout-plans/{id}/versions/{versionId}/publish",
  ],
  "inventory.view": ["GET /inventory"],
  "inventory.manage": ["POST /inventory", "POST /inventory/{id}/movements"],
  "equipment.view": ["GET /assets", "GET /maintenance", "PATCH /maintenance/{id}"],
  "equipment.manage": ["POST /assets", "PATCH /assets/{id}", "POST /maintenance"],
  "announcements.manage": ["POST /announcements", "PATCH /announcements/{id}"],
  "app.manage": [
    "GET /app/content", "PUT /app/settings", "POST /app/banners", "PATCH /app/banners/{id}", "DELETE /app/banners/{id}", "POST /app/events",
    "PATCH /app/events/{id}", "DELETE /app/events/{id}", "POST /app/media", "GET /app/items", "POST /app/items", "PATCH /app/items/{id}",
    "DELETE /app/items/{id}", "GET /app/slots", "POST /app/slots", "PATCH /app/slots/{id}", "DELETE /app/slots/{id}", "GET /app/bookings",
    "POST /app/bookings/{id}/cancel", "GET /app/leave", "PATCH /app/leave/{id}",
  ],
  "courses.manage": [
    "GET /courses", "POST /courses", "PUT /courses/order", "GET /courses/{id}", "PATCH /courses/{id}", "DELETE /courses/{id}", "POST /courses/{id}/lessons",
    "PUT /courses/{id}/order", "PATCH /courses/lessons/{id}", "DELETE /courses/lessons/{id}", "POST /courses/media", "POST /courses/videos", "GET /courses/videos/{id}",
    "DELETE /courses/videos/{id}", "POST /courses/videos/{id}/links", "POST /courses/videos/{id}/finish", "GET /courses/coupons", "POST /courses/coupons",
    "PATCH /courses/coupons/{id}", "DELETE /courses/coupons/{id}", "GET /courses/{id}/students", "POST /courses/{id}/students",
    "POST /courses/{id}/students/{memberId}/remove",
  ],
  "app.replies": ["GET /app/events/{id}/replies"],
  "messages.manage": ["PUT /members/{id}/messaging-consent", "GET /integrations/reminders", "POST /integrations/reminders"],
  "messages.send": ["POST /integrations/reminders/dispatch"],
  "biometrics.manage": [
    "GET /integrations/biometrics", "GET /integrations/biometrics/commands", "POST /integrations/biometrics/device-users",
    "POST /integrations/biometrics/devices/sync", "POST /integrations/biometrics/devices/{serial}/pull-logs",
    "POST /integrations/biometrics/devices/{serial}/sync-time", "GET /integrations/biometrics/mappings", "POST /integrations/biometrics/mappings",
    "DELETE /integrations/biometrics/mappings/{id}", "POST /integrations/biometrics/mappings/{id}/resync",
    "POST /integrations/biometrics/punches/ingest", "POST /integrations/biometrics/reconcile-all",
  ],
  "settings.view": ["GET /settings", "GET /notifications/settings", "GET /integrations/providers", "GET /integrations/payments/webhooks"],
  "staff.manage": [
    "GET /users", "POST /users", "PATCH /users/{id}", "POST /users/{id}/disable", "POST /users/{id}/enable", "POST /users/{id}/reset-password",
  ],
  "audit.view": ["GET /audit"],
};

/** Open to anyone signed in: their own account, and things every role may read. */
export const SIGNED_IN_ROUTES: readonly string[] = [
  "POST /auth/change-password", "POST /auth/logout", "POST /auth/switch-branch", "GET /auth/mfa/status", "GET /branches", "GET /preferences",
  "GET /me/preferences", "PUT /me/preferences", "DELETE /me/preferences", "GET /announcements", "GET /app/media/{branchId}/{file}",
  // The handler lets only people in the group through.
  "GET /chat/files/{branchId}/{groupId}/{file}",
  "GET /trainers/{id}", "GET /trainers/{id}/availability", "GET /push/key", "POST /push/subscriptions", "POST /push/subscriptions/remove",
  // The handlers of these let only the student, or an instructor for their own students, through.
  "POST /members/{id}/consents", "POST /consents/{id}/withdraw", "GET /portal/trainer", "GET /portal/member",
];

/** Never part of a custom role: the super admin's own actions, and what only a student does. */
export const RESERVED_ROUTES: readonly string[] = [
  "GET /access/branches", "GET /admin/reconciliation-incidents", "POST /admin/reconciliation-incidents/run",
  "POST /admin/reconciliation-incidents/{id}/resolve", "POST /auth/mfa/setup", "POST /auth/mfa/verify", "POST /branches", "PUT /branding", "PUT /notifications/settings",
  "PUT /integrations/biometrics", "POST /integrations/biometrics/devices/{serial}/reinstate", "POST /integrations/biometrics/devices/{serial}/revoke",
  "PUT /integrations/providers/{category}", "GET /members/deletion-requests", "DELETE /members/{id}", "POST /members/{id}/anonymize",
  "GET /members/{id}/delete-check", "GET /members/{id}/export", "POST /members/{id}/privacy-export", "PUT /preferences", "GET /privacy-exports/{token}",
  "POST /retention/confirm-delete", "GET /retention/due", "POST /retention/legal-holds", "PATCH /settings", "PUT /users/{id}/branches",
  "POST /users/{id}/mfa-reset", "PUT /users/{id}/sections", "GET /users/{id}/sessions", "POST /users/{id}/sessions/{sessionId}/revoke",
  "GET /roles", "POST /roles", "PUT /roles/{id}", "DELETE /roles/{id}", "PUT /users/{id}/roles",
  "PUT /app/events/{id}/reply", "POST /app/leave", "POST /app/leave/{id}/cancel", "POST /app/slots/{id}/bookings", "GET /app/slots/{id}/taken",
  "GET /app/sync", "POST /app/chat/{id}/ticket", "POST /app/chat/{id}/files", "GET /app/live/{id}", "POST /app/live/{id}/ticket", "POST /app/pay", "POST /app/autopay", "POST /app/autopay/cancel",
  "GET /app/lessons/{id}/video", "PUT /app/lessons/done", "POST /app/courses/{id}/price", "POST /app/courses/{id}/buy", "POST /app/courses/{id}/check",
  "GET /portal/member/export", "POST /portal/member/deletion-request",
];

const permissionByRoute = new Map<string, Permission>(
  Object.entries(BY_PERMISSION).flatMap(([key, list]) => list.map((route) => [route, key as Permission] as const)),
);
const signedIn = new Set(SIGNED_IN_ROUTES);

export function routePermission(method: string, path: string): Permission | null {
  return permissionByRoute.get(`${method} ${path}`) ?? null;
}

/** Whether a custom role's keys allow a route. Anything not listed above is refused. */
export function customRoleAllows(permissions: readonly string[], method: string, path: string): boolean {
  const key = routePermission(method, path);
  return key ? permissions.includes(key) : signedIn.has(`${method} ${path}`);
}

export const PERMISSION_ROUTES = BY_PERMISSION;
