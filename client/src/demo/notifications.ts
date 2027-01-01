import type { NotificationPage, NotificationSettings, StaffNotification } from "@/lib/notifications";

/** Example notifications for demo mode: one evening at the academy and its nightly summary. */
export const demoNotificationSettings: NotificationSettings = { staffPayments: true, studentPayments: true, dailySummary: true, dailySummaryTime: "21:30", version: 0 };

export function demoNotifications(now = Date.now()): NotificationPage {
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const base = { branchId: "demo", branchName: "Forge Main Studio", data: null, day: null };
  const summary: StaffNotification = {
    ...base, id: "demo-summary", kind: "daily_summary", title: "Today: ₹12,000 collected", body: "4 payments. ₹3,350 spent. ₹8,484 left.", href: null, day: at(600).slice(0, 10), createdAt: at(600),
    data: {
      branchName: "Forge Main Studio", currency: "INR", from: at(2040), to: at(600), collectedMinor: 1_200_000, paymentCount: 4, refundedMinor: 0, expensesMinor: 120_000, stockMinor: 215_000,
      gatewayFeesMinor: 16_520, netMinor: 848_480,
      byMethod: [{ method: "razorpay", amountMinor: 700_000, count: 1 }, { method: "cash", amountMinor: 350_000, count: 2 }, { method: "upi_manual", amountMinor: 150_000, count: 1 }],
      byPerson: [{ name: "Ananya Rao", amountMinor: 400_000, cashMinor: 250_000, count: 2 }, { name: "Vikram Shah", amountMinor: 100_000, cashMinor: 100_000, count: 1 }],
      payments: [
        { id: "p1", memberId: "m1", memberName: "Kabir Mehta", amountMinor: 700_000, method: "razorpay", receivedBy: null, note: null, at: at(660) },
        { id: "p2", memberId: "m2", memberName: "Meera Nair", amountMinor: 250_000, method: "cash", receivedBy: "Ananya Rao", note: "Paid by father", at: at(740) },
        { id: "p3", memberId: "m3", memberName: "Dev Patel", amountMinor: 150_000, method: "upi_manual", receivedBy: "Ananya Rao", note: null, at: at(800) },
        { id: "p4", memberId: "m4", memberName: "Sara Khan", amountMinor: 100_000, method: "cash", receivedBy: "Vikram Shah", note: "Part payment", at: at(910) },
      ],
      expenses: [{ category: "Electricity", amountMinor: 120_000 }], stock: [{ name: "Practice T-shirt", quantity: 10, amountMinor: 215_000 }],
      monthCollectedMinor: 18_450_000, monthSpentMinor: 6_230_000, overdueMinor: 1_750_000, overdueStudents: 6, checkIns: 47, newStudents: 2,
    },
  };
  return {
    readAt: at(300), nextCursor: null,
    items: [
      { ...base, id: "demo-1", kind: "payment", title: "₹2,500 from Rohan Gupta", body: "Cash, taken by Ananya Rao. Advance for January.", href: "/billing", createdAt: at(12) },
      { ...base, id: "demo-2", kind: "autopay", title: "Autopay charge failed: Anika Joshi", body: "Razorpay will try again.", href: "/billing/online", createdAt: at(95) },
      summary,
      { ...base, id: "demo-3", kind: "payment", title: "₹7,000 from Kabir Mehta", body: "Paid online by UPI.", href: "/billing", createdAt: at(660) },
      { ...base, id: "demo-4", kind: "refund", title: "₹500 refunded to Isha Verma", body: "Class cancelled.", href: "/billing", createdAt: at(1500) },
    ],
  };
}
