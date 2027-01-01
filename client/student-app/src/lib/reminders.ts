import type { LocalNotificationSchema } from "@capacitor/local-notifications";
import type { AppMeeting } from "@/lib/student-app/config";
import { isPreview } from "./mode";
import { isNative } from "./native";
import { hrefFor } from "./route";

/*
 * Reminders of live classes on Android. The app already holds the student's classes,
 * so the phone itself rings at the right time, also without internet and with the app
 * closed. iPhones and browsers get theirs from the server instead (lib/push.ts).
 */
const CHANNEL = "live";
const load = async () => (await import("@capacitor/local-notifications")).LocalNotifications;

/** Android wants a number for each alert. The same class and moment always get the same one. */
function numberFor(text: string): number {
  let hash = 7;
  for (const letter of text) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0;
  return Math.abs(hash) % 2_000_000_000 + 1;
}

/** What to ring for: once before the class, and when it starts. */
export function remindersFor(meetings: AppMeeting[], now: number): { id: number; at: number; title: string; body: string; href: string }[] {
  return meetings.filter((m) => m.status !== "cancelled").flatMap((m) => {
    const start = Date.parse(m.startsAt);
    const href = hrefFor("live", m.id);
    const minutes = m.remindMinutes;
    const wait = minutes === 1440 ? "tomorrow" : minutes % 60 === 0 ? `in ${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `in ${minutes} minutes`;
    return [
      ...(minutes > 0 ? [{ id: numberFor(`${m.id}/before`), at: start - minutes * 60_000, title: `${m.title} starts ${wait}`, body: "Tap to open the live class.", href }] : []),
      { id: numberFor(`${m.id}/start`), at: start, title: `${m.title} is starting`, body: m.host ? `Join ${m.host} now.` : "Tap to join now.", href },
    ];
  }).filter((r) => r.at > now + 5_000).sort((a, b) => a.at - b.at).slice(0, 60);
}

export type ReminderState = "on" | "off" | "blocked" | "none";
const available = () => isNative && !isPreview();
export async function reminderState(): Promise<ReminderState> {
  if (!available()) return "none";
  const { display } = await (await load()).checkPermissions();
  return display === "granted" ? "on" : display === "denied" ? "blocked" : "off";
}

/** Shows the phone's own question. True when the student said yes. */
export async function allowReminders(meetings: AppMeeting[]): Promise<ReminderState> {
  if (!available()) return "none";
  const { display } = await (await load()).requestPermissions();
  await setReminders(meetings);
  return display === "granted" ? "on" : "blocked";
}

let last = "";
/** Replaces the phone's list with what the student's classes ask for now. */
export async function setReminders(meetings: AppMeeting[]): Promise<void> {
  if (!available()) return;
  const wanted = remindersFor(meetings, Date.now());
  const plugin = await load();
  if ((await plugin.checkPermissions()).display !== "granted") return;
  const key = JSON.stringify(wanted);
  if (key === last) return;
  await plugin.createChannel({ id: CHANNEL, name: "Live classes", description: "Before a live class and when it starts", importance: 4, visibility: 1 });
  const { notifications: held } = await plugin.getPending();
  const gone = held.filter((n) => !wanted.some((w) => w.id === n.id)).map(({ id }) => ({ id }));
  if (gone.length) await plugin.cancel({ notifications: gone });
  if (wanted.length) {
    await plugin.schedule({ notifications: wanted.map(({ id, at, title, body, href }): LocalNotificationSchema => ({ id, title, body, channelId: CHANNEL, schedule: { at: new Date(at), allowWhileIdle: true }, extra: { href } })) });
  }
  last = key;
}

/** Opens the class of a reminder that was tapped, also when the tap starts the app. */
export function onReminderTap(): void {
  if (!available()) return;
  void load().then((plugin) => plugin.addListener("localNotificationActionPerformed", ({ notification }) => {
    const href = (notification.extra as { href?: unknown } | undefined)?.href;
    if (typeof href === "string" && href.startsWith("#/live/")) location.hash = href;
  })).catch(() => undefined);
}
