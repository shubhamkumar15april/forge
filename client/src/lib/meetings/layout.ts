import { mayWatch, type Person, type RoomInfo } from "./types";

/** One picture on screen or in the recording. */
export interface Tile { key: string; id: string; kind: "cam" | "screen"; person: Person }
const tile = (person: Person, kind: "cam" | "screen"): Tile => ({ key: `${person.id}/${kind}`, id: person.id, kind, person });

export interface Arrangement { main: Tile[]; side: Tile[] }
interface View {
  room: RoomInfo; people: Person[]; you: string; host: boolean;
  /** What this person enlarged, as a tile key. */
  pinned: string | null;
  speaker: boolean;
  /** Who spoke last. */
  talking: string | null;
}

/** Whose pictures to show, and which one large. The person's own camera is drawn separately. */
export function arrange({ room, people, you, host, pinned, speaker, talking }: View): Arrangement {
  const here = people.filter((p) => p.id !== you && !p.waiting);
  const others = here.filter((p) => mayWatch(room, { host }, p, "cam"));
  const worth = (p: Person) => (p.host ? 4 : 0) + (p.tracks.cam ? 2 : 0) + (p.hand ? 1 : 0);
  // The browser's sort keeps people who are equal in the order they came.
  const cams = [...others].sort((a, b) => worth(b) - worth(a)).map((p) => tile(p, "cam"));
  const screens = here.filter((p) => p.tracks.screen && mayWatch(room, { host }, p, "screen")).map((p) => tile(p, "screen"));
  const all = [...screens, ...cams];
  const spot = room.spotlight && room.spotlight !== you ? cams.find((t) => t.id === room.spotlight) : undefined;
  const large = all.find((t) => t.key === pinned) ?? screens[0] ?? spot
    ?? (speaker ? cams.find((t) => t.id === talking) ?? cams.find((t) => t.person.tracks.cam) ?? cams[0] : undefined);
  return large ? { main: [large], side: all.filter((t) => t !== large) } : { main: cams, side: [] };
}

/** How many pictures fit on one page: what the host chose, and fewer on a phone. */
export const pageSize = (grid: number, narrow: boolean) => (narrow ? (grid <= 9 ? 4 : 8) : grid);
/**
 * One page of the people. Whoever spoke lately and is on a later page takes one of the last
 * places on the first page, so nobody has to look for the person who is talking.
 */
export function pageOf(tiles: Tile[], page: number, size: number, lately: string[]): Tile[] {
  if (tiles.length <= size) return tiles;
  const first = tiles.slice(0, size);
  const guests = lately.slice(0, Math.max(1, Math.floor(size / 3))).map((id) => tiles.findIndex((t) => t.id === id)).filter((at) => at >= size);
  const order = [...tiles];
  guests.forEach((at, i) => {
    const seat = first.findLastIndex((t, n) => n < size - i && !t.person.host && !lately.includes(t.id));
    if (seat >= 0) [order[seat], order[at]] = [order[at]!, order[seat]!];
    if (seat >= 0) first[seat] = order[seat]!;
  });
  return order.slice(page * size, (page + 1) * size);
}

/** The number of columns that makes `count` tiles of this shape as large as they can be. */
export function fitGrid(count: number, width: number, height: number, ratio = 16 / 9, gap = 8): { columns: number; width: number; height: number } {
  let best = { columns: 1, width: 0, height: 0 };
  for (let columns = 1; columns <= Math.max(1, count); columns += 1) {
    const rows = Math.ceil(count / columns);
    const w = Math.min((width - gap * (columns - 1)) / columns, ((height - gap * (rows - 1)) / rows) * ratio);
    if (w > best.width + 0.5) best = { columns, width: Math.floor(w), height: Math.floor(w / ratio) };
  }
  return best;
}

export interface Scene { main: Tile[]; side: Tile[] }
/**
 * What goes into the recording: a shared screen, else whoever is in the spotlight, else the
 * hosts. Students are left out of the picture unless the host asks for them.
 */
export function recordScene(room: RoomInfo, people: Person[], talking: string | null, withStudents: boolean): Scene {
  const here = people.filter((p) => !p.waiting);
  const screen = here.find((p) => p.host && p.tracks.screen) ?? here.find((p) => p.tracks.screen);
  const spot = here.find((p) => p.id === room.spotlight);
  const shown = here.filter((p) => p.host || withStudents || p.id === room.spotlight);
  const seen = shown.filter((p) => p.tracks.cam).sort((a, b) => Number(b.host) - Number(a.host) || Number(b.id === talking) - Number(a.id === talking));
  const large = screen ? tile(screen, "screen") : spot ? tile(spot, "cam") : null;
  const rest = seen.map((p) => tile(p, "cam")).filter((t) => t.key !== large?.key);
  if (large) return { main: [large], side: rest.slice(0, 4) };
  if (room.format === "meeting" && withStudents) return { main: rest.slice(0, 9), side: [] };
  if (rest.length) return { main: rest.slice(0, 1), side: rest.slice(1, 5) };
  const host = here.find((p) => p.host);
  return { main: host ? [tile(host, "cam")] : [], side: [] };
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
