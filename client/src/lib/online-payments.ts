import type { ForgeStatusTone } from "@/components/ui/status-badge";

export interface PaymentLink {
  id: string; memberId: string; invoiceId: string; url: string | null; amountMinor: number; currency: string; status: string;
  expiresAt: string; paymentId: string | null; createdAt: string; memberName?: string; memberCode?: string; invoiceNumber?: string;
}
export interface Autopay {
  id: string; memberId: string; planName: string; url: string | null; amountMinor: number; currency: string; status: string;
  nextChargeAt: string | null; paidCount: number; lastError: string | null; createdAt: string; memberName?: string; memberCode?: string;
}

type Shown = { tone: ForgeStatusTone; label: string };
export const LINK_STATUS: Record<string, Shown> = {
  creating: { tone: "scheduled", label: "Being made" }, created: { tone: "scheduled", label: "Waiting for payment" }, paid: { tone: "active", label: "Paid" },
  expired: { tone: "neutral", label: "Expired" }, cancelled: { tone: "neutral", label: "Cancelled" }, failed: { tone: "danger", label: "Not made" },
};
export const AUTOPAY_STATUS: Record<string, Shown> = {
  creating: { tone: "scheduled", label: "Being set up" }, created: { tone: "scheduled", label: "Waiting for approval" }, active: { tone: "active", label: "On" },
  pending: { tone: "warning", label: "Payment failed, trying again" }, halted: { tone: "danger", label: "Stopped, payments failed" },
  paused: { tone: "warning", label: "Paused" }, cancelled: { tone: "neutral", label: "Turned off" }, completed: { tone: "neutral", label: "Finished" },
  expired: { tone: "neutral", label: "Not approved in time" }, failed: { tone: "danger", label: "Not set up" },
};
export const LIVE_AUTOPAY = ["creating", "created", "active", "pending", "halted", "paused"];

/** Opens WhatsApp with the message typed in. Staff press send themselves, so this needs no WhatsApp account or fee. */
export function whatsAppShare(phone: string | null | undefined, message: string): string {
  const digits = phone?.replace(/\D/g, "") ?? "";
  return `https://wa.me/${digits.length >= 10 ? digits : ""}?text=${encodeURIComponent(message)}`;
}

export const shortDate = (value: string | Date | null | undefined): string =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
