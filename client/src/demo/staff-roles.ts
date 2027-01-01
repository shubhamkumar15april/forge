import type { StaffRole } from "@/components/accounts/role-editor";
import { normalizePermissions } from "@/lib/access/permissions";

/** Example roles for demo mode. */
export const demoStaffRoles: StaffRole[] = [
  {
    id: "demo-role-1", name: "Accountant", description: "Fees, expenses and reports only", baseRole: "manager", version: 1, peopleCount: 1,
    permissions: normalizePermissions(["billing.view", "billing.collect", "billing.void", "plans.view", "expenses.manage", "accounting.export", "reports.view"], "manager"),
  },
  {
    id: "demo-role-2", name: "Weekend front desk", description: "Check-ins and enquiries, no money", baseRole: "reception", version: 1, peopleCount: 2,
    permissions: normalizePermissions(["attendance.manage", "access.view", "classes.view", "leads.manage"], "reception"),
  },
];
