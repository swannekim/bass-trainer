/**
 * Bass-clef engraver for the 리듬 tab. Bars become simple drawing primitives
 * (lines, rects, ellipses, paths, text) positioned on a strip where x is
 * proportional to time, so the score lines up with the tap lanes below it.
 * Glyphs are drawn from small hand-made outlines; no music font is needed.
 */
import {
  BEATS_PER_BAR,
  TPB,
  beamGroups,
  beamLevel,
  secondaryBeams,
  staffPitch,
  syllable,
  type Bar,
  type RhythmEvent,
} from "./rhythm";

// ── Layout ────────────────────────────────────────────────────────────────

export interface ScoreLayout {
  width: number;
  height: number;
  /** Height of the paper band holding the score. */
  paperH: number;
  lanesTop: number;
  laneH: number;
  /** Staff space, px. */
  s: number;
  staffTop: number;
  staffMid: number;
  staffBottom: number;
  chordY: number;
  countY: number;
  /** Pixels per beat. */
  ppb: number;
  /** Where the play line sits, px from the left. */
  hitX: number;
  /** Width of the fixed clef / string-label column. */
  stickyW: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function computeScoreLayout(width: number, height: number, finest: 1 | 2 | 4): ScoreLayout {
  const paperH = Math.round(clamp(height * 0.46, 112, 176));
  const s = clamp(paperH / 13.5, 7, 11);
  const staffTop = Math.round(paperH * 0.37);
  const staffBottom = staffTop + 4 * s;
  const lanesTop = paperH + 2;
  const base = finest === 4 ? 116 : finest === 2 ? 86 : 64;
  const ppb = Math.round(base * clamp(width / 720, 0.9, 1.35));
  const stickyW = Math.round(clamp(5.8 * s + 8, 52, 74));
  return {
    width,
    height,
    paperH,
    lanesTop,
    laneH: Math.max(24, (height - lanesTop) / 4),
    s,
    staffTop,
    staffMid: staffTop + 2 * s,
    staffBottom,
    chordY: Math.round(staffTop - 2.9 * s),
    countY: Math.round(staffBottom + 3.25 * s),
    ppb,
    hitX: Math.round(Math.max(stickyW + 0.9 * ppb, width * 0.27)),
    stickyW,
  };
}

export function xOfBeat(L: ScoreLayout, beat: number): number {
  return beat * L.ppb;
}

/** Space left between a bar line and the first note of the bar. */
export function barPad(L: ScoreLayout): number {
  return 0.95 * L.s + 2;
}

export function yOfPos(L: ScoreLayout, pos: number): number {
  return L.staffMid - (pos * L.s) / 2;
}

// ── Primitives ────────────────────────────────────────────────────────────

export type Ink = "ink" | "dim" | "paper";

interface Base {
  /** Event index in the bar, for colouring a note by its result. */
  ev?: number;
  c?: Ink;
  /** Counting text under the staff (can be hidden). */
  count?: true;
}
export type Prim =
  | (Base & { t: "line"; x1: number; y1: number; x2: number; y2: number; w: number })
  | (Base & { t: "rect"; x: number; y: number; w: number; h: number })
  | (Base & { t: "ellipse"; cx: number; cy: number; rx: number; ry: number; rot: number })
  | (Base & { t: "circle"; cx: number; cy: number; r: number })
  | (Base & { t: "path"; d: string; stroke?: number })
  | (Base & {
      t: "text";
      x: number;
      y: number;
      s: string;
      size: number;
      anchor?: "start" | "middle" | "end";
      weight?: number;
      serif?: boolean;
    });

// ── Glyph outlines (unit = one staff space, y down) ───────────────────────

/** Map an absolute M/L/C/Q/Z path drawn in staff spaces onto the page. */
export function placePath(d: string, ox: number, oy: number, k: number): string {
  let axis = 0;
  return d.replace(/-?\d*\.?\d+/g, (num) => {
    const v = Number(num);
    const out = axis === 0 ? ox + v * k : oy + v * k;
    axis = 1 - axis;
    return out.toFixed(2);
  });
}

const BASS_CLEF_BODY =
  "M 0.10 -0.20 C 0.15 -0.95 0.75 -1.30 1.25 -1.25 C 2.00 -1.18 2.35 -0.55 2.30 0.10 " +
  "C 2.22 1.30 1.25 2.25 0.05 2.95 L 0.00 2.80 C 1.00 2.10 1.65 1.25 1.70 0.15 " +
  "C 1.75 -0.55 1.45 -1.00 1.05 -1.00 C 0.70 -1.00 0.45 -0.80 0.40 -0.45 Z";
const QUARTER_REST = "M -0.25 -1.45 L 0.38 -0.72 L -0.12 -0.05 L 0.40 0.62 C -0.05 0.38 -0.42 0.72 0.02 1.30";
const EIGHTH_REST_HOOK = "M -0.30 -0.42 C -0.05 -0.20 0.25 -0.30 0.45 -0.70";
const EIGHTH_REST_STEM = "M 0.45 -0.70 L -0.02 1.05";
const SIXTEENTH_REST_HOOK_1 = "M -0.12 -0.47 C 0.12 -0.27 0.40 -0.35 0.60 -0.78";
const SIXTEENTH_REST_HOOK_2 = "M -0.40 0.53 C -0.17 0.73 0.12 0.65 0.30 0.25";
const SIXTEENTH_REST_STEM = "M 0.60 -0.78 L 0.02 1.55";
const FLAG_UP = "M 0 0 C 0.10 0.70 1.10 1.00 0.95 2.30 C 0.85 1.60 0.45 1.20 0 1.10 Z";
const FLAG_DOWN = "M 0 0 C 0.10 -0.70 1.10 -1.00 0.95 -2.30 C 0.85 -1.60 0.45 -1.20 0 -1.10 Z";
const SHARP_BARS = [
  "M -0.55 -0.30 L 0.55 -0.62 L 0.55 -0.30 L -0.55 0.02 Z",
  "M -0.55 0.52 L 0.55 0.20 L 0.55 0.52 L -0.55 0.84 Z",
];
const SHARP_STEMS = ["M -0.28 -1.20 L -0.28 1.30", "M 0.28 -1.35 L 0.28 1.15"];
const NATURAL_BARS = [
  "M -0.28 -0.30 L 0.28 -0.48 L 0.28 -0.18 L -0.28 0.00 Z",
  "M -0.28 0.48 L 0.28 0.30 L 0.28 0.60 L -0.28 0.78 Z",
];
const NATURAL_STEMS = ["M -0.28 -1.30 L -0.28 0.55", "M 0.28 -0.55 L 0.28 1.30"];

/** Bass clef and 4/4, drawn at the left of the staff (for the fixed column). */
export function clefAndTime(L: ScoreLayout, x: number): Prim[] {
  const { s } = L;
  const fLine = yOfPos(L, 2);
  const timeX = x + 3.75 * s;
  const size = 2.75 * s;
  return [
    { t: "path", d: placePath(BASS_CLEF_BODY, x, fLine, s) },
    { t: "circle", cx: x + 0.4 * s, cy: fLine + 0.02 * s, r: 0.4 * s },
    { t: "circle", cx: x + 2.72 * s, cy: fLine - 0.5 * s, r: 0.16 * s },
    { t: "circle", cx: x + 2.72 * s, cy: fLine + 0.5 * s, r: 0.16 * s },
    { t: "text", x: timeX, y: L.staffMid - 0.04 * s, s: "4", size, anchor: "middle", weight: 900, serif: true },
    { t: "text", x: timeX, y: L.staffBottom - 0.04 * s, s: "4", size, anchor: "middle", weight: 900, serif: true },
  ];
}

// ── Engraving ─────────────────────────────────────────────────────────────

const HEAD_RX = 0.64;
const HEAD_RY = 0.46;
const STEM = 3.5;

interface NoteGeom {
  index: number;
  event: RhythmEvent;
  x: number;
  y: number;
  pos: number;
  sharp: boolean;
}

function stemUp(positions: readonly number[]): boolean {
  return Math.max(...positions) + Math.min(...positions) <= 0;
}

function stemX(L: ScoreLayout, g: NoteGeom, up: boolean): number {
  const rx = HEAD_RX * L.s;
  return up ? g.x + rx - 0.06 * L.s : g.x - rx + 0.06 * L.s;
}

export interface EngraveArgs {
  /** null draws the count-in bar. */
  bar: Bar | null;
  startBeat: number;
  /** Draw the bar line at the start of this bar. */
  barLine: boolean;
  /** Draw a final double bar line at the end. */
  finalLine: boolean;
  showNumber: boolean;
  loopLabel?: string;
}

export function engraveBar(L: ScoreLayout, args: EngraveArgs): Prim[] {
  const out: Prim[] = [];
  const { s } = L;
  const x0 = xOfBeat(L, args.startBeat);
  const lineW = Math.max(1, 0.12 * s);
  const barLineX = x0 - barPad(L);
  const countSize = clamp(1.15 * s, 10, 13);

  if (args.barLine) {
    out.push({ t: "line", x1: barLineX, y1: L.staffTop, x2: barLineX, y2: L.staffBottom, w: Math.max(1.2, 0.13 * s) });
  }
  if (args.finalLine) {
    const end = xOfBeat(L, args.startBeat + BEATS_PER_BAR) - barPad(L);
    out.push({ t: "line", x1: end - 0.6 * s, y1: L.staffTop, x2: end - 0.6 * s, y2: L.staffBottom, w: Math.max(1.2, 0.13 * s) });
    out.push({ t: "rect", x: end - 0.25 * s, y: L.staffTop, w: 0.45 * s, h: 4 * s });
  }

  if (!args.bar) {
    // Count-in: just the beats to count along with.
    out.push({ t: "text", x: x0, y: L.chordY, s: "준비", size: 1.3 * s, weight: 700, c: "dim" });
    for (let b = 0; b < BEATS_PER_BAR; b++) {
      out.push({ t: "text", x: xOfBeat(L, args.startBeat + b), y: L.countY, s: String(b + 1), size: countSize, anchor: "middle", weight: 700, c: "dim", count: true });
    }
    return out;
  }

  const bar = args.bar;
  let labelX = barLineX + 0.5 * s;
  if (bar.chord) {
    out.push({ t: "text", x: labelX, y: L.chordY, s: bar.chord, size: 1.55 * s, weight: 800, serif: true });
    labelX += 2.2 * s;
  }
  if (args.loopLabel) {
    out.push({ t: "text", x: labelX, y: L.chordY, s: args.loopLabel, size: 1.05 * s, weight: 600, c: "dim" });
  }
  if (args.showNumber && bar.number !== undefined) {
    out.push({ t: "text", x: barLineX + 1, y: L.staffTop - 0.45 * s, s: String(bar.number), size: 0.95 * s, c: "dim" });
  }

  // ── Counting under the staff ────────────────────────────────────────────
  const startsAt = new Map<number, RhythmEvent>();
  for (const event of bar.events) startsAt.set(event.tick, event);
  for (let b = 0; b < BEATS_PER_BAR; b++) {
    if (!startsAt.has(b * TPB)) {
      out.push({ t: "text", x: xOfBeat(L, args.startBeat + b), y: L.countY, s: String(b + 1), size: countSize, anchor: "middle", c: "dim", count: true });
    }
  }
  for (const event of bar.events) {
    const text = syllable(event.tick);
    if (!text) continue;
    const strong = !event.rest && !event.tiedFrom;
    out.push({
      t: "text",
      x: xOfBeat(L, args.startBeat + event.tick / TPB),
      y: L.countY,
      s: text,
      size: countSize,
      anchor: "middle",
      weight: strong ? 800 : 500,
      c: strong ? "ink" : "dim",
      count: true,
    });
  }

  // ── Rests ──────────────────────────────────────────────────────────────
  bar.events.forEach((event) => {
    if (!event.rest) return;
    const whole = event.dur === BEATS_PER_BAR * TPB;
    const cx = whole
      ? xOfBeat(L, args.startBeat + BEATS_PER_BAR / 2)
      : xOfBeat(L, args.startBeat + event.tick / TPB) + 0.7 * s;
    const cy = L.staffMid;
    if (event.code === "w") {
      out.push({ t: "rect", x: cx - 0.62 * s, y: cy - s, w: 1.24 * s, h: 0.5 * s });
    } else if (event.code === "h") {
      out.push({ t: "rect", x: cx - 0.62 * s, y: cy - 0.5 * s, w: 1.24 * s, h: 0.5 * s });
    } else if (event.code === "q") {
      out.push({ t: "path", d: placePath(QUARTER_REST, cx, cy, s), stroke: 0.3 * s });
    } else if (event.code === "e") {
      out.push({ t: "circle", cx: cx - 0.3 * s, cy: cy - 0.5 * s, r: 0.24 * s });
      out.push({ t: "path", d: placePath(EIGHTH_REST_HOOK, cx, cy, s), stroke: 0.14 * s });
      out.push({ t: "path", d: placePath(EIGHTH_REST_STEM, cx, cy, s), stroke: 0.15 * s });
    } else {
      out.push({ t: "circle", cx: cx - 0.12 * s, cy: cy - 0.55 * s, r: 0.23 * s });
      out.push({ t: "circle", cx: cx - 0.4 * s, cy: cy + 0.45 * s, r: 0.23 * s });
      out.push({ t: "path", d: placePath(SIXTEENTH_REST_HOOK_1, cx, cy, s), stroke: 0.13 * s });
      out.push({ t: "path", d: placePath(SIXTEENTH_REST_HOOK_2, cx, cy, s), stroke: 0.13 * s });
      out.push({ t: "path", d: placePath(SIXTEENTH_REST_STEM, cx, cy, s), stroke: 0.15 * s });
    }
    if (event.dotted) {
      out.push({ t: "circle", cx: cx + 0.95 * s, cy: cy - 0.5 * s, r: 0.17 * s });
    }
  });

  // ── Notes ──────────────────────────────────────────────────────────────
  const geoms = new Map<number, NoteGeom>();
  bar.events.forEach((event, index) => {
    if (event.rest || event.string === undefined || event.fret === undefined) return;
    const pitch = staffPitch(event.string, event.fret);
    geoms.set(index, {
      index,
      event,
      x: xOfBeat(L, args.startBeat + event.tick / TPB),
      y: yOfPos(L, pitch.pos),
      pos: pitch.pos,
      sharp: pitch.sharp,
    });
  });

  const rx = HEAD_RX * s;
  const ry = HEAD_RY * s;
  const sharpsInBar = new Map<number, boolean>();
  for (const g of geoms.values()) {
    const { event, index } = g;
    // Ledger lines.
    const ledger = (p: number) =>
      out.push({ t: "line", x1: g.x - rx - 0.38 * s, y1: yOfPos(L, p), x2: g.x + rx + 0.38 * s, y2: yOfPos(L, p), w: lineW * 1.1, ev: index });
    for (let p = -6; p >= g.pos; p -= 2) ledger(p);
    for (let p = 6; p <= g.pos; p += 2) ledger(p);
    // Accidentals (they last until the bar line).
    const already = sharpsInBar.get(g.pos);
    if (g.sharp && already !== true) {
      for (const d of SHARP_STEMS) out.push({ t: "path", d: placePath(d, g.x - rx - 0.95 * s, g.y, s), stroke: 0.09 * s, ev: index });
      for (const d of SHARP_BARS) out.push({ t: "path", d: placePath(d, g.x - rx - 0.95 * s, g.y, s), ev: index });
    } else if (!g.sharp && already === true) {
      for (const d of NATURAL_STEMS) out.push({ t: "path", d: placePath(d, g.x - rx - 0.85 * s, g.y, s), stroke: 0.09 * s, ev: index });
      for (const d of NATURAL_BARS) out.push({ t: "path", d: placePath(d, g.x - rx - 0.85 * s, g.y, s), ev: index });
    }
    sharpsInBar.set(g.pos, g.sharp);
    // Head.
    if (event.code === "w") {
      out.push({ t: "ellipse", cx: g.x, cy: g.y, rx: 0.8 * s, ry: 0.5 * s, rot: 0, ev: index });
      out.push({ t: "ellipse", cx: g.x, cy: g.y, rx: 0.36 * s, ry: 0.29 * s, rot: 35, c: "paper", ev: index });
    } else {
      out.push({ t: "ellipse", cx: g.x, cy: g.y, rx, ry, rot: -20, ev: index });
      if (event.code === "h") {
        out.push({ t: "ellipse", cx: g.x, cy: g.y, rx: 0.44 * s, ry: 0.2 * s, rot: -32, c: "paper", ev: index });
      }
    }
    // Augmentation dot (moved into the space when the note sits on a line).
    if (event.dotted) {
      const dotY = g.pos % 2 === 0 ? g.y - s / 2 : g.y;
      out.push({ t: "circle", cx: g.x + rx + 0.45 * s, cy: dotY, r: 0.17 * s, ev: index });
    }
  }

  // Stems, flags and beams.
  const { groups, flagged } = beamGroups(bar);
  const grouped = new Set(groups.flat());
  const stemW = Math.max(1.1, 0.12 * s);
  for (const [index, g] of geoms) {
    if (grouped.has(index) || g.event.code === "w") continue;
    const up = stemUp([g.pos]);
    const sx = stemX(L, g, up);
    const tip = up ? g.y - STEM * s : g.y + STEM * s;
    out.push({ t: "line", x1: sx, y1: g.y, x2: sx, y2: tip, w: stemW, ev: index });
    if (flagged.includes(index)) {
      const count = beamLevel(g.event);
      for (let k = 0; k < count; k++) {
        const fy = up ? tip + k * 0.78 * s : tip - k * 0.78 * s;
        out.push({ t: "path", d: placePath(up ? FLAG_UP : FLAG_DOWN, sx, fy, s), ev: index });
      }
    }
  }
  for (const group of groups) {
    const members = group.map((index) => geoms.get(index) as NoteGeom);
    const up = stemUp(members.map((g) => g.pos));
    const beamY = up
      ? Math.min(...members.map((g) => g.y)) - STEM * s
      : Math.max(...members.map((g) => g.y)) + STEM * s;
    const thick = 0.5 * s;
    const xs = members.map((g) => stemX(L, g, up));
    for (const [k, g] of members.entries()) {
      out.push({ t: "line", x1: xs[k], y1: g.y, x2: xs[k], y2: beamY, w: stemW, ev: g.index });
    }
    const beamRect = (xa: number, xb: number, level: number) => {
      const y = up ? beamY + level * 0.8 * s : beamY - level * 0.8 * s - thick;
      out.push({ t: "rect", x: Math.min(xa, xb) - stemW / 2, y, w: Math.abs(xb - xa) + stemW, h: thick });
    };
    beamRect(xs[0], xs[xs.length - 1], 0);
    const second = secondaryBeams(bar, group);
    for (const [a, b] of second.connect) beamRect(xs[a], xs[b], 1);
    for (const stub of second.stubs) {
      const neighbour = xs[stub.at + stub.dir] ?? xs[stub.at] + stub.dir * 2 * s;
      const len = Math.min(1.1 * s, Math.abs(neighbour - xs[stub.at]) * 0.5);
      beamRect(xs[stub.at], xs[stub.at] + stub.dir * len, 1);
    }
  }

  // Ties: below the head for stem-up notes, above for stem-down.
  bar.events.forEach((event, index) => {
    if (!event.tie) return;
    const g = geoms.get(index);
    if (!g) return;
    const nextIndex = bar.events.findIndex((other, i) => i > index && !other.rest);
    const nextX =
      nextIndex >= 0
        ? xOfBeat(L, args.startBeat + bar.events[nextIndex].tick / TPB)
        : xOfBeat(L, args.startBeat + BEATS_PER_BAR);
    const below = stemUp([g.pos]);
    const dir = below ? 1 : -1;
    const y = g.y + dir * 0.55 * s;
    const xa = g.x + rx * 0.9;
    const xb = nextX - rx * 0.9;
    const xm = (xa + xb) / 2;
    const depth = dir * Math.min(0.85 * s, 0.2 * (xb - xa) + 0.4 * s);
    out.push({
      t: "path",
      d: `M ${xa.toFixed(2)} ${y.toFixed(2)} Q ${xm.toFixed(2)} ${(y + depth).toFixed(2)} ${xb.toFixed(2)} ${y.toFixed(2)} Q ${xm.toFixed(2)} ${(y + depth * 0.72).toFixed(2)} ${xa.toFixed(2)} ${y.toFixed(2)} Z`,
      ev: index,
    });
  });

  return out;
}
