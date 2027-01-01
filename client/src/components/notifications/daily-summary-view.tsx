import React from "react";
import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/card";
import { formatMoneyMinor } from "@/lib/format";
import type { StaffNotification } from "@/lib/notifications";
import { paymentMethodLabel } from "@/lib/payments";

function Lines({ title, rows, empty }: { title: string; rows: { key: string; label: React.ReactNode; value: string; strong?: boolean }[]; empty?: string }) {
  return (
    <section>
      <h3 className="mb-1 text-xs font-semibold">{title}</h3>
      {rows.length ? (
        <dl className="divide-y divide-[var(--color-border)] text-xs">
          {rows.map((row) => (
            <div key={row.key} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className={row.strong ? "font-semibold" : "text-[var(--color-text-secondary)]"}>{row.label}</dt>
              <dd className={`tabular-nums ${row.strong ? "font-semibold" : ""}`}>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="text-xs text-[var(--color-text-secondary)]">{empty}</p>}
    </section>
  );
}

/** The nightly summary in full: money in, money out, and every payment with who took it. */
export function DailySummaryView({ item }: { item: StaffNotification }) {
  const d = item.data!;
  const money = (minor: number) => formatMoneyMinor(minor, d.currency);
  const day = item.day ? new Date(`${item.day}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : "";
  const out: [string, number][] = [["Refunds", d.refundedMinor], ["Expenses", d.expensesMinor], ["Stock bought", d.stockMinor], ["Razorpay fees", d.gatewayFeesMinor]];
  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <CardTitle>{day}</CardTitle>
          <p className="text-xs text-[var(--color-text-secondary)]">{d.branchName}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-[var(--color-text-secondary)]">Collected</p>
          <p className="font-display text-2xl font-semibold tabular-nums">{money(d.collectedMinor)}</p>
        </div>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Lines title="Money today" rows={[
          { key: "in", label: `${d.paymentCount} ${d.paymentCount === 1 ? "payment" : "payments"}`, value: money(d.collectedMinor) },
          ...out.filter(([, amount]) => amount).map(([label, amount]) => ({ key: label, label, value: `− ${money(amount)}` })),
          { key: "net", label: "Left after costs", value: money(d.netMinor), strong: true },
        ]} />
        <Lines title="How it was paid" empty="No payments today." rows={d.byMethod.map((m) => ({ key: m.method, label: `${paymentMethodLabel(m.method)} (${m.count})`, value: money(m.amountMinor) }))} />
        <Lines title="Who took it at the desk" empty="Nobody took money at the desk." rows={d.byPerson.map((p) => ({ key: p.name, label: `${p.name}${p.cashMinor ? `, cash in hand ${money(p.cashMinor)}` : ""}`, value: money(p.amountMinor) }))} />
        <Lines title="Costs" empty="No expenses or stock recorded today." rows={[
          ...d.expenses.map((e) => ({ key: `e-${e.category}`, label: e.category, value: money(e.amountMinor) })),
          ...d.stock.map((s) => ({ key: `s-${s.name}`, label: `Stock: ${s.name} × ${s.quantity}`, value: money(s.amountMinor) })),
        ]} />
        <Lines title="This month so far" rows={[
          { key: "c", label: "Collected", value: money(d.monthCollectedMinor) }, { key: "s", label: "Expenses and stock", value: money(d.monthSpentMinor) },
        ]} />
        <Lines title="The academy" rows={[
          { key: "o", label: `Overdue fees (${d.overdueStudents} ${d.overdueStudents === 1 ? "student" : "students"})`, value: money(d.overdueMinor) },
          { key: "i", label: "Check-ins today", value: String(d.checkIns) }, { key: "n", label: "New students", value: String(d.newStudents) },
        ]} />
      </div>
      {d.payments.length ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold">Every payment{d.paymentCount > d.payments.length ? ` (latest ${d.payments.length} of ${d.paymentCount})` : ""}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-xs">
              <thead className="text-[var(--color-text-secondary)]"><tr><th className="py-1.5 pr-3 font-medium">Time</th><th className="py-1.5 pr-3 font-medium">Student</th><th className="py-1.5 pr-3 font-medium">Paid by</th><th className="py-1.5 pr-3 font-medium">Taken by</th><th className="py-1.5 pr-3 font-medium">Note</th><th className="py-1.5 text-right font-medium">Amount</th></tr></thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {d.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap py-1.5 pr-3">{new Date(p.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</td>
                    <td className="py-1.5 pr-3"><Link href={`/billing/payments/${p.id}`} className="font-medium hover:underline">{p.memberName}</Link></td>
                    <td className="py-1.5 pr-3">{paymentMethodLabel(p.method)}</td>
                    <td className="py-1.5 pr-3">{p.receivedBy ?? "Razorpay"}</td>
                    <td className="py-1.5 pr-3 text-[var(--color-text-secondary)]">{p.note}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(p.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </Card>
  );
}
