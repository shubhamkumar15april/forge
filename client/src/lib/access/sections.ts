/**
 * Sections a super admin (owner) can switch on or off for each staff account.
 *
 * Shared by the server (to refuse API calls) and the browser (to hide menu items),
 * so both always agree. Branch access is separate: it is the list of branches a
 * person is assigned to (`user_branches`), and every row they can read is
 * filtered by their active branch.
 */
export const ACCESS_SECTIONS = [
  { key: "members", label: "Students", description: "Student profiles, enrolment, CSV import, consents", api: ["members", "enrollments", "imports", "consents", "privacy-exports", "guardians"], hrefs: ["/members", "/enroll"] },
  { key: "access", label: "Entry & access rules", description: "Door access by class time and fees, staff overrides, all-branch status", api: ["access"], hrefs: ["/access"] },
  { key: "attendance", label: "Attendance", description: "Check-ins and attendance history", api: ["check-ins", "attendance"], hrefs: ["/attendance"] },
  { key: "classes", label: "Classes & batches", description: "Batches, live classes, group chats, dance styles, levels, sessions, bookings", api: ["classes", "bookings", "batches", "dance-styles", "dance-levels", "chat", "meetings"], hrefs: ["/classes", "/batches", "/chat", "/live"] },
  { key: "billing", label: "Payments & invoices", description: "Invoices, payments, refunds", api: ["invoices", "payments", "payment-links", "autopay"], hrefs: ["/billing"] },
  { key: "plans", label: "Fee plans & renewals", description: "Fee plans, enrolments, renewals", api: ["plans", "memberships", "renewals"], hrefs: ["/plans", "/renewals"] },
  { key: "expenses", label: "Expenses", description: "Expense ledger", api: ["expenses"], hrefs: ["/expenses"] },
  { key: "leads", label: "Enquiries", description: "Enquiries and trial-class leads", api: ["leads"], hrefs: ["/leads"] },
  { key: "instructors", label: "Instructors", description: "Instructor roster and practice plans", api: ["trainers", "workout-plans"], hrefs: ["/trainers", "/workouts"] },
  { key: "reports", label: "Reports & analytics", description: "Reports, exports and analytics", api: ["reports", "insights", "notifications"], hrefs: ["/reports", "/insights", "/notifications"] },
  { key: "inventory", label: "Costumes & merchandise", description: "Stock and sales", api: ["inventory"], hrefs: ["/inventory"] },
  { key: "equipment", label: "Studio equipment", description: "Equipment and maintenance tasks", api: ["assets", "maintenance"], hrefs: ["/assets"] },
  { key: "announcements", label: "Announcements", description: "Notices and events", api: ["announcements"], hrefs: ["/announcements"] },
  { key: "student_app", label: "Student app", description: "App home screen, banners, events and animations", api: ["app"], hrefs: ["/student-app"] },
  { key: "courses", label: "Courses", description: "Video courses, prices, coupons and who has them", api: ["courses"], hrefs: ["/courses"] },
  { key: "staff", label: "Staff accounts", description: "Create and manage staff logins", api: ["users", "roles"], hrefs: ["/accounts"] },
  { key: "settings", label: "Settings & integrations", description: "Branch policies, biometrics, providers", api: ["settings", "integrations"], hrefs: ["/settings"] },
] as const;

export type AccessSection = (typeof ACCESS_SECTIONS)[number]["key"];

export const ACCESS_SECTION_KEYS: readonly AccessSection[] = ACCESS_SECTIONS.map((section) => section.key);

const byApiSegment = new Map<string, AccessSection>(
  ACCESS_SECTIONS.flatMap((section) => section.api.map((segment) => [segment, section.key] as const)),
);

/** The section that guards an API route such as `/members/{id}`, or null when it is always allowed. */
export function sectionForApiPath(path: string): AccessSection | null {
  const segment = path.replace(/^\/+/, "").split("/")[0] ?? "";
  return byApiSegment.get(segment) ?? null;
}

/** The section that guards a page such as `/members/42/history`, or null when it is always allowed. */
export function sectionForHref(href: string): AccessSection | null {
  const path = href.split(/[?#]/)[0] ?? "";
  let best: { key: AccessSection; length: number } | null = null;
  for (const section of ACCESS_SECTIONS) {
    for (const prefix of section.hrefs) {
      if ((path === prefix || path.startsWith(`${prefix}/`)) && (!best || prefix.length > best.length)) {
        best = { key: section.key, length: prefix.length };
      }
    }
  }
  return best?.key ?? null;
}

/**
 * Whether someone may open a section. `null` access means no narrowing (role
 * defaults apply). Owners are super admins and are never narrowed.
 */
export function canOpenSection(role: string | null | undefined, access: readonly string[] | null | undefined, section: AccessSection | null): boolean {
  if (!section || role === "owner" || access == null) return true;
  return access.includes(section);
}

export function normalizeSectionAccess(value: unknown): AccessSection[] | null {
  if (value == null) return null;
  if (!Array.isArray(value)) return null;
  const allowed = new Set<string>(ACCESS_SECTION_KEYS);
  return [...new Set(value.filter((item): item is AccessSection => typeof item === "string" && allowed.has(item)))];
}
