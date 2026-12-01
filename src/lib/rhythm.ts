/**
 * Rhythm model for the 리듬 tab: note values, a compact text notation for the
 * exercises, struck notes with ties resolved, counting syllables ("1 e & a"),
 * beam grouping, written pitch on the bass clef, and the practice timeline
 * (one count-in bar, then the pattern repeated).
 *
 * Time is measured in ticks — 12 per quarter-note beat, so sixteenths are
 * 3 ticks — and the timeline converts to beats. Only 4/4 is used.
 */

export const TPB = 12;
export const BEATS_PER_BAR = 4;
export const TICKS_PER_BAR = TPB * BEATS_PER_BAR;
export const COUNT_IN_BEATS = BEATS_PER_BAR;

/** w = 온음표, h = 2분, q = 4분, e = 8분, s = 16분. */
export type DurCode = "w" | "h" | "q" | "e" | "s";
export type StringNo = 1 | 2 | 3 | 4;

const BASE_TICKS: Record<DurCode, number> = { w: 48, h: 24, q: 12, e: 6, s: 3 };

export interface RhythmEvent {
  /** Start within the bar, ticks. */
  tick: number;
  /** Length, ticks (dot included). */
  dur: number;
  code: DurCode;
  dotted: boolean;
  rest: boolean;
  string?: StringNo;
  fret?: number;
  /** Held into the next note (a tie starts here). */
  tie?: boolean;
  /** Continuation of the previous note through a tie — not plucked again. */
  tiedFrom?: boolean;
}

export interface Bar {
  events: RhythmEvent[];
  /** Chord name printed above the bar (e.g. "D"). */
  chord?: string;
  /** Bar number as printed in the source score. */
  number?: number;
}

// ── Text notation ────────────────────────────────────────────────────────
// One token per note or rest, separated by spaces:
//   <value>[.]<r | string/fret>[~]
// e.g. "q4/0" = 4분음표 4번줄 개방, "e.3/3" = 점8분 3번줄 3프렛, "sr" = 16분쉼표,
// "w3/5~" = 온음표, 다음 음과 붙임줄.
const TOKEN = /^([whqes])(\.?)(?:(r)|([1-4])\/(\d{1,2}))(~?)$/;

export function parseBar(src: string, chord?: string, number?: number): Bar {
  const events: RhythmEvent[] = [];
  let tick = 0;
  for (const token of src.trim().split(/\s+/)) {
    const m = TOKEN.exec(token);
    if (!m) throw new Error(`Unknown token "${token}" in "${src}"`);
    const code = m[1] as DurCode;
    const dotted = m[2] === ".";
    const dur = BASE_TICKS[code] * (dotted ? 1.5 : 1);
    const rest = m[3] === "r";
    const event: RhythmEvent = { tick, dur, code, dotted, rest };
    if (!rest) {
      event.string = Number(m[4]) as StringNo;
      event.fret = Number(m[5]);
      if (m[6] === "~") event.tie = true;
    } else if (m[6] === "~") {
      throw new Error(`A rest cannot be tied: "${token}"`);
    }
    events.push(event);
    tick += dur;
  }
  if (tick !== TICKS_PER_BAR) {
    throw new Error(`Bar "${src}" lasts ${tick / TPB} beats, not ${BEATS_PER_BAR}`);
  }
  return { events, chord, number };
}

/** Mark the note after every tie as a continuation; the pitch must match. */
export function linkTies(bars: Bar[]): Bar[] {
  const flat = bars.flatMap((bar) => bar.events);
  flat.forEach((event, i) => {
    if (!event.tie) return;
    const next = flat[i + 1];
    if (!next || next.rest || next.string !== event.string || next.fret !== event.fret) {
      throw new Error("A tie must lead into the same note");
    }
    next.tiedFrom = true;
  });
  return bars;
}

// ── Struck notes ─────────────────────────────────────────────────────────

export interface PatternNote {
  /** Order within the pattern. */
  index: number;
  bar: number;
  event: number;
  /** Start from the top of the pattern, ticks. */
  startTick: number;
  /** Sounding length including tied continuations, ticks. */
  durTicks: number;
  string: StringNo;
  fret: number;
}

/** The notes the right hand actually plucks, with ties folded into one long note. */
export function patternNotes(bars: readonly Bar[]): PatternNote[] {
  const notes: PatternNote[] = [];
  bars.forEach((bar, b) => {
    bar.events.forEach((event, e) => {
      if (event.rest || event.string === undefined || event.fret === undefined) return;
      const startTick = b * TICKS_PER_BAR + event.tick;
      if (event.tiedFrom && notes.length > 0) {
        notes[notes.length - 1].durTicks += event.dur;
        return;
      }
      notes.push({
        index: notes.length,
        bar: b,
        event: e,
        startTick,
        durTicks: event.dur,
        string: event.string,
        fret: event.fret,
      });
    });
  });
  return notes;
}

/** 1 = only quarters (or longer), 2 = eighths, 4 = sixteenths. */
export function finestSubdivision(bars: readonly Bar[]): 1 | 2 | 4 {
  let finest: 1 | 2 | 4 = 1;
  for (const bar of bars) {
    for (const event of bar.events) {
      if (event.tick % 6 !== 0 || event.dur % 6 !== 0) return 4;
      if (event.tick % TPB !== 0 || event.dur % TPB !== 0) finest = 2;
    }
  }
  return finest;
}

// ── Counting ─────────────────────────────────────────────────────────────

/** Count syllable for a position in the bar: "1"–"4" on the beat, then "e", "&", "a". */
export function syllable(tickInBar: number): string {
  const beat = Math.floor(tickInBar / TPB);
  const sub = tickInBar % TPB;
  if (sub === 0) return String(beat + 1);
  if (sub === 3) return "e";
  if (sub === 6) return "&";
  if (sub === 9) return "a";
  return "";
}

/** Readable count for one bar, e.g. "1 . . a | . e . . | 3 | ." (notes only). */
export function countLine(bar: Bar): string {
  const parts: string[] = [];
  for (let beat = 0; beat < BEATS_PER_BAR; beat++) {
    const inBeat = bar.events.filter(
      (event) => !event.rest && !event.tiedFrom && Math.floor(event.tick / TPB) === beat,
    );
    parts.push(inBeat.length ? inBeat.map((event) => syllable(event.tick)).join(" ") : "–");
  }
  return parts.join(" | ");
}

// ── Pitch ────────────────────────────────────────────────────────────────

/** Sounding MIDI note of each open string (E1, A1, D2, G2). */
export const OPEN_MIDI: Record<StringNo, number> = { 1: 43, 2: 38, 3: 33, 4: 28 };

export function soundingMidi(string: StringNo, fret: number): number {
  return OPEN_MIDI[string] + fret;
}

export function frequencyOf(string: StringNo, fret: number): number {
  return 440 * Math.pow(2, (soundingMidi(string, fret) - 69) / 12);
}

const LETTER_OF_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const SHARP_OF_PC = [false, true, false, true, false, false, true, false, true, false, true, false];
const LETTER_NAMES = ["C", "D", "E", "F", "G", "A", "B"];

export interface StaffPitch {
  /** Steps from the middle line (D3 written): 0 = middle line, +1 = space above. */
  pos: number;
  sharp: boolean;
  /** Written note name with octave, e.g. "D3". */
  name: string;
}

/**
 * Where a string/fret sits on the bass clef. Bass is written an octave
 * above how it sounds, so the open E string sits on the ledger line below
 * the staff and open G in the top space.
 */
export function staffPitch(string: StringNo, fret: number): StaffPitch {
  const written = soundingMidi(string, fret) + 12;
  const octave = Math.floor(written / 12) - 1;
  const pc = written % 12;
  const letter = LETTER_OF_PC[pc];
  const diatonic = octave * 7 + letter;
  const middleLine = 3 * 7 + 1; // D3
  return {
    pos: diatonic - middleLine,
    sharp: SHARP_OF_PC[pc],
    name: `${LETTER_NAMES[letter]}${SHARP_OF_PC[pc] ? "♯" : ""}${octave}`,
  };
}

// ── Beaming ──────────────────────────────────────────────────────────────

function beamable(event: RhythmEvent): boolean {
  if (event.rest || (event.code !== "e" && event.code !== "s")) return false;
  const inBeat = event.tick % TPB;
  return inBeat + event.dur <= TPB;
}

/** Beam level of a note: 1 = eighth (dotted or not), 2 = sixteenth. */
export function beamLevel(event: RhythmEvent): 1 | 2 {
  return event.code === "s" ? 2 : 1;
}

/**
 * Notes are beamed beat by beat (across rests inside the beat, as in the
 * academy book); a lone eighth or sixteenth in its beat gets flags instead.
 */
export function beamGroups(bar: Bar): { groups: number[][]; flagged: number[] } {
  const groups: number[][] = [];
  const flagged: number[] = [];
  for (let beat = 0; beat < BEATS_PER_BAR; beat++) {
    const members: number[] = [];
    bar.events.forEach((event, i) => {
      if (Math.floor(event.tick / TPB) === beat && beamable(event)) members.push(i);
    });
    if (members.length >= 2) groups.push(members);
    else if (members.length === 1) flagged.push(members[0]);
  }
  bar.events.forEach((event, i) => {
    if (!event.rest && (event.code === "e" || event.code === "s") && !beamable(event)) flagged.push(i);
  });
  return { groups, flagged: flagged.sort((a, b) => a - b) };
}

export interface SecondaryBeams {
  /** Pairs of positions in the group joined by a sixteenth beam. */
  connect: [number, number][];
  /** Sixteenths with a short beam stub, pointing right (+1) or left (−1). */
  stubs: { at: number; dir: 1 | -1 }[];
}

/**
 * Sixteenth-level beams inside a beam group. Two sixteenths are joined when
 * nothing longer than a sixteenth rest separates them; a sixteenth with no
 * partner gets a stub (right for the first note, left otherwise).
 */
export function secondaryBeams(bar: Bar, group: readonly number[]): SecondaryBeams {
  const connect: [number, number][] = [];
  const joined = new Set<number>();
  for (let k = 0; k + 1 < group.length; k++) {
    const a = bar.events[group[k]];
    const b = bar.events[group[k + 1]];
    if (beamLevel(a) !== 2 || beamLevel(b) !== 2) continue;
    const between = bar.events.filter((event) => event.tick > a.tick && event.tick < b.tick);
    if (between.every((event) => event.rest && event.code === "s")) {
      connect.push([k, k + 1]);
      joined.add(k);
      joined.add(k + 1);
    }
  }
  const stubs: { at: number; dir: 1 | -1 }[] = [];
  group.forEach((index, k) => {
    if (beamLevel(bar.events[index]) === 2 && !joined.has(k)) stubs.push({ at: k, dir: k === 0 ? 1 : -1 });
  });
  return { connect, stubs };
}

// ── Timeline ─────────────────────────────────────────────────────────────

export interface StripBar {
  key: string;
  kind: "countin" | "bar";
  loop: number;
  /** Bar index within the pattern (−1 for the count-in). */
  bar: number;
  startBeat: number;
}

export interface TimedNote extends PatternNote {
  /** Unique within the timeline. */
  id: number;
  loop: number;
  /** From the start of the count-in, beats. */
  onsetBeat: number;
  durBeat: number;
}

export interface Timeline {
  loops: number;
  patternBeats: number;
  /** Count-in plus every repeat. */
  totalBeats: number;
  bars: StripBar[];
  notes: TimedNote[];
}

export function buildTimeline(bars: readonly Bar[], loops: number): Timeline {
  const patternBeats = bars.length * BEATS_PER_BAR;
  const stripBars: StripBar[] = [{ key: "countin", kind: "countin", loop: -1, bar: -1, startBeat: 0 }];
  const notes: TimedNote[] = [];
  const pattern = patternNotes(bars);
  for (let loop = 0; loop < loops; loop++) {
    const loopStart = COUNT_IN_BEATS + loop * patternBeats;
    bars.forEach((_, b) => {
      stripBars.push({
        key: `${loop}:${b}`,
        kind: "bar",
        loop,
        bar: b,
        startBeat: loopStart + b * BEATS_PER_BAR,
      });
    });
    for (const note of pattern) {
      notes.push({
        ...note,
        id: notes.length,
        loop,
        onsetBeat: loopStart + note.startTick / TPB,
        durBeat: note.durTicks / TPB,
      });
    }
  }
  return {
    loops,
    patternBeats,
    totalBeats: COUNT_IN_BEATS + loops * patternBeats,
    bars: stripBars,
    notes,
  };
}

// ── Metronome ────────────────────────────────────────────────────────────

export type ClickLevel = "accent" | "beat" | "sub";
export interface ClickEvent {
  beat: number;
  level: ClickLevel;
}

/**
 * Clicks for a run: the count-in always clicks quarters (accent on 1); after
 * that `per` clicks per beat (1, 2 or 4), or none when `per` is 0.
 */
export function clickPlan(timeline: Timeline, per: 0 | 1 | 2 | 4): ClickEvent[] {
  const clicks: ClickEvent[] = [];
  for (let b = 0; b < COUNT_IN_BEATS; b++) clicks.push({ beat: b, level: b === 0 ? "accent" : "beat" });
  if (per === 0) return clicks;
  for (let b = COUNT_IN_BEATS; b < timeline.totalBeats; b++) {
    const barStart = (b - COUNT_IN_BEATS) % BEATS_PER_BAR === 0;
    clicks.push({ beat: b, level: barStart ? "accent" : "beat" });
    for (let k = 1; k < per; k++) clicks.push({ beat: b + k / per, level: "sub" });
  }
  return clicks;
}
