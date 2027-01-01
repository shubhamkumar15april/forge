/** How a payment is described on screen. The keys are what the database stores. */
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card",
  bank_transfer: "Bank transfer",
  razorpay: "Online",
  other: "Other",
};

const GATEWAY_METHODS: Record<string, string> = { upi: "UPI", card: "card", netbanking: "net banking", wallet: "wallet", emi: "EMI", paylater: "pay later" };

export function paymentMethodLabel(method: string, gatewayMethod?: string | null): string {
  const label = PAYMENT_METHOD_LABELS[method] ?? method.replaceAll("_", " ");
  return gatewayMethod ? `${label} (${GATEWAY_METHODS[gatewayMethod] ?? gatewayMethod.replaceAll("_", " ")})` : label;
}

export type DeskPaymentMethod = "cash" | "upi_manual" | "card_manual" | "bank_transfer" | "other";
export const DESK_PAYMENT_METHODS: readonly DeskPaymentMethod[] = ["cash", "upi_manual", "card_manual", "bank_transfer", "other"];
