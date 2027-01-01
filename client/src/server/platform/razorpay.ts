import "server-only";
import { Problem } from "../api/problem";
import { readBoundedJsonResponse, redactUpstreamMessage } from "./outbound-security";

/**
 * The few Razorpay calls Forge makes. The address is fixed, so keys can only ever go to Razorpay.
 * Amounts are in the smallest unit (paise), like everywhere in Forge.
 */
export interface RazorpayKeys { keyId: string; keySecret: string }

export interface RazorpayPayment {
  id: string; amount: number; currency: string; status: string; method?: string | null;
  /** Razorpay's charge with tax included. */
  fee?: number | null; created_at?: number;
}
export interface RazorpayLink {
  id: string; status: string; short_url?: string; reference_id?: string;
  payments?: { payment_id: string; status: string }[] | { payment_id: string; status: string } | null;
}
export interface RazorpaySubscription {
  id: string; status: string; short_url?: string; charge_at?: number | null; current_end?: number | null;
  paid_count?: number; notes?: Record<string, string> | unknown[];
}

export const RAZORPAY_KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{8,40}$/;
const ORIGIN = "https://api.razorpay.com/v1";

/** Razorpay said no. `status` 400 usually means "not in a state where this can be done". */
export class RazorpayError extends Problem {
  constructor(readonly upstreamStatus: number, detail: string) {
    super(502, "payment-gateway-error", detail);
  }
}

export async function razorpay<T>(keys: RazorpayKeys, method: "GET" | "POST", path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ORIGIN}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual", // Workers refuse "error"; a redirect is not "ok", so it still fails.
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new RazorpayError(0, "Razorpay could not be reached. Try again in a minute.");
  }
  const result = await readBoundedJsonResponse<T & { error?: { description?: string } }>(response, 262_144).catch(() => null);
  if (response.ok && result) return result;
  if (response.status === 401) throw new RazorpayError(401, "Razorpay did not accept the keys. Check them in Settings, Integrations.");
  const reason = redactUpstreamMessage(String(result?.error?.description ?? ""), [keys.keySecret]);
  throw new RazorpayError(response.status, reason ? `Razorpay said: ${reason}` : "Razorpay could not do this. Try again in a minute.");
}

/** Our reference, put in `notes` so any charge can be traced back. */
export function forgeReference(entity: { notes?: unknown }): string | null {
  const value = (entity.notes as Record<string, unknown> | undefined)?.forge_ref;
  return typeof value === "string" ? value : null;
}

/** How often to charge for a fee plan of this many days. Razorpay needs at least 7 days between charges. */
export function chargePeriod(days: number): { period: "daily" | "weekly" | "monthly" | "yearly"; interval: number; charges: number } | null {
  const monthly = (interval: number) => ({ period: "monthly" as const, interval, charges: Math.floor(120 / interval) });
  if (days < 7) return null;
  if (days >= 28 && days <= 31) return monthly(1);
  if (days >= 59 && days <= 62) return monthly(2);
  if (days >= 89 && days <= 92) return monthly(3);
  if (days >= 180 && days <= 184) return monthly(6);
  if (days >= 364 && days <= 366) return { period: "yearly", interval: 1, charges: 10 };
  return { period: "daily", interval: days, charges: Math.max(1, Math.floor(3650 / days)) };
}
