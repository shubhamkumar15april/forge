import type { AppContent, AppPersonal, MenuIcon } from "@/lib/student-app/config";
import { paymentMethodLabel } from "@/lib/payments";
import { dayName, money, plainDate, shortDate, time } from "./dates";
import { hrefFor, targetHref } from "./route";

/** One line under the bell. */
export interface FeedItem { key: string; at: number; icon: MenuIcon; title: string; body: string | null; href: string | null; outside: boolean }

const DAY = 86_400_000;

/**
 * Everything worth telling the student, newest first. Built on the phone from
 * what it already holds, so the bell works offline and costs no request.
 */
export function buildFeed(content: AppContent, me: AppPersonal, now: number): FeedItem[] {
  const zone = me.branch.timeZone;
  const inside = (item: Omit<FeedItem, "outside" | "href"> & { href?: string }): FeedItem => ({ href: null, ...item, outside: false });
  const feed: FeedItem[] = [
    ...content.announcements.map((a) => inside({ key: `a-${a.id}`, at: Date.parse(a.publishAt), icon: "megaphone", title: a.title, body: a.body })),
    ...content.items.map((item): FeedItem => {
      const at = Date.parse(item.startsAt);
      const base = { key: `i-${item.id}`, at, body: item.body };
      switch (item.kind) {
        case "notification": {
          const link = item.link ? targetHref(item.link) : { href: null, outside: false };
          return { ...base, icon: "bell", title: item.title, ...link };
        }
        case "shoutout":
          return inside({ ...base, icon: "award", title: item.people?.some((p) => p.you) ? `You're in a shout out: ${item.title}` : item.title, href: hrefFor("shoutouts") });
        case "video": return inside({ ...base, icon: "video", title: `New video: ${item.title}`, href: hrefFor("videos") });
        // A plan counts as news again whenever staff change it.
        case "practice": return inside({ ...base, at: Math.max(at, Date.parse(item.updatedAt)), icon: "dumbbell", title: `Practice plan: ${item.title}`, href: hrefFor("practice") });
        case "diet": return inside({ ...base, at: Math.max(at, Date.parse(item.updatedAt)), icon: "food", title: `Diet plan: ${item.title}`, href: hrefFor("diet") });
      }
    }),
    ...content.courses.filter((c) => c.onSale).map((c) => inside({ key: `c-${c.id}`, at: Date.parse(c.createdAt), icon: "book", title: `New course: ${c.title}`, body: null, href: hrefFor("courses", c.id) })),
    ...me.meetings.flatMap((m): FeedItem[] => {
      const start = Date.parse(m.startsAt);
      const live = { icon: "live" as const, href: hrefFor("live", m.id) };
      const day = `${dayName(m.startsAt, zone, now)}, ${time(m.startsAt, zone)}`;
      if (m.status === "cancelled") return [inside({ ...live, key: `mc-${m.id}`, at: Date.parse(m.cancelledAt ?? m.createdAt), title: `Cancelled: ${m.title}`, body: `It was planned for: ${day}.` })];
      return [
        inside({ ...live, key: `mi-${m.id}`, at: Date.parse(m.createdAt), title: `Live class: ${m.title}`, body: `You're invited. ${day}${m.host ? ` with ${m.host}` : ""}.` }),
        ...(m.status === "live" ? [inside({ ...live, key: `ml-${m.id}`, at: Math.min(now, start), title: `${m.title} is live now`, body: "Tap to join." })]
          : m.remindMinutes ? [inside({ ...live, key: `mr-${m.id}`, at: start - m.remindMinutes * 60_000, title: `${m.title} starts soon`, body: day })] : []),
      ];
    }),
    ...me.bookings.filter((b) => b.status === "cancelled").map((b) => inside({
      key: `b-${b.id}`, at: Date.parse(b.updatedAt), icon: "clock", title: `${b.name} is cancelled`, href: hrefFor("slots"),
      body: `The academy cancelled your booking for ${dayName(b.startsAt, zone, now)}, ${time(b.startsAt, zone)}.`,
    })),
    ...me.leave.filter((l) => l.decidedAt && (l.status === "approved" || l.status === "declined")).map((l) => inside({
      key: `l-${l.id}`, at: Date.parse(l.decidedAt!), icon: "leave", title: l.status === "approved" ? "Leave approved" : "Leave not approved", href: hrefFor("leave"),
      body: [l.fromDate === l.toDate ? shortDate(l.fromDate) : `${shortDate(l.fromDate)} to ${shortDate(l.toDate)}`, l.staffNote].filter(Boolean).join(". "),
    })),
    ...me.payments.map((p) => inside({
      key: `p-${p.id}`, at: Date.parse(p.paidAt), icon: "wallet", title: `Payment received: ${money(p.amountMinor, p.currency)}`, href: hrefFor("fees"),
      body: p.refundedMinor > 0 ? `${money(p.refundedMinor, p.currency)} was refunded.` : `${paymentMethodLabel(p.method, p.gatewayMethod)}. Thank you!`,
    })),
    ...(me.autopay && ["pending", "halted"].includes(me.autopay.status) ? [inside({
      key: "autopay", at: Date.parse(me.autopay.updatedAt), icon: "wallet", title: "Autopay could not collect your fee", href: hrefFor("fees"),
      body: me.autopay.status === "pending" ? "Your bank said no. It will be tried again by itself." : "Autopay has stopped. Pay your fee, then set autopay up again.",
    })] : []),
    // Unpaid fees show up three days before they are due.
    ...me.invoices.filter((i) => i.dueMinor > 0 && i.dueDate).map((i) => inside({
      key: `f-${i.id}`, at: Math.max(Date.parse(i.issueDate), Date.parse(i.dueDate!) - 3 * DAY), icon: "wallet", href: hrefFor("fees"),
      title: `${money(i.dueMinor, i.currency)} to pay`, body: `Due ${plainDate(i.dueDate!)}`,
    })),
  ];
  return feed.filter((item) => item.at <= now).sort((a, b) => b.at - a.at).slice(0, 60);
}

export const unreadCount = (feed: FeedItem[], seen: number) => feed.filter((item) => item.at > seen).length;
