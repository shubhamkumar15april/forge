/** Staff notifications, as `GET /notifications` returns them. Money is in the smallest unit (paise). */
export interface DailySummary {
  branchName: string; currency: string; from: string; to: string;
  collectedMinor: number; paymentCount: number; refundedMinor: number; expensesMinor: number; stockMinor: number; gatewayFeesMinor: number; netMinor: number;
  byMethod: { method: string; amountMinor: number; count: number }[];
  /** Who took the money at the desk, and how much of it was cash. */
  byPerson: { name: string; amountMinor: number; cashMinor: number; count: number }[];
  payments: { id: string; memberId: string; memberName: string; amountMinor: number; method: string; receivedBy: string | null; note: string | null; at: string }[];
  expenses: { category: string; amountMinor: number }[];
  stock: { name: string; quantity: number; amountMinor: number }[];
  monthCollectedMinor: number; monthSpentMinor: number; overdueMinor: number; overdueStudents: number; checkIns: number; newStudents: number;
}
export interface StaffNotification {
  id: string; kind: "payment" | "refund" | "autopay" | "daily_summary"; title: string; body: string; href: string | null; /** Only on a summary opened by its id. */ data?: DailySummary | null;
  day: string | null; createdAt: string; branchId: string; branchName: string;
}
export interface NotificationPage { items: StaffNotification[]; nextCursor: string | null; readAt: string | null }
export interface NotificationSettings { staffPayments: boolean; studentPayments: boolean; dailySummary: boolean; dailySummaryTime: string; version: number }

export const notificationTime = (value: string, now = Date.now()): string => {
  const minutes = Math.floor((now - Date.parse(value)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
