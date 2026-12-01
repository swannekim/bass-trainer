import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowRight,
  ChevronDown,
  Headphones,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Smartphone,
  Square,
  X,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Pill } from "@/components/pill";
import { RhythmStrip } from "@/components/rhythm-strip";
import { TrainerTabs } from "@/components/trainer-tabs";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useTrainerChrome } from "@/hooks/use-trainer-chrome";
import { unlockAudio } from "@/lib/bass-audio";
import { barPad, clefAndTime, computeScoreLayout, xOfBeat, type Prim, type ScoreLayout } from "@/lib/notation";
import { BEATS_PER_BAR, COUNT_IN_BEATS, buildTimeline, countLine, finestSubdivision, type StringNo } from "@/lib/rhythm";
import { LEVELS, autoLoops, exerciseById, nextExercise, type Exercise } from "@/lib/rhythm-exercises";
import type { JudgeEvent, NoteResult, RhythmSummary } from "@/lib/rhythm-judge";
import { CALIBRATION_BEATS, RhythmRunner, type RunMode, type RunResult } from "@/lib/rhythm-runner";
import {
  PASS_ACCURACY,
  useAppStore,
  type ClickSetting,
  type LoopSetting,
  type RhythmRecord,
} from "@/lib/store";
import { DIM, INK, LANE_TONE, PAPER, SERIF, type ExtraMark, type InputMark } from "@/lib/rhythm-style";
import { cn } from "@/lib/utils";

const STRINGS: readonly StringNo[] = [1, 2, 3, 4];
const STRING_NAME: Record<StringNo, string> = { 1: "G", 2: "D", 3: "A", 4: "E" };
const STRING_GAUGE: Record<StringNo, number> = { 1: 2, 2: 3, 3: 4, 4: 5 };
const STRING_METAL = "linear-gradient(#f4f4f6, #c9c9ce 55%, #8e8e94)";
const BPM_MIN = 30;
const BPM_MAX = 200;
const AUTO_TEMPO_STEP = 5;
const AUTO_TEMPO_DELAY_MS = 3000;

type UiPhase = "idle" | "countin" | "play" | "demo" | "calibrate" | "review";
type FeedbackTone = "good" | "ok" | "bad";
interface Feedback {
  key: number;
  text: string;
  tone: FeedbackTone;
}
const FEEDBACK_CLASS: Record<FeedbackTone, string> = {
  good: "text-emerald-300",
  ok: "text-amber-300",
  bad: "text-rose-300",
};

function describe(event: JudgeEvent): { text: string; tone: FeedbackTone } | null {
  switch (event.kind) {
    case "hit": {
      if (event.verdict === "perfect") return { text: "정확!", tone: "good" };
      const dir = event.deltaMs < 0 ? "빨라요" : "늦어요";
      return event.verdict === "good" ? { text: `좋아요 · 조금 ${dir}`, tone: "good" } : { text: dir, tone: "ok" };
    }
    case "early":
      return { text: "너무 빨라요", tone: "bad" };
    case "late":
      return { text: "너무 늦어요", tone: "bad" };
    case "miss":
      return { text: event.wrongString ? "다른 줄을 쳤어요" : "놓쳤어요", tone: "bad" };
    case "wrongString":
      return { text: `${event.expected}번줄이에요`, tone: "bad" };
    case "extra":
      return { text: "쉬는 자리예요", tone: "bad" };
    case "length":
      if (event.length === "short") return { text: "짧게 뗐어요", tone: "ok" };
      if (event.length === "long") return { text: "너무 오래 눌렀어요", tone: "ok" };
      return null;
  }
}

function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function restTx(L: ScoreLayout): number {
  return L.stickyW + barPad(L) + 1.2 * L.s - xOfBeat(L, COUNT_IN_BEATS);
}

function accuracyClass(acc: number): string {
  return acc >= PASS_ACCURACY ? "text-emerald-300" : acc >= 0.75 ? "text-amber-300" : "text-rose-300";
}

export function RhythmPage() {
  const { portrait } = useTrainerChrome();
  const { rhythm, setRhythm, setRhythmBpm, recordRhythm, octaveUp, setOctaveUp } = useAppStore(
    useShallow((s) => ({
      rhythm: s.rhythm,
      setRhythm: s.setRhythm,
      setRhythmBpm: s.setRhythmBpm,
      recordRhythm: s.recordRhythm,
      octaveUp: s.octaveUp,
      setOctaveUp: s.setOctaveUp,
    })),
  );
  const exercise = exerciseById(rhythm.exerciseId);
  const level = LEVELS.find((l) => l.level === exercise.level) ?? LEVELS[0];
  const bpm = rhythm.bpmById[exercise.id] ?? exercise.bpm;
  const loops = rhythm.loops === "auto" ? autoLoops(exercise) : rhythm.loops;
  const finest = useMemo(() => finestSubdivision(exercise.bars), [exercise]);
  const clicksPerBeat = rhythm.click === "auto" ? finest : rhythm.click;
  const timeline = useMemo(() => buildTimeline(exercise.bars, loops), [exercise, loops]);

  // ── Stage size and score layout ────────────────────────────────────────
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const L = useMemo(() => (size.w > 0 && size.h > 0 ? computeScoreLayout(size.w, size.h, finest) : null), [size, finest]);

  // ── Run state ──────────────────────────────────────────────────────────
  const [phase, setPhase] = useState<UiPhase>("idle");
  const [range, setRange] = useState<[number, number]>([0, 1]);
  const [version, setVersion] = useState(0);
  const [inputs, setInputs] = useState<InputMark[]>([]);
  const [extras, setExtras] = useState<ExtraMark[]>([]);
  const [live, setLive] = useState<ReadonlyMap<StringNo, number>>(new Map());
  const [active, setActive] = useState<ReadonlySet<number>>(new Set());
  const [pressed, setPressed] = useState<ReadonlySet<StringNo>>(new Set());
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [stats, setStats] = useState<{ acc: number | null; combo: number }>({ acc: null, combo: 0 });
  const [summary, setSummary] = useState<RhythmSummary | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [autoNext, setAutoNext] = useState<number | null>(null);
  const [viewTx, setViewTx] = useState<number | null>(null);
  const [calib, setCalib] = useState<{ taps: number; result?: number | null } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const running = phase === "countin" || phase === "play" || phase === "demo" || phase === "calibrate";

  const innerRef = useRef<HTMLDivElement>(null);
  const countInRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<[number, number]>([0, 1]);
  const liveStart = useRef(new Map<StringNo, number>());
  const liveEls = useRef(new Map<StringNo, SVGRectElement>());
  const activeRef = useRef<ReadonlySet<number>>(new Set());
  const modeRef = useRef<RunMode | null>(null);
  const runBpmRef = useRef(bpm);
  const keys = useRef({ feedback: 0, input: 0 });
  const fingers = useRef(new Map<StringNo, Set<string>>());
  const pointerString = useRef(new Map<number, StringNo>());
  const dragRef = useRef<{ id: number; x: number; tx: number } | null>(null);

  // Everything the runner's callbacks need, kept current without re-creating them.
  const latest = useRef({ L, timeline, exerciseId: exercise.id, autoTempo: rhythm.autoTempo });
  useLayoutEffect(() => {
    latest.current = { L, timeline, exerciseId: exercise.id, autoTempo: rhythm.autoTempo };
  });

  /** Place the strip so that strip-x 0 sits at screen-x `tx`, and render the bars in view. */
  const applyView = useCallback((tx: number) => {
    const { L: layout, timeline: tl } = latest.current;
    const el = innerRef.current;
    if (!layout || !el) return;
    el.style.transform = `translate3d(${tx}px, 0, 0)`;
    const lo = -tx / layout.ppb - 1;
    const hi = (layout.width - tx) / layout.ppb + 1;
    const n = tl.bars.length;
    const first = Math.max(0, Math.min(n - 1, Math.floor(lo / BEATS_PER_BAR)));
    const last = Math.max(first, Math.min(n - 1, Math.floor(hi / BEATS_PER_BAR)));
    if (rangeRef.current[0] !== first || rangeRef.current[1] !== last) {
      rangeRef.current = [first, last];
      setRange([first, last]);
    }
  }, []);

  const showFeedback = useCallback((text: string, tone: FeedbackTone) => {
    keys.current.feedback += 1;
    setFeedback({ key: keys.current.feedback, text, tone });
  }, []);

  // ── Runner ─────────────────────────────────────────────────────────────
  const handlersRef = useRef<{ onJudge: (events: JudgeEvent[]) => void; onDone: (result: RunResult) => void }>({
    onJudge: () => {},
    onDone: () => {},
  });
  const [runner] = useState(
    () =>
      new RhythmRunner({
        onPhase: (p) => {
          if (p !== "idle") setPhase(p);
        },
        onFrame: (beat, judgeBeat) => {
          const { L: layout, timeline: tl } = latest.current;
          if (!layout) return;
          const mode = modeRef.current;
          if (mode !== "calibrate") applyView(layout.hitX - xOfBeat(layout, beat));
          const el = countInRef.current;
          if (el) {
            const limit = mode === "calibrate" ? CALIBRATION_BEATS : COUNT_IN_BEATS;
            const text = beat >= -0.05 && beat < limit ? String((Math.floor(Math.max(0, beat)) % 4) + 1) : "";
            if (el.textContent !== text) el.textContent = text;
          }
          for (const [string, start] of liveStart.current) {
            const rect = liveEls.current.get(string);
            if (rect) rect.setAttribute("width", String(Math.max(3, xOfBeat(layout, judgeBeat) - xOfBeat(layout, start))));
          }
          if (mode === "demo") {
            const ids = new Set<number>();
            for (const note of tl.notes) {
              if (note.onsetBeat <= beat && beat < note.onsetBeat + note.durBeat * 0.92) ids.add(note.id);
            }
            if (!sameSet(ids, activeRef.current)) {
              activeRef.current = ids;
              setActive(ids);
            }
          }
        },
        onJudge: (events) => handlersRef.current.onJudge(events),
        onDone: (result) => handlersRef.current.onDone(result),
      }),
  );

  const resultOf = useCallback((id: number): NoteResult | undefined => runner.judge?.resultFor(id), [runner]);
  const liveRef = useCallback((string: StringNo, el: SVGRectElement | null) => {
    if (el) liveEls.current.set(string, el);
    else liveEls.current.delete(string);
  }, []);

  useLayoutEffect(() => {
    handlersRef.current = {
      onJudge: (events) => {
        let next: { text: string; tone: FeedbackTone } | null = null;
        for (const event of events) next = describe(event) ?? next;
        if (next) showFeedback(next.text, next.tone);
        const judge = runner.judge;
        if (judge) {
          const spb = runner.secondsPerBeat;
          setExtras(judge.extras.map((e, i) => ({ key: i, string: e.string, beat: e.t / spb })));
          setStats({ acc: judge.runningAccuracy(), combo: judge.combo });
        }
        setVersion((v) => v + 1);
      },
      onDone: (result) => {
        liveStart.current.clear();
        setLive(new Map());
        activeRef.current = new Set();
        setActive(new Set());
        const mode = result.mode;
        modeRef.current = null;
        if (mode === "play" && result.summary) {
          const { exerciseId, autoTempo, L: layout } = latest.current;
          const acc = result.summary.accuracy;
          setSummary(result.summary);
          setCardOpen(true);
          setPhase("review");
          recordRhythm(exerciseId, acc, runBpmRef.current);
          if (layout) setViewTx(layout.hitX - xOfBeat(layout, latest.current.timeline.totalBeats));
          if (autoTempo && acc >= PASS_ACCURACY && runBpmRef.current + AUTO_TEMPO_STEP <= BPM_MAX) {
            setAutoNext(runBpmRef.current + AUTO_TEMPO_STEP);
          }
        } else if (mode === "calibrate") {
          setPhase("idle");
          setCalib((c) => ({ taps: c?.taps ?? 0, result: result.calibMs }));
          if (result.calibMs !== null) setRhythm({ calibMs: result.calibMs });
        } else {
          setPhase("idle");
          setViewTx(null);
        }
      },
    };
  });

  useEffect(() => () => runner.dispose(), [runner]);
  useEffect(() => {
    runner.octaveUp = octaveUp;
  }, [runner, octaveUp]);

  // Idle and review: the strip sits still (and can be dragged).
  useLayoutEffect(() => {
    if (!L || running) return;
    applyView(viewTx ?? restTx(L));
  }, [L, running, viewTx, timeline, applyView]);

  const resetRun = useCallback(() => {
    setAutoNext(null);
    setSummary(null);
    setCardOpen(false);
    setInputs([]);
    setExtras([]);
    liveStart.current.clear();
    setLive(new Map());
    activeRef.current = new Set();
    setActive(new Set());
    setStats({ acc: null, combo: 0 });
    setFeedback(null);
    setVersion((v) => v + 1);
  }, []);

  const stopRun = useCallback(
    (message?: string) => {
      runner.stop();
      modeRef.current = null;
      resetRun();
      setCalib(null);
      setPhase("idle");
      setViewTx(null);
      if (message) showFeedback(message, "ok");
    },
    [runner, resetRun, showFeedback],
  );

  const startRun = useCallback(
    async (mode: RunMode, withBpm?: number) => {
      unlockAudio();
      resetRun();
      setCalib(mode === "calibrate" ? { taps: 0 } : null);
      const useBpm = Math.max(BPM_MIN, Math.min(BPM_MAX, withBpm ?? bpm));
      if (withBpm !== undefined) setRhythmBpm(exercise.id, useBpm);
      runBpmRef.current = useBpm;
      modeRef.current = mode;
      const ok = await runner.start({
        mode,
        timeline,
        bpm: useBpm,
        clicksPerBeat,
        guideSound: rhythm.guideSound,
        calibMs: rhythm.calibMs,
        octaveUp,
      });
      if (!ok) {
        modeRef.current = null;
        setPhase("idle");
        showFeedback("소리를 켤 수 없어요", "bad");
      }
    },
    [bpm, clicksPerBeat, exercise.id, octaveUp, resetRun, rhythm.calibMs, rhythm.guideSound, runner, setRhythmBpm, showFeedback, timeline],
  );
  const startRef = useRef(startRun);
  useLayoutEffect(() => {
    startRef.current = startRun;
  });

  // A new exercise (or repeat count) starts from a clean, idle score.
  useEffect(() => {
    runner.stop();
    modeRef.current = null;
    resetRun();
    setPhase("idle");
    setViewTx(null);
  }, [exercise.id, loops, runner, resetRun]);

  // 자동 빠르기: restart a little faster after a passing run.
  useEffect(() => {
    if (autoNext === null) return;
    const t = window.setTimeout(() => void startRef.current("play", autoNext), AUTO_TEMPO_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [autoNext]);

  // Leaving the screen stops the run (timing cannot be kept in the background).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && runner.currentPhase !== "idle") stopRun("화면을 벗어나서 멈췄어요");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [runner, stopRun]);

  // ── Plucking (touch lanes and keys 1–4) ─────────────────────────────────
  const down = useCallback(
    (string: StringNo, finger: string, perf: number) => {
      const held = fingers.current.get(string) ?? new Set<string>();
      held.add(finger);
      fingers.current.set(string, held);
      const beat = runner.press(string, perf);
      if (modeRef.current === "calibrate") setCalib((c) => (c ? { ...c, taps: c.taps + 1 } : c));
      if (beat !== null) {
        const previous = liveStart.current.get(string);
        if (previous !== undefined) {
          keys.current.input += 1;
          const key = keys.current.input;
          setInputs((xs) => [...xs, { key, string, start: previous, end: beat }]);
        }
        liveStart.current.set(string, beat);
        setLive(new Map(liveStart.current));
      }
      setPressed(new Set(fingers.current.keys()));
    },
    [runner],
  );

  const up = useCallback(
    (string: StringNo, finger: string, perf: number) => {
      const held = fingers.current.get(string);
      if (!held || !held.delete(finger)) return;
      if (held.size > 0) return;
      fingers.current.delete(string);
      const beat = runner.release(string, perf);
      const start = liveStart.current.get(string);
      if (start !== undefined) {
        liveStart.current.delete(string);
        if (beat !== null) {
          keys.current.input += 1;
          const key = keys.current.input;
          setInputs((xs) => [...xs, { key, string, start, end: beat }]);
        }
        setLive(new Map(liveStart.current));
      }
      setPressed(new Set(fingers.current.keys()));
    },
    [runner],
  );

  useEffect(() => {
    const stringOf = (e: KeyboardEvent): StringNo | null =>
      e.key === "1" || e.key === "2" || e.key === "3" || e.key === "4" ? (Number(e.key) as StringNo) : null;
    const onDown = (e: KeyboardEvent) => {
      const string = stringOf(e);
      if (!string || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      unlockAudio();
      down(string, "key", e.timeStamp);
    };
    const onUp = (e: KeyboardEvent) => {
      const string = stringOf(e);
      if (string) up(string, "key", e.timeStamp);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [down, up]);

  const onLanesDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const row = Math.min(3, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * 4)));
    const string = (row + 1) as StringNo;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // capture is best effort
    }
    pointerString.current.set(e.pointerId, string);
    down(string, `p${e.pointerId}`, e.timeStamp);
  };
  const onLanesUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const string = pointerString.current.get(e.pointerId);
    if (string === undefined) return;
    pointerString.current.delete(e.pointerId);
    up(string, `p${e.pointerId}`, e.timeStamp);
  };

  // Drag the paper to look along the score while stopped.
  const canDrag = !running && L !== null;
  const dragBounds = (layout: ScoreLayout) => {
    const max = restTx(layout);
    const min = Math.min(max, layout.width - 3 * layout.s - xOfBeat(layout, timeline.totalBeats));
    return { min, max };
  };
  const onPaperDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!L) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // capture is best effort
    }
    dragRef.current = { id: e.pointerId, x: e.clientX, tx: viewTx ?? restTx(L) };
  };
  const onPaperMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== e.pointerId || !L) return;
    const { min, max } = dragBounds(L);
    setViewTx(Math.max(min, Math.min(max, drag.tx + e.clientX - drag.x)));
  };
  const onPaperUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.id === e.pointerId) dragRef.current = null;
  };

  const openList = () => {
    if (running) stopRun();
    setListOpen(true);
  };
  const openSettings = () => {
    if (running) stopRun();
    setSettingsOpen(true);
  };
  const chooseExercise = (id: string) => {
    setRhythm({ exerciseId: id });
    setListOpen(false);
  };

  const record = rhythm.records[exercise.id];
  const toolbarNote =
    phase === "countin"
      ? "준비 — 4박 뒤에 시작해요"
      : phase === "play"
        ? stats.acc === null
          ? "치는 중"
          : `정확도 ${Math.round(stats.acc * 100)}% · 콤보 ${stats.combo}`
        : phase === "demo"
          ? "듣기 — 소리와 막대를 눈으로 따라가세요"
          : phase === "calibrate"
            ? "싱크 보정 중"
            : level.tip;

  return (
    <div
      className="bft-root fixed inset-0 flex flex-col overflow-hidden bg-background text-foreground select-none"
      onPointerDownCapture={unlockAudio}
      onPointerUpCapture={unlockAudio}
      onTouchEndCapture={unlockAudio}
    >
      <h1 className="sr-only">리듬</h1>
      <p className="sr-only">
        {exercise.title}. {exercise.bars.map((bar, i) => `${bar.number ?? i + 1}마디 ${countLine(bar)}`).join(". ")}. 키보드 1–4로 1번줄 G부터 4번줄 E까지 칠 수 있어요.
      </p>

      <header className="relative flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <TrainerTabs />
        <button
          type="button"
          onClick={openList}
          aria-haspopup="dialog"
          className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-full bg-secondary px-3 text-left text-xs font-semibold text-secondary-foreground transition-colors outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="shrink-0 rounded-full bg-primary/25 px-1.5 py-0.5 text-[10px] font-bold text-foreground tabular-nums">
            {exercise.id}
          </span>
          <span className="truncate">{exercise.title}</span>
          <ChevronDown className="ml-auto size-3.5 shrink-0 opacity-70" aria-hidden="true" />
        </button>
        <Pill onClick={openSettings} label="리듬 설정" className="w-9 px-0">
          <Settings2 className="size-4" aria-hidden="true" />
        </Pill>
      </header>

      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-3">
        {running ? (
          <Pill onClick={() => stopRun()} className="gap-1.5">
            <Square className="size-3.5" aria-hidden="true" />
            정지
          </Pill>
        ) : (
          <Pill onClick={() => void startRun("play")} className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90">
            <Play className="size-3.5" aria-hidden="true" />
            시작
          </Pill>
        )}
        <Pill onClick={() => void startRun("demo")} className="gap-1.5" disabled={running}>
          <Headphones className="size-3.5" aria-hidden="true" />
          듣기
        </Pill>
        <BpmControl value={bpm} disabled={running} onChange={(v) => setRhythmBpm(exercise.id, v)} />
        {exercise.target !== undefined && exercise.target !== bpm && (
          <Pill onClick={() => setRhythmBpm(exercise.id, exercise.target ?? bpm)} disabled={running}>
            원곡 ♩={exercise.target}
          </Pill>
        )}
        <p className="ml-auto min-w-0 truncate text-right text-xs font-medium text-muted-foreground">{toolbarNote}</p>
      </div>

      <div ref={stageRef} id="bft-content" tabIndex={-1} className="relative min-h-0 flex-1 overflow-hidden outline-none">
        {L && (
          <>
            {/* Paper band with the staff lines. */}
            <div className="absolute inset-x-0 top-0" style={{ height: L.paperH, background: PAPER }} aria-hidden="true">
              <svg className="absolute inset-0" width={L.width} height={L.paperH} aria-hidden="true" focusable="false">
                {[0, 1, 2, 3, 4].map((k) => (
                  <line
                    key={k}
                    x1={0}
                    x2={L.width}
                    y1={L.staffTop + k * L.s}
                    y2={L.staffTop + k * L.s}
                    stroke={INK}
                    strokeWidth={Math.max(1, 0.12 * L.s)}
                  />
                ))}
              </svg>
            </div>

            {/* String lanes: G on top … E at the bottom, like the fretboard. */}
            <div className="absolute inset-x-0 bottom-0" style={{ top: L.lanesTop }} aria-hidden="true">
              {STRINGS.map((string) => (
                <div key={string} className="bft-lane relative" data-pressed={pressed.has(string) ? "true" : undefined} style={{ height: L.laneH }}>
                  <span
                    className="absolute inset-x-0 top-1/2 block rounded-full"
                    style={{ height: STRING_GAUGE[string], marginTop: -STRING_GAUGE[string] / 2, background: STRING_METAL }}
                  />
                </div>
              ))}
            </div>

            {/* The scrolling score. */}
            <div ref={innerRef} className="absolute top-0 left-0 h-full w-px will-change-transform">
              <RhythmStrip
                L={L}
                bars={exercise.bars}
                timeline={timeline}
                first={range[0]}
                last={range[1]}
                resultOf={resultOf}
                version={version}
                inputs={inputs}
                extras={extras}
                live={live}
                liveRef={liveRef}
                showGuide={rhythm.showGuide}
                showCounts={rhythm.showCounts}
                active={active}
              />
            </div>

            {(phase === "countin" || phase === "play" || phase === "demo") && (
              <div
                className="pointer-events-none absolute top-0"
                style={{
                  left: L.stickyW,
                  width: Math.max(0, L.hitX - L.stickyW),
                  height: L.paperH,
                  background: "linear-gradient(90deg, rgba(244,236,219,0.75), rgba(244,236,219,0))",
                }}
                aria-hidden="true"
              />
            )}

            {/* Fixed clef and string names. */}
            <StickyColumn L={L} />

            {(running || phase === "review") && phase !== "calibrate" && (
              <div className="bft-hitline pointer-events-none absolute top-0 bottom-0" style={{ left: L.hitX - 1 }} aria-hidden="true" />
            )}

            <div
              ref={countInRef}
              className="pointer-events-none absolute leading-none font-extrabold text-violet-700/80 tabular-nums"
              style={{ left: L.hitX + 0.55 * L.ppb, top: L.staffTop - 0.6 * L.s, fontSize: 4.4 * L.s }}
              aria-hidden="true"
            />

            {feedback && (
              <div
                key={feedback.key}
                className={cn("bft-pop pointer-events-none absolute rounded-full bg-black/70 px-2.5 py-1 text-xs font-extrabold whitespace-nowrap", FEEDBACK_CLASS[feedback.tone])}
                style={{ left: L.hitX + 6, top: L.lanesTop + 4 }}
                aria-hidden="true"
              >
                {feedback.text}
              </div>
            )}

            {canDrag && (
              <div
                className="absolute top-0 cursor-grab touch-none active:cursor-grabbing"
                style={{ left: L.stickyW, right: 0, height: L.paperH }}
                onPointerDown={onPaperDown}
                onPointerMove={onPaperMove}
                onPointerUp={onPaperUp}
                onPointerCancel={onPaperUp}
                aria-hidden="true"
              />
            )}

            <div
              className="bft-lanes absolute inset-x-0 bottom-0"
              style={{ top: L.lanesTop }}
              onPointerDown={onLanesDown}
              onPointerUp={onLanesUp}
              onPointerCancel={onLanesUp}
              onContextMenu={(e) => e.preventDefault()}
              aria-hidden="true"
            />

            {phase === "idle" && !calib && (
              <p className="pointer-events-none absolute right-3 bottom-1.5 text-[11px] font-medium text-white/60">
                줄을 누르면 그 줄 소리가 나요 · 키보드 1–4
              </p>
            )}

            {phase === "review" && summary && cardOpen && (
              <ResultsCard
                summary={summary}
                exercise={exercise}
                bpm={runBpmRef.current}
                record={record}
                autoNext={autoNext}
                onClose={() => {
                  setCardOpen(false);
                  setAutoNext(null);
                }}
                onRetry={() => void startRun("play", runBpmRef.current)}
                onSlower={() => void startRun("play", runBpmRef.current - 5)}
                onFaster={() => void startRun("play", runBpmRef.current + 5)}
                onNext={() => chooseExercise(nextExercise(exercise.id).id)}
                onAutoNow={() => autoNext !== null && void startRun("play", autoNext)}
                onAutoCancel={() => setAutoNext(null)}
              />
            )}

            {calib && (
              <CalibrationCard
                running={phase === "calibrate"}
                taps={calib.taps}
                result={calib.result}
                onCancel={() => {
                  stopRun();
                  setCalib(null);
                }}
                onRetry={() => void startRun("calibrate")}
                onDone={() => setCalib(null)}
              />
            )}
          </>
        )}

        {portrait && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/60 backdrop-blur-[2px]"
          >
            <div className="flex items-center gap-3 rounded-full bg-card px-5 py-3 text-sm font-semibold shadow-lg ring-1 ring-border">
              <Smartphone className="size-5 rotate-90 text-primary" aria-hidden="true" />
              휴대폰을 가로로 돌려주세요
            </div>
          </div>
        )}
      </div>

      <ExerciseSheet
        open={listOpen}
        onOpenChange={setListOpen}
        currentId={exercise.id}
        records={rhythm.records}
        onChoose={chooseExercise}
      />

      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
        <SheetContent side="right" className="w-[min(92vw,24rem)] gap-0 p-0 sm:max-w-none">
          <SheetHeader className="border-b border-border p-4">
            <SheetTitle>리듬 설정</SheetTitle>
            <SheetDescription>바꾼 설정은 다음 시작부터 적용돼요.</SheetDescription>
          </SheetHeader>
          <div className="space-y-4 p-4 text-sm">
            <Segmented<LoopSetting>
              label="반복"
              value={rhythm.loops}
              options={[
                ["auto", `자동 (${autoLoops(exercise)})`],
                [1, "1"],
                [2, "2"],
                [4, "4"],
                [8, "8"],
              ]}
              onChange={(v) => setRhythm({ loops: v })}
            />
            <Segmented<ClickSetting>
              label="메트로놈 클릭"
              value={rhythm.click}
              options={[
                ["auto", "자동"],
                [1, "4분"],
                [2, "8분"],
                [4, "16분"],
                [0, "끔"],
              ]}
              onChange={(v) => setRhythm({ click: v })}
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span id="bpm-label">빠르기</span>
                <span className="tabular-nums">♩ = {bpm}</span>
              </div>
              <Slider
                aria-labelledby="bpm-label"
                value={[bpm]}
                min={BPM_MIN}
                max={BPM_MAX}
                step={1}
                onValueChange={(values) => setRhythmBpm(exercise.id, values[0] ?? bpm)}
              />
            </div>
            <ToggleRow id="opt-counts" label="카운트 보기 (1 e & a)" checked={rhythm.showCounts} onChange={(v) => setRhythm({ showCounts: v })} />
            <ToggleRow
              id="opt-guide"
              label="치는 위치 막대 보기"
              hint="끄면 악보만 보고 쳐요. 친 뒤에는 결과가 막대로 보여요."
              checked={rhythm.showGuide}
              onChange={(v) => setRhythm({ showGuide: v })}
            />
            <ToggleRow
              id="opt-guide-sound"
              label="정답 소리 같이 듣기"
              hint="칠 때 정답 음을 작게 함께 들려줘요."
              checked={rhythm.guideSound}
              onChange={(v) => setRhythm({ guideSound: v })}
            />
            <ToggleRow
              id="opt-auto"
              label="자동으로 빠르게"
              hint={`90% 이상이면 ♩+${AUTO_TEMPO_STEP}로 3초 뒤 다시 시작해요.`}
              checked={rhythm.autoTempo}
              onChange={(v) => setRhythm({ autoTempo: v })}
            />
            <ToggleRow id="opt-octave" label="옥타브 ↑" hint="휴대폰 스피커에서 저음이 잘 들려요." checked={octaveUp} onChange={setOctaveUp} />
            <div className="space-y-2 rounded-2xl bg-secondary/60 p-3">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>싱크 보정</span>
                <span className="tabular-nums">
                  지금 {rhythm.calibMs > 0 ? "+" : ""}
                  {rhythm.calibMs}ms
                </span>
              </div>
              <p className="text-xs text-muted-foreground">정확히 쳤는데도 늘 '늦어요'나 '빨라요'가 나오면 한 번 맞춰 주세요.</p>
              <div className="flex gap-1.5">
                <Pill
                  onClick={() => {
                    setSettingsOpen(false);
                    void startRun("calibrate");
                  }}
                >
                  보정하기
                </Pill>
                {rhythm.calibMs !== 0 && <Pill onClick={() => setRhythm({ calibMs: 0 })}>0으로</Pill>}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">소리가 안 나면 아이폰 무음 스위치와 볼륨을 확인하세요.</p>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

// ── Pieces ─────────────────────────────────────────────────────────────────

function renderStatic(p: Prim, key: string) {
  const color = p.c === "dim" ? DIM : INK;
  if (p.t === "path") return <path key={key} d={p.d} fill={color} />;
  if (p.t === "circle") return <circle key={key} cx={p.cx} cy={p.cy} r={p.r} fill={color} />;
  if (p.t === "text") {
    return (
      <text key={key} x={p.x} y={p.y} fontSize={p.size} fontWeight={p.weight} textAnchor={p.anchor} fill={color} fontFamily={p.serif ? SERIF : undefined}>
        {p.s}
      </text>
    );
  }
  return null;
}

function StickyColumn({ L }: { L: ScoreLayout }) {
  const prims = useMemo(() => clefAndTime(L, 5), [L]);
  return (
    <div className="pointer-events-none absolute top-0 bottom-0 left-0 z-[1]" style={{ width: L.stickyW }} aria-hidden="true">
      <svg className="block" width={L.stickyW} height={L.paperH} style={{ background: PAPER, boxShadow: `6px 0 8px -6px rgba(0,0,0,0.35)` }} focusable="false">
        {[0, 1, 2, 3, 4].map((k) => (
          <line key={k} x1={0} x2={L.stickyW} y1={L.staffTop + k * L.s} y2={L.staffTop + k * L.s} stroke={INK} strokeWidth={Math.max(1, 0.12 * L.s)} />
        ))}
        {prims.map((p, i) => renderStatic(p, `c${i}`))}
      </svg>
      <div className="absolute inset-x-0 bottom-0 bg-[#120d0a]" style={{ top: L.lanesTop }}>
        {STRINGS.map((string) => (
          <div key={string} className="flex items-center justify-center gap-1" style={{ height: L.laneH }}>
            <span className="text-[10px] font-semibold text-white/70">{string}</span>
            <span className="text-base leading-none font-extrabold" style={{ color: LANE_TONE[string] }}>
              {STRING_NAME[string]}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BpmControl({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (v: number) => void }) {
  const button =
    "inline-flex size-8 items-center justify-center rounded-full transition-colors outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40";
  return (
    <div role="group" aria-label="빠르기" className="flex shrink-0 items-center rounded-full bg-secondary p-0.5 text-secondary-foreground">
      <button type="button" className={button} aria-label="5 느리게" disabled={disabled || value <= BPM_MIN} onClick={() => onChange(value - 5)}>
        <Minus className="size-3.5" aria-hidden="true" />
      </button>
      <span className="min-w-[3.9rem] text-center text-xs font-bold tabular-nums">♩ = {value}</span>
      <button type="button" className={button} aria-label="5 빠르게" disabled={disabled || value >= BPM_MAX} onClick={() => onChange(value + 5)}>
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1">
        {options.map(([v, text]) => (
          <Pill key={String(v)} pressed={v === value} onClick={() => onChange(v)} className="h-8">
            {text}
          </Pill>
        ))}
      </div>
    </div>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-xs font-semibold">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
    </div>
  );
}

function ExerciseSheet({
  open,
  onOpenChange,
  currentId,
  records,
  onChoose,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentId: string;
  records: Record<string, RhythmRecord>;
  onChoose: (id: string) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" className="w-[min(92vw,26rem)] gap-0 p-0 sm:max-w-none">
        <SheetHeader className="border-b border-border p-4">
          <SheetTitle>연습 고르기</SheetTitle>
          <SheetDescription>한 단계씩 위에서부터. 듣기 → 느리게 → 원곡 빠르기.</SheetDescription>
        </SheetHeader>
        <div className="p-2">
          {LEVELS.map((level) => (
            <section key={level.level} aria-labelledby={`lv-${level.level}`} className="mb-2">
              <h3 id={`lv-${level.level}`} className="px-2 pt-2 text-xs font-bold text-violet-300">
                Lv {level.level} · {level.title}
              </h3>
              <p className="px-2 pb-1 text-xs text-muted-foreground">{level.tip}</p>
              <ul>
                {level.exercises.map((ex) => {
                  const rec = records[ex.id];
                  const current = ex.id === currentId;
                  return (
                    <li key={ex.id}>
                      <button
                        type="button"
                        aria-current={current ? "true" : undefined}
                        onClick={() => onChoose(ex.id)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                          current ? "bg-primary/20 ring-1 ring-primary/60" : "hover:bg-accent",
                        )}
                      >
                        <span className="w-9 shrink-0 text-xs font-bold text-muted-foreground tabular-nums">{ex.id}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{ex.title}</span>
                          {ex.source && <span className="block truncate text-xs text-muted-foreground">{ex.source}</span>}
                        </span>
                        {rec ? (
                          <span className={cn("shrink-0 text-xs font-bold tabular-nums", rec.passBpm ? "text-emerald-300" : "text-amber-300")}>
                            {rec.passBpm ? `✓ ♩${rec.passBpm}` : `${Math.round(rec.acc * 100)}%`}
                          </span>
                        ) : (
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            ♩{ex.bpm}
                            {ex.target ? `→${ex.target}` : ""}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function timingLine(s: RhythmSummary): string {
  if (s.meanDeltaMs === null) return "맞힌 음이 없어요. 듣기로 먼저 들어 보세요.";
  const m = Math.round(s.meanDeltaMs);
  if (Math.abs(m) <= 15) return `박에 잘 맞아요 (평균 ${m > 0 ? "+" : ""}${m}ms).`;
  return m > 0 ? `평균 ${m}ms 늦게 쳐요 — 클릭을 조금 더 먼저 느껴 보세요.` : `평균 ${-m}ms 빨리 쳐요 — 서두르지 말고 클릭을 기다려요.`;
}

function gradeText(acc: number): string {
  if (acc >= 0.95) return "완벽해요!";
  if (acc >= PASS_ACCURACY) return "통과!";
  if (acc >= 0.75) return "거의 다 왔어요";
  return "느리게 다시 해 봐요";
}

function ResultsCard({
  summary,
  exercise,
  bpm,
  record,
  autoNext,
  onClose,
  onRetry,
  onSlower,
  onFaster,
  onNext,
  onAutoNow,
  onAutoCancel,
}: {
  summary: RhythmSummary;
  exercise: Exercise;
  bpm: number;
  record: RhythmRecord | undefined;
  autoNext: number | null;
  onClose: () => void;
  onRetry: () => void;
  onSlower: () => void;
  onFaster: () => void;
  onNext: () => void;
  onAutoNow: () => void;
  onAutoCancel: () => void;
}) {
  const s = summary;
  const acc = Math.round(s.accuracy * 100);
  const weak = s.weakBars.map((b) => exercise.bars[b]?.number ?? b + 1);
  return (
    <section
      aria-labelledby="rhythm-result-title"
      className="absolute inset-x-0 top-1/2 z-20 mx-auto max-h-[calc(100%-12px)] w-[min(94vw,36rem)] -translate-y-1/2 overflow-y-auto rounded-3xl bg-card/95 p-3.5 shadow-2xl ring-1 ring-border backdrop-blur"
    >
      <p className="sr-only" role="status">
        결과 {acc}%. {gradeText(s.accuracy)}
      </p>
      <div className="flex items-start justify-between gap-2">
        <h2 id="rhythm-result-title" className="min-w-0 truncate font-heading text-sm font-bold">
          결과 · {exercise.id} {exercise.title} · ♩={bpm}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="결과 닫기"
          className="-mt-1 -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-1 flex items-center gap-4">
        <p className={cn("text-4xl leading-none font-extrabold tabular-nums", accuracyClass(s.accuracy))}>{acc}%</p>
        <div className="min-w-0">
          <p className={cn("text-sm font-bold", accuracyClass(s.accuracy))}>{gradeText(s.accuracy)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            정확 {s.perfect} · 좋아요 {s.good} · 아쉬움 {s.ok} · 놓침 {s.miss}
            {s.maxCombo > 1 ? ` · 최대 콤보 ${s.maxCombo}` : ""}
          </p>
        </div>
      </div>
      <ul className="mt-2 space-y-0.5 text-xs">
        <li>{timingLine(s)}</li>
        {s.extras + s.wrongTaps > 0 && (
          <li>
            {s.extras > 0 ? `쉬는 자리나 엉뚱한 때에 ${s.extras}번` : ""}
            {s.extras > 0 && s.wrongTaps > 0 ? " · " : ""}
            {s.wrongTaps > 0 ? `다른 줄을 ${s.wrongTaps}번` : ""} 쳤어요.
          </li>
        )}
        {s.short + s.long > 0 && (
          <li>
            길이: {s.short > 0 ? `짧게 뗌 ${s.short}` : ""}
            {s.short > 0 && s.long > 0 ? " · " : ""}
            {s.long > 0 ? `오래 누름 ${s.long}` : ""} — 막대 끝까지 누르고, 쉼표에서는 떼요.
          </li>
        )}
        {weak.length > 0 && exercise.bars.length > 1 && <li>다시 볼 마디: {weak.join(", ")} (악보를 끌어서 볼 수 있어요)</li>}
        {record && (
          <li className="text-muted-foreground">
            최고 {Math.round(record.acc * 100)}% (♩={record.accBpm}){record.passBpm ? ` · 통과한 가장 빠른 빠르기 ♩=${record.passBpm}` : ""}
          </li>
        )}
      </ul>
      {autoNext !== null && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-primary/20 px-3 py-2 text-xs font-semibold">
          <span>곧 ♩={autoNext}로 다시 시작해요</span>
          <span className="flex gap-1">
            <Pill onClick={onAutoNow} className="h-7">
              지금
            </Pill>
            <Pill onClick={onAutoCancel} className="h-7">
              취소
            </Pill>
          </span>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Pill onClick={onRetry} className="gap-1 bg-primary text-primary-foreground hover:bg-primary/90">
          <RotateCcw className="size-3.5" aria-hidden="true" />
          다시
        </Pill>
        <Pill onClick={onSlower} disabled={bpm - 5 < BPM_MIN}>
          ♩ −5로 다시
        </Pill>
        <Pill onClick={onFaster} disabled={bpm + 5 > BPM_MAX}>
          ♩ +5로 다시
        </Pill>
        <Pill onClick={onNext} className="gap-1">
          다음 연습
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Pill>
      </div>
    </section>
  );
}

function CalibrationCard({
  running,
  taps,
  result,
  onCancel,
  onRetry,
  onDone,
}: {
  running: boolean;
  taps: number;
  result: number | null | undefined;
  onCancel: () => void;
  onRetry: () => void;
  onDone: () => void;
}) {
  return (
    <section
      aria-labelledby="calib-title"
      className="absolute top-2 right-3 z-20 w-[min(80vw,20rem)] rounded-2xl bg-card/95 p-3 text-sm shadow-2xl ring-1 ring-border backdrop-blur"
    >
      <h2 id="calib-title" className="font-heading text-sm font-bold">
        싱크 보정
      </h2>
      {running ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            클릭 {CALIBRATION_BEATS}번이 나와요. 처음 4번은 듣고, 5번째부터 클릭에 맞춰 아래 줄을 아무거나 눌러 주세요.
          </p>
          <p className="mt-1 text-xs font-semibold tabular-nums" role="status">
            누른 횟수 {taps}
          </p>
          <div className="mt-2 flex justify-end">
            <Pill onClick={onCancel}>취소</Pill>
          </div>
        </>
      ) : result === undefined ? null : result === null ? (
        <>
          <p className="mt-1 text-xs" role="status">
            클릭에 맞춘 탭이 부족했어요. 다시 해 볼까요?
          </p>
          <div className="mt-2 flex justify-end gap-1.5">
            <Pill onClick={onDone}>닫기</Pill>
            <Pill onClick={onRetry}>다시</Pill>
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs" role="status">
            {result > 0 ? `탭이 평균 ${result}ms 늦게 들어와요.` : result < 0 ? `탭이 평균 ${-result}ms 빨리 들어와요.` : "탭이 클릭과 딱 맞아요."} 이 값으로 맞춰
            판정해요.
          </p>
          <div className="mt-2 flex justify-end gap-1.5">
            <Pill onClick={onRetry}>다시</Pill>
            <Pill onClick={onDone} className="bg-primary text-primary-foreground hover:bg-primary/90">
              확인
            </Pill>
          </div>
        </>
      )}
    </section>
  );
}
