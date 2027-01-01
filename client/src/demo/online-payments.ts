import type { Autopay, PaymentLink } from "@/lib/online-payments";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

/** Example online payments for demo mode. */
export const demoLinks: PaymentLink[] = [
  { id: "demo-l1", memberId: "m1", invoiceId: "i1", url: "https://rzp.io/rzp/example1", amountMinor: 250000, currency: "INR", status: "created", expiresAt: day(6), paymentId: null, createdAt: day(-1), memberName: "Meera Nair", memberCode: "M-000012", invoiceNumber: "INV-2026-000048" },
  { id: "demo-l2", memberId: "m2", invoiceId: "i2", url: null, amountMinor: 700000, currency: "INR", status: "paid", expiresAt: day(3), paymentId: "p2", createdAt: day(-4), memberName: "Kabir Mehta", memberCode: "M-000007", invoiceNumber: "INV-2026-000045" },
  { id: "demo-l3", memberId: "m3", invoiceId: "i3", url: null, amountMinor: 250000, currency: "INR", status: "expired", expiresAt: day(-5), paymentId: null, createdAt: day(-12), memberName: "Sara Khan", memberCode: "M-000021", invoiceNumber: "INV-2026-000039" },
];
export const demoAutopay: Autopay[] = [
  { id: "demo-a1", memberId: "m4", planName: "Monthly", url: null, amountMinor: 250000, currency: "INR", status: "active", nextChargeAt: day(9), paidCount: 4, lastError: null, createdAt: day(-111), memberName: "Dev Patel", memberCode: "M-000003" },
  { id: "demo-a2", memberId: "m5", planName: "Monthly", url: null, amountMinor: 250000, currency: "INR", status: "pending", nextChargeAt: day(1), paidCount: 2, lastError: null, createdAt: day(-62), memberName: "Anika Joshi", memberCode: "M-000016" },
  { id: "demo-a3", memberId: "m6", planName: "Quarterly", url: "https://rzp.io/rzp/example3", amountMinor: 700000, currency: "INR", status: "created", nextChargeAt: day(20), paidCount: 0, lastError: null, createdAt: day(-1), memberName: "Rohan Gupta", memberCode: "M-000028" },
];
