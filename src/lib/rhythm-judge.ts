import type { StringNo } from "./rhythm";

/**
 * Rhythm judging. Times are seconds on the run clock (0 = first count-in
 * beat), already corrected for the user's sync offset.
 *
 * - Press: each note has a timing window (±140 ms at most, and never more
 *   than half the gap to its neighbours, so windows never overlap). A press
 *   on the right string inside it is 정확 / 좋아요 / 아쉬움 by distance. A press
 *   on another string is a 다른 줄 tap; the note can still be caught in time.
 *   A press just before the window is "too early" (a wasted tap; the note
 *   stays open), just after a missed note "too late", and any other press is
 *   a tap where nothing should be played (a rest).
 * - Release: notes of a beat or longer must be held for at least 70% of
 *   their value; any note held well past its end (a quarter of a beat) is
 *   held too long — that is how rests are checked.
 */

export type Hit = "perfect" | "good" | "ok";
export type Verdict = Hit | "miss";
export type LengthVerdict = "ok" | "short" | "long";

export interface JudgeNote {
  id: number;
  /** Seconds from the start of the run. */
  onset: number;
  /** Seconds. */
  dur: number;
  string: StringNo;
  /** Pattern bar index, for "which bars to review". */
  bar: number;
}

export interface NoteResult {
  verdict: Verdict | null;
  /** Press time − note time, ms (negative = early). Null when never pressed. */
  deltaMs: number | null;
  length: LengthVerdict | null;
  /** Someone pressed another string around this note. */
  wrongTap: boolean;
}

export type JudgeEvent =
  | { kind: "hit"; id: number; verdict: Hit; deltaMs: number }
  | { kind: "miss"; id: number; wrongString: boolean }
  /** Pressed the right string well before the note (counts as a wasted tap; the note stays open). */
  | { kind: "early"; id: number; deltaMs: number }
  /** Pressed the right string after the note was already missed. */
  | { kind: "late"; id: number; deltaMs: number }
  | { kind: "wrongString"; id: number; expected: StringNo; got: StringNo }
  | { kind: "extra"; string: StringNo; t: number }
  | { kind: "length"; id: number; length: LengthVerdict };

export interface RhythmSummary {
  total: number;
  perfect: number;
  good: number;
  ok: number;
  miss: number;
  /** Misses where a different string was played. */
  missWrongString: number;
  /** Taps where nothing should be played. */
  extras: number;
  wrongTaps: number;
  short: number;
  long: number;
  /** Notes whose length was checked. */
  lengthJudged: number;
  /** Average press offset of the notes that were hit, ms. */
  meanDeltaMs: number | null;
  early: number;
  late: number;
  /** 0 … 1 */
  accuracy: number;
  maxCombo: number;
  /** Pattern bar indices with the most misses (up to three). */
  weakBars: number[];
}

export const WINDOW = { perfect: 0.045, good: 0.09, ok: 0.14 };
/** Presses this far outside the window still count as "too early / too late". */
const OUTER = 0.3;
const POINTS: Record<Verdict, number> = { perfect: 100, good: 90, ok: 60, miss: 0 };
const LENGTH_FACTOR = 0.8;
const TAP_PENALTY = 8;

interface ActivePress {
  noteId: number | null;
  pressAt: number;
}

export class RhythmJudge {
  readonly notes: readonly JudgeNote[];
  readonly results: NoteResult[];
  private readonly windows: number[];
  private readonly outers: number[];
  private readonly spb: number;
  private readonly active = new Map<StringNo, ActivePress>();
  private readonly indexById = new Map<number, number>();
  /** Notes before this index are all judged (they finish in time order). */
  private cursor = 0;
  extras: { string: StringNo; t: number }[] = [];
  wrongTaps = 0;
  combo = 0;
  maxCombo = 0;

  constructor(notes: readonly JudgeNote[], secondsPerBeat: number) {
    this.notes = [...notes].sort((a, b) => a.onset - b.onset);
    this.spb = secondsPerBeat;
    this.results = this.notes.map(() => ({ verdict: null, deltaMs: null, length: null, wrongTap: false }));
    this.notes.forEach((note, i) => this.indexById.set(note.id, i));
    const gaps = this.notes.map((note, i) => {
      const prev = i > 0 ? note.onset - this.notes[i - 1].onset : Infinity;
      const next = i + 1 < this.notes.length ? this.notes[i + 1].onset - note.onset : Infinity;
      return Math.min(prev, next);
    });
    this.windows = gaps.map((gap) => Math.min(WINDOW.ok, Math.max(0.03, gap * 0.5)));
    this.outers = gaps.map((gap, i) => Math.max(this.windows[i], Math.min(OUTER, gap * 0.45)));
  }

  /** Index (in time order) of the note whose window contains `t`, if any. */
  private inWindow(t: number): number {
    for (let i = Math.max(0, this.cursor - 2); i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.onset - this.windows[i] > t) break;
      if (Math.abs(t - note.onset) <= this.windows[i]) return i;
    }
    return -1;
  }

  /** Nearest note on `string` whose outer zone contains `t`. */
  private inOuter(t: number, string: StringNo): number {
    let best = -1;
    let bestAbs = Infinity;
    for (let i = Math.max(0, this.cursor - 4); i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.onset - this.outers[i] > t) break;
      const abs = Math.abs(t - note.onset);
      if (note.string === string && abs <= this.outers[i] && abs < bestAbs) {
        best = i;
        bestAbs = abs;
      }
    }
    return best;
  }

  private longTolerance(): number {
    return Math.max(0.25 * this.spb, 0.12);
  }

  private judgeLength(i: number, pressAt: number, releaseAt: number): LengthVerdict {
    const note = this.notes[i];
    const end = note.onset + note.dur;
    if (note.dur >= this.spb * 0.999 && releaseAt - pressAt < 0.7 * note.dur) return "short";
    if (releaseAt > end + this.longTolerance()) return "long";
    return "ok";
  }

  private settle(string: StringNo, t: number, out: JudgeEvent[]): void {
    const press = this.active.get(string);
    if (!press) return;
    this.active.delete(string);
    if (press.noteId === null) return;
    const result = this.results[press.noteId];
    if (result.length !== null || result.verdict === null || result.verdict === "miss") return;
    result.length = this.judgeLength(press.noteId, press.pressAt, t);
    out.push({ kind: "length", id: this.notes[press.noteId].id, length: result.length });
  }

  press(string: StringNo, t: number): JudgeEvent[] {
    const out: JudgeEvent[] = [];
    // A new pluck on a string ends whatever that string was still holding.
    this.settle(string, t, out);
    const i = this.inWindow(t);
    if (i >= 0) {
      const note = this.notes[i];
      const result = this.results[i];
      if (result.verdict === null && note.string === string) {
        const delta = t - note.onset;
        const abs = Math.abs(delta);
        const w = this.windows[i];
        const verdict: Hit = abs <= Math.min(WINDOW.perfect, w) ? "perfect" : abs <= Math.min(WINDOW.good, w) ? "good" : "ok";
        result.verdict = verdict;
        result.deltaMs = delta * 1000;
        this.combo += 1;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.active.set(string, { noteId: i, pressAt: t });
        out.push({ kind: "hit", id: note.id, verdict, deltaMs: delta * 1000 });
        return out;
      }
      if (result.verdict === null && note.string !== string) {
        result.wrongTap = true;
        this.wrongTaps += 1;
        this.combo = 0;
        this.active.set(string, { noteId: null, pressAt: t });
        out.push({ kind: "wrongString", id: note.id, expected: note.string, got: string });
        return out;
      }
    }
    // Just outside a window on the right string: too early, or too late.
    const j = this.inOuter(t, string);
    if (j >= 0) {
      const result = this.results[j];
      const delta = (t - this.notes[j].onset) * 1000;
      if (result.verdict === null && delta < 0) {
        this.extras.push({ string, t });
        this.combo = 0;
        this.active.set(string, { noteId: null, pressAt: t });
        out.push({ kind: "early", id: this.notes[j].id, deltaMs: delta });
        return out;
      }
      if (result.verdict === "miss" && result.deltaMs === null && delta > 0) {
        result.deltaMs = delta;
        this.active.set(string, { noteId: null, pressAt: t });
        out.push({ kind: "late", id: this.notes[j].id, deltaMs: delta });
        return out;
      }
    }
    this.extras.push({ string, t });
    this.combo = 0;
    this.active.set(string, { noteId: null, pressAt: t });
    out.push({ kind: "extra", string, t });
    return out;
  }

  release(string: StringNo, t: number): JudgeEvent[] {
    const out: JudgeEvent[] = [];
    this.settle(string, t, out);
    return out;
  }

  /** Close windows that have passed and flag notes being held too long. */
  advance(t: number): JudgeEvent[] {
    const out: JudgeEvent[] = [];
    while (this.cursor < this.notes.length) {
      const i = this.cursor;
      const note = this.notes[i];
      if (t <= note.onset + this.windows[i]) break;
      const result = this.results[i];
      if (result.verdict === null) {
        result.verdict = "miss";
        this.combo = 0;
        out.push({ kind: "miss", id: note.id, wrongString: result.wrongTap });
      }
      this.cursor += 1;
    }
    for (const press of this.active.values()) {
      if (press.noteId === null) continue;
      const result = this.results[press.noteId];
      const note = this.notes[press.noteId];
      if (result.length === null && result.verdict !== "miss" && t > note.onset + note.dur + this.longTolerance()) {
        result.length = "long";
        out.push({ kind: "length", id: note.id, length: "long" });
      }
    }
    return out;
  }

  /** End of the run: let go of everything and miss whatever is left. */
  finish(t: number): JudgeEvent[] {
    const out: JudgeEvent[] = [];
    for (const string of [...this.active.keys()]) this.settle(string, t, out);
    out.push(...this.advance(Infinity));
    return out;
  }

  /** Result for a timeline note id. */
  resultFor(id: number): NoteResult | undefined {
    const i = this.indexById.get(id);
    return i === undefined ? undefined : this.results[i];
  }

  /** Accuracy over the notes judged so far (null before the first). */
  runningAccuracy(): number | null {
    let points = 0;
    let judged = 0;
    this.results.forEach((result) => {
      if (result.verdict === null) return;
      judged += 1;
      points += POINTS[result.verdict] * (result.length === "short" || result.length === "long" ? LENGTH_FACTOR : 1);
    });
    if (judged === 0) return null;
    const penalty = TAP_PENALTY * (this.extras.length + this.wrongTaps);
    return Math.max(0, Math.min(1, (points - penalty) / (100 * judged)));
  }

  summary(): RhythmSummary {
    const count = (v: Verdict) => this.results.filter((r) => r.verdict === v).length;
    const hits = this.results.filter((r) => r.verdict !== null && r.verdict !== "miss" && r.deltaMs !== null);
    const deltas = hits.map((r) => r.deltaMs as number);
    let points = 0;
    this.results.forEach((r) => {
      if (r.verdict === null) return;
      points += POINTS[r.verdict] * (r.length === "short" || r.length === "long" ? LENGTH_FACTOR : 1);
    });
    const total = this.notes.length;
    const penalty = TAP_PENALTY * (this.extras.length + this.wrongTaps);
    const missesByBar = new Map<number, number>();
    this.results.forEach((r, i) => {
      if (r.verdict === "miss") missesByBar.set(this.notes[i].bar, (missesByBar.get(this.notes[i].bar) ?? 0) + 1);
    });
    const weakBars = [...missesByBar.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 3)
      .map(([bar]) => bar);
    return {
      total,
      perfect: count("perfect"),
      good: count("good"),
      ok: count("ok"),
      miss: count("miss"),
      missWrongString: this.results.filter((r) => r.verdict === "miss" && r.wrongTap).length,
      extras: this.extras.length,
      wrongTaps: this.wrongTaps,
      short: this.results.filter((r) => r.length === "short").length,
      long: this.results.filter((r) => r.length === "long").length,
      lengthJudged: this.results.filter((r) => r.length !== null).length,
      meanDeltaMs: deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : null,
      early: deltas.filter((d) => d < -WINDOW.perfect * 1000).length,
      late: deltas.filter((d) => d > WINDOW.perfect * 1000).length,
      accuracy: total === 0 ? 0 : Math.max(0, Math.min(1, (points - penalty) / (100 * total))),
      maxCombo: this.maxCombo,
      weakBars,
    };
  }
}
