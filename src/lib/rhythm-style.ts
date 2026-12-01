import type { ScoreLayout } from "./notation";
import type { StringNo } from "./rhythm";
import type { NoteResult } from "./rhythm-judge";

/** Paper and ink of the score band. */
export const PAPER = "#f4ecdb";
export const INK = "#1f1a14";
export const DIM = "#6f6453";
export const SERIF = "Georgia, 'Times New Roman', 'Noto Serif', serif";
/** Notehead colours on paper, by result. */
export const NOTE_INK = { good: "#047857", ok: "#b45309", bad: "#be123c", active: "#6d28d9" } as const;
/** String colours of the fretboard: red for E/A, blue for D/G. */
export const LANE_TONE: Record<StringNo, string> = { 1: "#6cb8ff", 2: "#6cb8ff", 3: "#ff7a7a", 4: "#ff7a7a" };
/** Result colours on the dark lanes. */
export const LANE_RESULT = { good: "#34d399", ok: "#fbbf24", bad: "#fb7185" } as const;

export type Tone = "good" | "ok" | "bad";

export function resultTone(result: NoteResult | undefined): Tone | null {
  if (!result?.verdict) return null;
  if (result.verdict === "miss") return "bad";
  return result.verdict === "ok" ? "ok" : "good";
}

export function laneCenter(L: ScoreLayout, string: StringNo): number {
  return L.lanesTop + (string - 1) * L.laneH + L.laneH / 2;
}

export interface InputMark {
  key: number;
  string: StringNo;
  /** Judge-clock beats. */
  start: number;
  end: number;
}

export interface ExtraMark {
  key: number;
  string: StringNo;
  beat: number;
}
