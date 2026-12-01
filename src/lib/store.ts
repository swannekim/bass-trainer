import { create } from "zustand";
import { loadJSON, saveJSON } from "./persist";
import { DEFAULT_SETTINGS, type QuizSettings, type QuizSummary } from "./quiz";

// Global client state shared across the trainer pages. ONE module-scoped
// store, no Provider needed. Read with narrow selectors
// (`useAppStore((s) => s.mirrored)`), never `useAppStore()` with no selector.

export type LoopSetting = "auto" | 1 | 2 | 4 | 8;
export type ClickSetting = "auto" | 0 | 1 | 2 | 4;

export interface RhythmRecord {
  /** Best accuracy (0 … 1) and the tempo it was played at. */
  acc: number;
  accBpm: number;
  /** Fastest tempo passed with 90% or more. */
  passBpm: number | null;
}

export interface RhythmSettings {
  exerciseId: string;
  bpmById: Record<string, number>;
  loops: LoopSetting;
  click: ClickSetting;
  showCounts: boolean;
  showGuide: boolean;
  guideSound: boolean;
  autoTempo: boolean;
  /** Sync offset, ms. */
  calibMs: number;
  records: Record<string, RhythmRecord>;
}

export const PASS_ACCURACY = 0.9;
const RHYTHM_KEY = "bft.rhythm.v1";

const DEFAULT_RHYTHM: RhythmSettings = {
  exerciseId: "1-1",
  bpmById: {},
  loops: "auto",
  click: "auto",
  showCounts: true,
  showGuide: true,
  guideSound: false,
  autoTempo: false,
  calibMs: 0,
  records: {},
};

const LOOPS: readonly LoopSetting[] = ["auto", 1, 2, 4, 8];
const CLICKS: readonly ClickSetting[] = ["auto", 0, 1, 2, 4];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Saved settings, keeping only well-formed values. */
function loadRhythm(): RhythmSettings {
  const saved = loadJSON(RHYTHM_KEY);
  const out: RhythmSettings = { ...DEFAULT_RHYTHM, bpmById: {}, records: {} };
  if (!isRecord(saved)) return out;
  if (typeof saved.exerciseId === "string") out.exerciseId = saved.exerciseId.slice(0, 12);
  if (isRecord(saved.bpmById)) {
    for (const [id, bpm] of Object.entries(saved.bpmById)) {
      if (typeof bpm === "number" && bpm >= 30 && bpm <= 200) out.bpmById[id.slice(0, 12)] = Math.round(bpm);
    }
  }
  if (LOOPS.includes(saved.loops as LoopSetting)) out.loops = saved.loops as LoopSetting;
  if (CLICKS.includes(saved.click as ClickSetting)) out.click = saved.click as ClickSetting;
  for (const key of ["showCounts", "showGuide", "guideSound", "autoTempo"] as const) {
    if (typeof saved[key] === "boolean") out[key] = saved[key] as boolean;
  }
  if (typeof saved.calibMs === "number" && Math.abs(saved.calibMs) <= 300) out.calibMs = Math.round(saved.calibMs);
  if (isRecord(saved.records)) {
    for (const [id, rec] of Object.entries(saved.records)) {
      if (!isRecord(rec) || typeof rec.acc !== "number" || typeof rec.accBpm !== "number") continue;
      out.records[id.slice(0, 12)] = {
        acc: Math.max(0, Math.min(1, rec.acc)),
        accBpm: rec.accBpm,
        passBpm: typeof rec.passBpm === "number" ? rec.passBpm : null,
      };
    }
  }
  return out;
}

interface AppState {
  /** Nut on the right (photo / audience view) — shared by every page. */
  mirrored: boolean;
  setMirrored: (mirrored: boolean) => void;
  /** Play everything one octave up (small phone speakers). */
  octaveUp: boolean;
  setOctaveUp: (octaveUp: boolean) => void;
  quizSettings: QuizSettings;
  setQuizSettings: (patch: Partial<QuizSettings>) => void;
  /** Most recent finished quiz, kept while the app stays open. */
  lastQuiz: QuizSummary | null;
  setLastQuiz: (summary: QuizSummary) => void;
  rhythm: RhythmSettings;
  setRhythm: (patch: Partial<RhythmSettings>) => void;
  setRhythmBpm: (exerciseId: string, bpm: number) => void;
  /** Keep the best result of a finished run. */
  recordRhythm: (exerciseId: string, accuracy: number, bpm: number) => void;
}

export const useAppStore = create<AppState>((set) => ({
  mirrored: false,
  setMirrored: (mirrored) => set({ mirrored }),
  octaveUp: false,
  setOctaveUp: (octaveUp) => set({ octaveUp }),
  quizSettings: DEFAULT_SETTINGS,
  setQuizSettings: (patch) => set((s) => ({ quizSettings: { ...s.quizSettings, ...patch } })),
  lastQuiz: null,
  setLastQuiz: (lastQuiz) => set({ lastQuiz }),
  rhythm: loadRhythm(),
  setRhythm: (patch) => set((s) => ({ rhythm: { ...s.rhythm, ...patch } })),
  setRhythmBpm: (exerciseId, bpm) =>
    set((s) => ({
      rhythm: {
        ...s.rhythm,
        bpmById: { ...s.rhythm.bpmById, [exerciseId]: Math.max(30, Math.min(200, Math.round(bpm))) },
      },
    })),
  recordRhythm: (exerciseId, accuracy, bpm) =>
    set((s) => {
      const old = s.rhythm.records[exerciseId];
      const better = !old || accuracy > old.acc + 1e-9 || (Math.abs(accuracy - old.acc) < 1e-9 && bpm > old.accBpm);
      const pass = accuracy >= PASS_ACCURACY ? Math.max(bpm, old?.passBpm ?? 0) : (old?.passBpm ?? null);
      const record: RhythmRecord = {
        acc: better ? accuracy : (old?.acc ?? accuracy),
        accBpm: better ? bpm : (old?.accBpm ?? bpm),
        passBpm: pass,
      };
      return { rhythm: { ...s.rhythm, records: { ...s.rhythm.records, [exerciseId]: record } } };
    }),
}));

useAppStore.subscribe((state, prev) => {
  if (state.rhythm !== prev.rhythm) saveJSON(RHYTHM_KEY, state.rhythm);
});
