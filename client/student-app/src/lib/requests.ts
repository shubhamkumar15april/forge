import { api, isOffline } from "./api";
import { isPreview } from "./mode";
import { expectPayment, setState, sync } from "./store";

/** Things a student asks the academy for. Each needs a connection, then fetches what changed. */
async function send(path: string, body?: unknown): Promise<void> {
  if (isPreview()) {
    setState({ notice: "This is a preview, so nothing was sent." });
    return;
  }
  await api("POST", path, body);
  await sync();
}

export const bookSlot = (slotId: string, startsAt: string) => send(`/app/slots/${encodeURIComponent(slotId)}/bookings`, { startsAt });
export const cancelBooking = (id: string) => send(`/app/bookings/${encodeURIComponent(id)}/cancel`);
export const askLeave = (input: { fromDate: string; toDate: string; reason: string }) => send("/app/leave", input);
export const cancelLeave = (id: string) => send(`/app/leave/${encodeURIComponent(id)}/cancel`);

/** Opens the payment page and, once the student is back, asks the server what changed. */
async function openPayment(path: string, body?: unknown): Promise<void> {
  if (isPreview()) {
    setState({ notice: "This is a preview, so no payment page was opened." });
    return;
  }
  const { url } = await api<{ url: string }>("POST", path, body);
  expectPayment();
  // The Android app hands other sites to the phone's browser and stays open behind it.
  location.assign(url);
}
export const payInvoice = (invoiceId: string) => openPayment("/app/pay", { invoiceId });
export const startAutopay = () => openPayment("/app/autopay");
/** Buys a course on the academy's site. The Android app never calls this: see docs/STUDENT_APP.md#selling-and-google-play. */
export async function buyCourse(courseId: string, couponCode: string | null): Promise<void> {
  if (isPreview()) {
    setState({ notice: "This is a preview, so nothing was bought." });
    return;
  }
  const { url } = await api<{ url?: string }>("POST", `/app/courses/${encodeURIComponent(courseId)}/buy`, { couponCode });
  if (!url) return sync();
  expectPayment();
  location.assign(url);
}
export interface CoursePrice { listMinor: number; totalMinor: number; currency: string; couponCode: string | null }
export const coursePrice = (courseId: string, couponCode: string) => api<CoursePrice>("POST", `/app/courses/${encodeURIComponent(courseId)}/price`, { couponCode });
/** True once the course is the student's. */
export async function checkCourse(courseId: string): Promise<boolean> {
  const { owned } = await api<{ owned: boolean }>("POST", `/app/courses/${encodeURIComponent(courseId)}/check`, {});
  await sync();
  return owned;
}
export const stopAutopay = () => send("/app/autopay/cancel");

/** Places taken at each upcoming time of a slot, by its start in milliseconds. */
export async function takenPlaces(slotId: string): Promise<Map<number, number>> {
  if (isPreview()) return new Map();
  const { items } = await api<{ items: { startsAt: string; taken: number }[] }>("GET", `/app/slots/${encodeURIComponent(slotId)}/taken`);
  return new Map(items.map((item) => [Date.parse(item.startsAt), item.taken]));
}

export const problemText = (error: unknown) =>
  isOffline(error) ? "You're offline. Connect to the internet and try again." : error instanceof Error ? error.message : "Something went wrong. Try again.";
