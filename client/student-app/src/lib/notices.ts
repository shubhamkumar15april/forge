/** When the newest notification this phone has shown arrived, for the number on the bell. */
const KEY = "forge.student.seen-notice";

export function seenNotice(): number {
  try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; }
}
export function saveSeenNotice(at: number) {
  try { localStorage.setItem(KEY, String(at)); } catch { /* private window */ }
}
