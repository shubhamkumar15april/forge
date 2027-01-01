/**
 * Dance academy wording for things the database still names in gym terms.
 * Tables, API paths and role keys keep their original names (see AGENTS.md);
 * only what people read changes.
 */
export const ROLE_LABELS: Record<string, string> = {
  owner: "Super admin",
  manager: "Branch admin",
  reception: "Front desk",
  trainer: "Instructor",
  member: "Student",
};

export function roleLabel(role: string | null | undefined): string {
  if (!role) return "";
  return ROLE_LABELS[role] ?? role;
}
