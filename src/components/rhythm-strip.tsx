import { memo, useMemo } from "react";
import { barPad, engraveBar, xOfBeat, type Prim, type ScoreLayout } from "@/lib/notation";
import { BEATS_PER_BAR, type Bar, type StringNo, type Timeline } from "@/lib/rhythm";
import type { NoteResult } from "@/lib/rhythm-judge";
import {
  DIM,
  INK,
  LANE_RESULT,
  LANE_TONE,
  NOTE_INK,
  PAPER,
  SERIF,
  laneCenter,
  resultTone,
  type ExtraMark,
  type InputMark,
} from "@/lib/rhythm-style";

interface RhythmStripProps {
  L: ScoreLayout;
  bars: readonly Bar[];
  timeline: Timeline;
  /** Strip-bar index range to draw (inclusive). */
  first: number;
  last: number;
  resultOf: (id: number) => NoteResult | undefined;
  /** Bumped whenever results change. */
  version: number;
  inputs: readonly InputMark[];
  extras: readonly ExtraMark[];
  /** Strings being held right now → judge-clock start beat. */
  live: ReadonlyMap<StringNo, number>;
  liveRef: (string: StringNo, el: SVGRectElement | null) => void;
  showGuide: boolean;
  showCounts: boolean;
  /** Notes sounding in 듣기. */
  active: ReadonlySet<number>;
}

function renderPrim(p: Prim, key: string, color: string) {
  switch (p.t) {
    case "line":
      return <line key={key} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={color} strokeWidth={p.w} />;
    case "rect":
      return <rect key={key} x={p.x} y={p.y} width={p.w} height={p.h} fill={color} />;
    case "ellipse":
      return (
        <ellipse
          key={key}
          cx={p.cx}
          cy={p.cy}
          rx={p.rx}
          ry={p.ry}
          fill={color}
          transform={p.rot ? `rotate(${p.rot} ${p.cx} ${p.cy})` : undefined}
        />
      );
    case "circle":
      return <circle key={key} cx={p.cx} cy={p.cy} r={p.r} fill={color} />;
    case "path":
      return p.stroke ? (
        <path key={key} d={p.d} fill="none" stroke={color} strokeWidth={p.stroke} strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path key={key} d={p.d} fill={color} />
      );
    case "text":
      return (
        <text
          key={key}
          x={p.x}
          y={p.y}
          fontSize={p.size}
          fontWeight={p.weight}
          textAnchor={p.anchor}
          fill={color}
          fontFamily={p.serif ? SERIF : undefined}
        >
          {p.s}
        </text>
      );
  }
}

/** The visible stretch of the scrolling score: notation on paper, note bars and taps on the string lanes. */
export const RhythmStrip = memo(function RhythmStrip({
  L,
  bars,
  timeline,
  first,
  last,
  resultOf,
  inputs,
  extras,
  live,
  liveRef,
  showGuide,
  showCounts,
  active,
}: RhythmStripProps) {
  const engraved = useMemo(
    () =>
      timeline.bars.map((stripBar, i) =>
        engraveBar(L, {
          bar: stripBar.kind === "countin" ? null : bars[stripBar.bar],
          startBeat: stripBar.startBeat,
          barLine: stripBar.kind === "bar",
          finalLine: i === timeline.bars.length - 1,
          showNumber: bars.length >= 3,
          loopLabel:
            timeline.loops > 1 && stripBar.kind === "bar" && stripBar.bar === 0
              ? `반복 ${stripBar.loop + 1}/${timeline.loops}`
              : undefined,
        }),
      ),
    [L, bars, timeline],
  );

  // (loop, bar, event) → plucked note id; tied continuations colour with their note.
  const noteIdAt = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of timeline.notes) map.set(`${note.loop}:${note.bar}:${note.event}`, note.id);
    for (let loop = 0; loop < timeline.loops; loop++) {
      let lastId = -1;
      bars.forEach((bar, b) =>
        bar.events.forEach((event, e) => {
          if (event.rest) return;
          const key = `${loop}:${b}:${e}`;
          const id = map.get(key);
          if (id !== undefined) lastId = id;
          else if (event.tiedFrom && lastId >= 0) map.set(key, lastId);
        }),
      );
    }
    return map;
  }, [timeline, bars]);

  const from = timeline.bars[first];
  const to = timeline.bars[last];
  if (!from || !to) return null;
  const startBeat = from.startBeat;
  const endBeat = to.startBeat + BEATS_PER_BAR;
  const x0 = xOfBeat(L, startBeat) - barPad(L) - 3 * L.s;
  const x1 = xOfBeat(L, endBeat) + 3 * L.s;

  const colorOf = (p: Prim, loop: number, bar: number): string => {
    if (p.c === "paper") return PAPER;
    if (p.c === "dim") return DIM;
    if (p.ev !== undefined) {
      const id = noteIdAt.get(`${loop}:${bar}:${p.ev}`);
      if (id !== undefined) {
        if (active.has(id)) return NOTE_INK.active;
        const tone = resultTone(resultOf(id));
        if (tone) return NOTE_INK[tone];
      }
    }
    return INK;
  };

  const barH = Math.max(10, L.laneH * 0.44);
  const inputH = Math.max(5, L.laneH * 0.18);
  const inRange = (beat: number) => beat >= startBeat - 0.01 && beat < endBeat + 0.01;

  return (
    <svg
      className="absolute top-0"
      style={{ left: x0 }}
      width={x1 - x0}
      height={L.height}
      viewBox={`${x0} 0 ${x1 - x0} ${L.height}`}
      aria-hidden="true"
      focusable="false"
    >
      {timeline.bars.slice(first, last + 1).map((stripBar, k) => {
        const i = first + k;
        return (
          <g key={stripBar.key}>
            {engraved[i].map((p, j) =>
              p.count && !showCounts ? null : renderPrim(p, `${i}-${j}`, colorOf(p, stripBar.loop, stripBar.bar)),
            )}
          </g>
        );
      })}

      {timeline.notes.map((note) => {
        if (!inRange(note.onsetBeat)) return null;
        const result = resultOf(note.id);
        const tone = resultTone(result);
        const sounding = active.has(note.id);
        if (!showGuide && !tone && !sounding) return null;
        const y = laneCenter(L, note.string);
        const xa = xOfBeat(L, note.onsetBeat);
        const xb = xOfBeat(L, note.onsetBeat + note.durBeat) - 3;
        const w = Math.max(6, xb - xa);
        const lengthIssue = result?.length === "short" || result?.length === "long";
        return (
          <g key={`n${note.id}`}>
            <rect
              x={xa}
              y={y - barH / 2}
              width={w}
              height={barH}
              rx={Math.min(barH / 2, 6)}
              fill={LANE_TONE[note.string]}
              fillOpacity={sounding ? 0.85 : tone ? 0.2 : 0.38}
              stroke={tone ? LANE_RESULT[tone] : LANE_TONE[note.string]}
              strokeWidth={tone ? 2 : 1.25}
            />
            {lengthIssue && <rect x={xa + w - 5} y={y - barH / 2} width={5} height={barH} rx={2} fill={LANE_RESULT.ok} />}
            {w >= 16 && (
              <text x={xa + 5} y={y + 4} fontSize={11} fontWeight={700} fill="#fafafa" fillOpacity={0.92}>
                {note.fret}
              </text>
            )}
          </g>
        );
      })}

      {inputs.map((input) => {
        if (input.end < startBeat - 1 || input.start > endBeat + 1) return null;
        const xa = xOfBeat(L, input.start);
        const xb = xOfBeat(L, input.end);
        return (
          <rect
            key={`i${input.key}`}
            x={xa}
            y={laneCenter(L, input.string) - inputH / 2}
            width={Math.max(3, xb - xa)}
            height={inputH}
            rx={inputH / 2}
            fill="#fafafa"
            fillOpacity={0.92}
          />
        );
      })}

      {[...live.entries()].map(([string, start]) => (
        <rect
          key={`live${string}`}
          ref={(el) => liveRef(string, el)}
          x={xOfBeat(L, start)}
          y={laneCenter(L, string) - inputH / 2}
          width={3}
          height={inputH}
          rx={inputH / 2}
          fill="#ffffff"
        />
      ))}

      {extras.map((extra) => {
        if (!inRange(extra.beat)) return null;
        const x = xOfBeat(L, extra.beat);
        const y = laneCenter(L, extra.string);
        return (
          <g key={`x${extra.key}`} stroke={LANE_RESULT.bad} strokeWidth={2.2} strokeLinecap="round">
            <line x1={x - 5} y1={y - 5} x2={x + 5} y2={y + 5} />
            <line x1={x - 5} y1={y + 5} x2={x + 5} y2={y - 5} />
          </g>
        );
      })}
    </svg>
  );
});
