// Draws the student app's built-in animations and packs them as .lottie files
// (a zip with a manifest and Lottie JSON). They are our own drawings, so there is
// no licence to track. Run after changing them: node student-app/scripts/make-animations.mjs
import { writeFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";

const SIZE = 400;
const FPS = 30;

// A small fixed-seed generator, so the files only change when the drawings do.
let seed = 7;
const random = (min, max) => {
  seed = (seed * 16807) % 2147483647;
  return min + ((seed - 1) / 2147483646) * (max - min);
};
const rgb = (hex) => [1, 3, 5].map((i) => Number((parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)));
const r1 = (n) => Math.round(n * 10) / 10;

const still = (k) => ({ a: 0, k });
const easing = { i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } };
const linear = { i: { x: [1], y: [1] }, o: { x: [0], y: [0] } };
/** Keyframes as [frame, value] pairs. */
const moves = (pairs, ease = easing) => ({
  a: 1,
  k: pairs.map(([t, value], i) => {
    const s = Array.isArray(value) ? value.map(r1) : [r1(value)];
    return i === pairs.length - 1 ? { t: r1(t), s } : { t: r1(t), s, ...ease };
  }),
});

const fill = (hex) => ({ ty: "fl", c: still([...rgb(hex), 1]), o: still(100), r: 1 });
const stroke = (hex, width) => ({ ty: "st", c: still([...rgb(hex), 1]), o: still(100), w: still(width), lc: 2, lj: 2 });
const place = () => ({ ty: "tr", p: still([0, 0]), a: still([0, 0]), s: still([100, 100]), r: still(0), o: still(100) });
const group = (...items) => ({ ty: "gr", it: [...items, place()] });
const rect = (w, h, r = 0, x = 0, y = 0) => ({ ty: "rc", d: 1, s: still([w, h]), p: still([x, y]), r: still(r) });
const ellipse = (w, h, x = 0, y = 0) => ({ ty: "el", d: 1, s: still([w, h]), p: still([x, y]) });
const shape = (points, { closed = true, ins, outs } = {}) => ({
  ty: "sh",
  ks: still({ c: closed, v: points, i: ins ?? points.map(() => [0, 0]), o: outs ?? points.map(() => [0, 0]) }),
});

function animation(name, frames, layers) {
  return {
    v: "5.9.0", fr: FPS, ip: 0, op: frames, w: SIZE, h: SIZE, nm: name, ddd: 0, assets: [],
    layers: layers.map(({ shapes, p, s, r, o }, i) => ({
      ddd: 0, ind: i + 1, ty: 4, nm: `${name} ${i + 1}`, sr: 1, ao: 0, ip: 0, op: frames, st: 0, bm: 0,
      ks: { p: p ?? still([SIZE / 2, SIZE / 2]), a: still([0, 0]), s: s ?? still([100, 100]), r: r ?? still(0), o: o ?? still(100) },
      shapes,
    })),
  };
}

const BRIGHT = ["#FFD166", "#FF6B8B", "#7BDFF2", "#FFFFFF", "#B8F2A0", "#F7A072"];
const FOUR_POINT = {
  points: [[0, -30], [30, 0], [0, 30], [-30, 0]],
  ins: [[-5, 22], [-22, -5], [5, -22], [22, 5]],
  outs: [[5, 22], [-22, 5], [-5, -22], [22, -5]],
};

function confetti() {
  const frames = 90;
  const layers = Array.from({ length: 44 }, (_, i) => {
    const angle = random(-Math.PI * 0.95, -Math.PI * 0.05);
    const power = random(90, 215);
    const peak = [200 + Math.cos(angle) * power, 235 + Math.sin(angle) * power];
    const turn = random(180, 620) * (random(0, 1) > 0.5 ? 1 : -1);
    const piece = i % 3 === 0 ? ellipse(11, 11) : rect(random(8, 13), random(14, 22), 2);
    return {
      shapes: [group(piece, fill(BRIGHT[i % BRIGHT.length]))],
      p: moves([[0, [200, 250]], [random(20, 28), peak], [89, [peak[0] + random(-28, 28), peak[1] + random(120, 210)]]]),
      r: moves([[0, 0], [89, turn]], linear),
      o: moves([[0, 100], [62, 100], [88, 0]]),
    };
  });
  return animation("confetti", frames, layers);
}

function sparkles() {
  const frames = 120;
  return animation("sparkles", frames, Array.from({ length: 11 }, (_, i) => {
    const start = (i * 9) % 78;
    const size = random(45, 125);
    return {
      shapes: [group(shape(FOUR_POINT.points, FOUR_POINT), fill(i % 3 ? "#FFFFFF" : "#FFE29A"))],
      p: still([r1(random(45, 355)), r1(random(45, 355))]),
      s: moves([[start, [0, 0]], [start + 16, [size, size]], [start + 38, [0, 0]]]),
      r: moves([[start, 0], [start + 38, 60]], linear),
    };
  }));
}

function music() {
  const frames = 120;
  const single = () => [
    group(ellipse(30, 22, -10, 26), fill("#FFFFFF")),
    group(shape([[4, 26], [4, -34], [26, -20]], { closed: false }), stroke("#FFFFFF", 6)),
  ];
  const pair = () => [
    group(ellipse(26, 20, -26, 28), ellipse(26, 20, 20, 20), fill("#FFE29A")),
    group(shape([[-14, 28], [-14, -26], [32, -34], [32, 20]], { closed: false }), stroke("#FFE29A", 7)),
  ];
  return animation("music", frames, Array.from({ length: 7 }, (_, i) => {
    const start = i * 9;
    const x = 60 + ((i * 137) % 290);
    const sway = i % 2 ? 26 : -26;
    const scale = random(62, 108);
    return {
      shapes: i % 2 ? pair() : single(),
      p: moves([[start, [x, 370]], [start + 32, [x + sway, 230]], [start + 64, [x - sway, 60]]], linear),
      r: moves([[start, -12], [start + 32, 12], [start + 64, -12]]),
      s: still([scale, scale]),
      o: moves([[start, 0], [start + 10, 95], [start + 48, 95], [start + 64, 0]], linear),
    };
  }));
}

function spotlight() {
  const frames = 150;
  const beam = (x, from, to, color) => ({
    shapes: [group(shape([[-10, 0], [10, 0], [105, 470], [-105, 470]]), { ...fill(color), o: still(26) })],
    p: still([x, -20]),
    r: moves([[0, from], [75, to], [149, from]]),
  });
  return animation("spotlight", frames, [
    beam(70, -34, 6, "#FFFFFF"), beam(330, 34, -6, "#FFE29A"), beam(200, 14, -14, "#FFFFFF"),
    { shapes: [group(ellipse(230, 44), { ...fill("#FFFFFF"), o: still(22) })], p: still([200, 365]), s: moves([[0, [85, 85]], [75, [112, 112]], [149, [85, 85]]]) },
  ]);
}

function pulse() {
  const frames = 64; // Two bars of four at 30 fps, close to 112 beats a minute.
  const heights = [54, 96, 138, 172, 138, 96, 54];
  const bars = heights.map((h, i) => {
    const beat = (i % 2) * 8;
    const low = [100, 34];
    const high = [100, 100];
    return {
      shapes: [group(rect(18, h, 9), fill(i === 3 ? "#FFE29A" : "#FFFFFF"))],
      p: still([200 + (i - 3) * 31, 200]),
      s: moves([[0, i % 2 ? high : low], [8 + beat, high], [24 + beat, low], [40, high], [56, low], [63, i % 2 ? high : low]]),
    };
  });
  const rings = [0, 21, 42].map((start) => ({
    shapes: [group(ellipse(300, 300), stroke("#FFFFFF", 4))],
    s: moves([[start, [45, 45]], [start + 21, [118, 118]]], linear),
    o: moves([[start, 0], [start + 3, 45], [start + 21, 0]], linear),
  }));
  return animation("pulse", frames, [...bars, ...rings]);
}

function hearts() {
  const frames = 110;
  const heart = shape([[0, 26], [-28, -6], [0, -14], [28, -6]], {
    ins: [[6, 6], [0, 16], [-2, -20], [0, -20]],
    outs: [[-6, -6], [0, -20], [2, -20], [0, 16]],
  });
  return animation("hearts", frames, Array.from({ length: 9 }, (_, i) => {
    const start = i * 6;
    const x = 50 + ((i * 113) % 300);
    const size = random(50, 120);
    return {
      shapes: [group(heart, fill(i % 3 === 0 ? "#FFFFFF" : i % 3 === 1 ? "#FF6B8B" : "#FFB3C1"))],
      p: moves([[start, [x, 380]], [start + 58, [x + random(-40, 40), random(30, 110)]]]),
      s: moves([[start, [0, 0]], [start + 14, [size, size]], [start + 58, [size * 0.8, size * 0.8]]]),
      o: moves([[start, 100], [start + 38, 100], [start + 58, 0]], linear),
    };
  }));
}

/** A minimal zip writer: enough for two small files. */
function zip(files) {
  const chunks = [];
  const directory = [];
  let offset = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text);
    const data = deflateRawSync(raw, { level: 9 });
    const label = Buffer.from(name);
    const header = Buffer.alloc(26);
    header.writeUInt16LE(20, 0);
    header.writeUInt16LE(8, 4);
    header.writeUInt16LE(0x21, 8); // 1 January 1980, so output does not depend on today's date
    header.writeUInt32LE(crc32(raw), 10);
    header.writeUInt32LE(data.length, 14);
    header.writeUInt32LE(raw.length, 18);
    header.writeUInt16LE(label.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    chunks.push(Buffer.from("PK\x03\x04"), header, label, data);
    directory.push(Buffer.from("PK\x01\x02\x14\x00"), header, tail, label);
    offset += 30 + label.length + data.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, listing, end]);
}

for (const data of [confetti(), sparkles(), music(), spotlight(), pulse(), hearts()]) {
  const manifest = { version: "2", generator: "Forge", animations: [{ id: data.nm }] };
  const file = zip([["manifest.json", JSON.stringify(manifest)], [`a/${data.nm}.json`, JSON.stringify(data)]]);
  writeFileSync(new URL(`../src/animations/${data.nm}.lottie`, import.meta.url), file);
  console.log(`${data.nm}.lottie ${(file.length / 1024).toFixed(1)} KB`);
}
