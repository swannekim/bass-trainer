import { getAudioContext, pluck, type Voice } from "./bass-audio";
import {
  COUNT_IN_BEATS,
  clickPlan,
  frequencyOf,
  type ClickLevel,
  type StringNo,
  type Timeline,
} from "./rhythm";
import { RhythmJudge, type JudgeEvent, type RhythmSummary } from "./rhythm-judge";

/**
 * Runs one practice pass: schedules the count-in, metronome and (for 듣기 or
 * the guide sound) the notes a little ahead on the audio clock, maps taps to
 * the moment they were heard, feeds the judge, and reports every animation
 * frame so the page can scroll the score in step with the sound.
 *
 * Clock: beat 0 is the first count-in click. Taps are mapped through the
 * audio output timestamp (what is being heard right now), then shifted by
 * the user's sync offset.
 */

export type RunMode = "play" | "demo" | "calibrate";
export type RunPhase = "idle" | "countin" | "play" | "demo" | "calibrate";

export interface RunOptions {
  mode: RunMode;
  timeline: Timeline;
  bpm: number;
  /** Clicks per beat after the count-in (0 = count-in only). */
  clicksPerBeat: 0 | 1 | 2 | 4;
  /** While playing, also sound the notes quietly. */
  guideSound: boolean;
  /** Sync offset, ms: how late taps land when they feel on time. */
  calibMs: number;
  octaveUp: boolean;
}

export interface RunResult {
  mode: RunMode;
  summary: RhythmSummary | null;
  /** Measured sync offset (calibration only); null when there were too few taps. */
  calibMs: number | null;
}

export interface RunnerCallbacks {
  onPhase: (phase: RunPhase) => void;
  /** Every animation frame: the beat being heard, and the same moment on the judge's clock. */
  onFrame: (beat: number, judgeBeat: number) => void;
  onJudge: (events: JudgeEvent[]) => void;
  onDone: (result: RunResult) => void;
}

export const CALIBRATION_BPM = 80;
export const CALIBRATION_BEATS = 12;
/** Sounds are queued this far ahead on the audio clock (covers short main-thread stalls). */
const LOOKAHEAD = 0.3;
/** Gap between pressing start and the first count-in click. */
const START_LEAD = 0.25;
const TICK_MS = 25;
/** Judge a little behind "now" so a tap delivered late is not counted as a miss. */
const JUDGE_LAG = 0.06;

type PlanItem =
  | { beat: number; kind: "click"; level: ClickLevel }
  | { beat: number; kind: "note"; freq: number; hold: number; velocity: number };

interface Scheduled {
  end: number;
  voice?: Voice | null;
  osc?: OscillatorNode;
}

interface WakeLockLike {
  release: () => Promise<void>;
}
type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: "screen") => Promise<WakeLockLike> };
};

/** Audio-clock time of what the speaker was playing at `perfMs` (performance.now() time). */
export function ctxTimeAtPerf(ctx: AudioContext, perfMs: number): number {
  const now = performance.now();
  const perf = Math.abs(perfMs - now) > 2000 ? now : perfMs;
  try {
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0 && ts.contextTime > 0) {
      return ts.contextTime + (perf - ts.performanceTime) / 1000;
    }
  } catch {
    // fall through to the latency estimate
  }
  const latency = ctx.outputLatency || ctx.baseLatency || 0;
  return ctx.currentTime - latency - (now - perf) / 1000;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class RhythmRunner {
  private readonly cb: RunnerCallbacks;
  private ctx: AudioContext | null = null;
  private opts: RunOptions | null = null;
  private startCtx = 0;
  private spb = 0.5;
  private plan: PlanItem[] = [];
  private planIndex = 0;
  private endBeat = 0;
  private timer: number | null = null;
  private raf: number | null = null;
  private scheduled: Scheduled[] = [];
  private held = new Map<StringNo, Voice | null>();
  private clickBus: GainNode | null = null;
  private calibTaps: number[] = [];
  private wake: WakeLockLike | null = null;
  private runId = 0;
  private phase: RunPhase = "idle";
  /** Judge of the current (or last finished) play run. */
  judge: RhythmJudge | null = null;
  /** Free-play pitch when no run is active. */
  octaveUp = false;

  constructor(callbacks: RunnerCallbacks) {
    this.cb = callbacks;
  }

  get currentPhase(): RunPhase {
    return this.phase;
  }

  get secondsPerBeat(): number {
    return this.spb;
  }

  private setPhase(phase: RunPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.cb.onPhase(phase);
  }

  async start(opts: RunOptions): Promise<boolean> {
    this.halt();
    const ctx = getAudioContext();
    if (!ctx) return false;
    const id = ++this.runId;
    if (ctx.state !== "running") {
      try {
        await ctx.resume();
      } catch {
        // checked below
      }
    }
    if (id !== this.runId) return false;
    this.ctx = ctx;
    this.opts = opts;
    this.octaveUp = opts.octaveUp;
    const bpm = opts.mode === "calibrate" ? CALIBRATION_BPM : opts.bpm;
    this.spb = 60 / bpm;
    this.startCtx = ctx.currentTime + START_LEAD;
    this.calibTaps = [];

    const items: PlanItem[] = [];
    if (opts.mode === "calibrate") {
      for (let b = 0; b < CALIBRATION_BEATS; b++) {
        items.push({ beat: b, kind: "click", level: b % 4 === 0 ? "accent" : "beat" });
      }
      this.endBeat = CALIBRATION_BEATS;
      this.judge = null;
    } else {
      for (const click of clickPlan(opts.timeline, opts.clicksPerBeat)) {
        items.push({ beat: click.beat, kind: "click", level: click.level });
      }
      if (opts.mode === "demo" || opts.guideSound) {
        const velocity = opts.mode === "demo" ? 0.9 : 0.32;
        for (const note of opts.timeline.notes) {
          items.push({
            beat: note.onsetBeat,
            kind: "note",
            freq: frequencyOf(note.string, note.fret) * (opts.octaveUp ? 2 : 1),
            hold: Math.max(0.06, note.durBeat * this.spb * 0.92),
            velocity,
          });
        }
      }
      this.endBeat = opts.timeline.totalBeats;
      this.judge =
        opts.mode === "play"
          ? new RhythmJudge(
              opts.timeline.notes.map((note) => ({
                id: note.id,
                onset: note.onsetBeat * this.spb,
                dur: note.durBeat * this.spb,
                string: note.string,
                bar: note.bar,
              })),
              this.spb,
            )
          : null;
    }
    this.plan = items.sort((a, b) => a.beat - b.beat || (a.kind === "click" ? -1 : 1));
    this.planIndex = 0;

    this.setPhase(opts.mode === "calibrate" ? "calibrate" : opts.mode === "demo" ? "demo" : "countin");
    // Queue the first clicks right away so a busy first frame cannot swallow them.
    this.tick(START_LEAD + LOOKAHEAD);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.raf = requestAnimationFrame(this.frame);
    this.keepAwake();
    return true;
  }

  /** Stop now; no result is reported. */
  stop(): void {
    this.runId += 1;
    this.halt();
    this.judge = null;
    this.setPhase("idle");
  }

  dispose(): void {
    this.stop();
    for (const voice of this.held.values()) voice?.cancel();
    this.held.clear();
  }

  private halt(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.timer = null;
    this.raf = null;
    for (const item of this.scheduled) {
      item.voice?.cancel();
      if (item.osc) {
        try {
          item.osc.stop();
        } catch {
          // already stopped
        }
      }
    }
    this.scheduled = [];
    this.plan = [];
    this.planIndex = 0;
    if (this.wake) void this.wake.release().catch(() => undefined);
    this.wake = null;
  }

  private keepAwake(): void {
    const nav = navigator as WakeLockNavigator;
    const id = this.runId;
    nav.wakeLock?.request("screen").then(
      (lock) => {
        if (id === this.runId && this.phase !== "idle") this.wake = lock;
        else void lock.release().catch(() => undefined);
      },
      () => undefined,
    );
  }

  /** Run clock (seconds from the first count-in click) of a performance.now() time, sync offset applied. */
  private judgeTime(perfMs: number): number {
    if (!this.ctx) return 0;
    return ctxTimeAtPerf(this.ctx, perfMs) - this.startCtx - (this.opts?.calibMs ?? 0) / 1000;
  }

  private tick = (ahead: number = LOOKAHEAD): void => {
    const ctx = this.ctx;
    if (!ctx || this.phase === "idle") return;
    const horizon = ctx.currentTime + ahead;
    while (this.planIndex < this.plan.length) {
      const item = this.plan[this.planIndex];
      const when = this.startCtx + item.beat * this.spb;
      if (when > horizon) break;
      if (when >= ctx.currentTime - 0.02) this.schedule(item, when);
      this.planIndex += 1;
    }
    const now = ctx.currentTime;
    this.scheduled = this.scheduled.filter((item) => item.end > now);
    if (this.judge) {
      const events = this.judge.advance(this.judgeTime(performance.now()) - JUDGE_LAG);
      if (events.length) this.cb.onJudge(events);
    }
  };

  private schedule(item: PlanItem, when: number): void {
    if (item.kind === "note") {
      const voice = pluck(item.freq, item.velocity, { when, hold: item.hold });
      this.scheduled.push({ voice, end: when + item.hold + 0.3 });
      return;
    }
    const ctx = this.ctx as AudioContext;
    if (!this.clickBus) {
      this.clickBus = ctx.createGain();
      this.clickBus.gain.value = 0.9;
      this.clickBus.connect(ctx.destination);
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = item.level === "sub" ? "sine" : "triangle";
    osc.frequency.value = item.level === "accent" ? 1760 : item.level === "beat" ? 1320 : 990;
    const peak = item.level === "accent" ? 0.6 : item.level === "beat" ? 0.42 : 0.16;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(gain);
    gain.connect(this.clickBus);
    osc.start(when);
    osc.stop(when + 0.06);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    this.scheduled.push({ osc, end: when + 0.06 });
  }

  private frame = (): void => {
    const ctx = this.ctx;
    if (!ctx || this.phase === "idle") return;
    const beat = (ctxTimeAtPerf(ctx, performance.now()) - this.startCtx) / this.spb;
    const judgeBeat = beat - (this.opts?.calibMs ?? 0) / 1000 / this.spb;
    if (this.phase === "countin" && beat >= COUNT_IN_BEATS) this.setPhase("play");
    this.cb.onFrame(beat, judgeBeat);
    const tail = this.opts?.mode === "calibrate" ? 0.5 : Math.max(0.6, 0.35 / this.spb);
    if (beat >= this.endBeat + tail) {
      this.finish();
      return;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private finish(): void {
    const mode = this.opts?.mode ?? "play";
    let summary: RhythmSummary | null = null;
    let calibMs: number | null = null;
    if (this.judge) {
      const events = this.judge.finish(this.judgeTime(performance.now()));
      if (events.length) this.cb.onJudge(events);
      summary = this.judge.summary();
    }
    if (mode === "calibrate") {
      const offsets = this.calibTaps
        .map((t) => {
          const k = Math.round(t / this.spb);
          return { k, off: t - k * this.spb };
        })
        .filter(({ k, off }) => k >= COUNT_IN_BEATS && k < CALIBRATION_BEATS && Math.abs(off) < 0.35 * this.spb)
        .map(({ off }) => off);
      calibMs = offsets.length >= 4 ? Math.round(median(offsets) * 1000) : null;
    }
    this.runId += 1;
    this.halt();
    this.setPhase("idle");
    this.cb.onDone({ mode, summary, calibMs });
  }

  /**
   * A string is plucked. Returns the judge-clock beat of the press while a
   * play run is going (for drawing the press), otherwise null.
   */
  press(string: StringNo, perfMs: number): number | null {
    const ctx = getAudioContext();
    if (!ctx) return null;
    this.held.get(string)?.release();
    let fret = 0;
    let beat: number | null = null;
    if (this.judge && (this.phase === "countin" || this.phase === "play") && this.opts) {
      const t = this.judgeTime(perfMs);
      beat = t / this.spb;
      const events = this.judge.press(string, t);
      const hit = events.find((event) => event.kind === "hit");
      if (hit && hit.kind === "hit") fret = this.opts.timeline.notes[hit.id]?.fret ?? 0;
      this.cb.onJudge(events);
    } else if (this.phase === "calibrate" && this.ctx) {
      this.calibTaps.push(ctxTimeAtPerf(this.ctx, perfMs) - this.startCtx);
    }
    const octave = this.opts && this.phase !== "idle" ? this.opts.octaveUp : this.octaveUp;
    this.held.set(string, pluck(frequencyOf(string, fret) * (octave ? 2 : 1), 0.95, { sustain: true }));
    return beat;
  }

  /** A string is let go. Returns the judge-clock beat while a play run is going. */
  release(string: StringNo, perfMs: number): number | null {
    this.held.get(string)?.release();
    this.held.delete(string);
    if (this.judge && (this.phase === "countin" || this.phase === "play")) {
      const t = this.judgeTime(perfMs);
      const events = this.judge.release(string, t);
      if (events.length) this.cb.onJudge(events);
      return t / this.spb;
    }
    return null;
  }
}
