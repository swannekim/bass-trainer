import { linkTies, parseBar, type Bar } from "./rhythm";

/**
 * The 리듬 curriculum: one new idea per level, from steady quarter notes on
 * one string up to the 16th-note syncopations of the academy book, then the
 * two academy pieces themselves (transcribed note for note, with the book's
 * strings and frets).
 */

export interface Exercise {
  id: string;
  level: number;
  title: string;
  /** Where it comes from in the academy book, when it does. */
  source?: string;
  bars: Bar[];
  /** Suggested starting tempo. */
  bpm: number;
  /** Tempo printed in the book. */
  target?: number;
}

export interface Level {
  level: number;
  title: string;
  tip: string;
  exercises: Exercise[];
}

const rep = (pattern: string, times: number) => Array.from({ length: times }, () => pattern).join(" ");

function ex(
  id: string,
  title: string,
  bars: (string | Bar)[],
  bpm: number,
  extra: Partial<Pick<Exercise, "source" | "target">> = {},
): Exercise {
  const parsed = bars.map((bar) => (typeof bar === "string" ? parseBar(bar) : bar));
  return { id, level: Number(id.split("-")[0]), title, bars: linkTies(parsed), bpm, ...extra };
}

// ── Academy pieces ────────────────────────────────────────────────────────

const C = "3/3";
const EX_2_1 = [rep(`e${C} s${C} s${C}`, 4), rep(`s${C} s${C} e${C}`, 4), rep(`s${C} e${C} s${C}`, 4)].map((src, i) =>
  parseBar(src, undefined, i + 1),
);
const EX_2_2 = [rep(`e.${C} s${C} qr`, 2), rep(`sr s${C} sr s${C} qr`, 2), rep(`s${C} er s${C} qr`, 2)].map((src, i) =>
  parseBar(src, undefined, i + 1),
);
const EX_2_3 = [rep(`s${C} sr e${C} qr`, 2), rep(`e${C} sr s${C} qr`, 2), rep(`sr s${C} e${C} qr`, 2)].map((src, i) =>
  parseBar(src, undefined, i + 1),
);

/** 기초 16비트 연습곡 2 (♩ = 90): D·G·C·A — D = 3번줄 5프렛, G = 4번줄 3프렛, C = 3번줄 3프렛, A = 4번줄 5프렛. */
const SONG_SRC: [string, string][] = [
  ["D", "e.3/5 s3/5 sr s3/5 er q3/5 qr"],
  ["G", "e.4/3 s4/3 sr s4/3 er q4/3 qr"],
  ["C", "e.3/3 s3/3 sr s3/3 er q3/3 qr"],
  ["A", "e.4/5 s4/5 sr s4/5 er q4/5 qr"],
  ["D", "e.3/5 s3/5 sr s3/5 er q3/5 e3/3 e3/5"],
  ["G", "e.4/3 s4/3 sr s4/3 er q4/3 e3/5 e4/3"],
  ["C", "e.3/3 s3/3 sr s3/3 er q3/3 e4/3 e4/4"],
  ["A", "e.4/5 s4/5 sr s4/5 er q4/5 e3/7 e4/5"],
  ["D", "e3/5 s3/5 s3/5 sr s3/5 er q3/5 qr"],
  ["G", "e4/3 s4/3 s4/3 sr s4/3 er q4/3 qr"],
  ["C", "e3/3 s3/3 s3/3 sr s3/3 er q3/3 er s4/3 s4/4"],
  ["A", "e4/5 s4/5 s4/5 sr s4/5 er q4/5 er s3/7 s4/5"],
  ["D", "e3/5 s3/5 s3/5 sr s3/5 er q3/5 er s3/3 s3/5"],
  ["G", "e4/3 s4/3 s4/3 sr s4/3 er q4/3 er s4/3 s3/5"],
  ["C", "e3/3 s3/3 s3/3 sr s3/3 er q3/3 er s4/3 s4/4"],
  ["A", "e4/5 s4/5 s4/5 sr s4/5 er q4/5 sr s4/5 s3/7 s4/5"],
  ["D", "w3/5~"],
  ["D", "w3/5"],
];
const SONG = linkTies(SONG_SRC.map(([chord, src], i) => parseBar(src, chord, i + 1)));
const song = (from: number, to: number) => SONG.slice(from - 1, to);

const BOOK_A = "기초 16비트 연주 2";
const BOOK_B = "기초 16비트 연습곡 2";

export const LEVELS: readonly Level[] = [
  {
    level: 1,
    title: "정박 · 4분음표",
    tip: "한 박에 한 번. '1 2 3 4'를 세면서 박마다 누르고, 다음 박 직전에 떼요.",
    exercises: [
      ex("1-1", "4번줄 E · 4분음표", [rep("q4/0", 4)], 70),
      ex("1-2", "3번줄 A · 4분음표", [rep("q3/0", 4)], 70),
      ex("1-3", "E → A 한 마디씩", [rep("q4/0", 4), rep("q3/0", 4)], 70),
      ex("1-4", "2박마다 줄 바꾸기", ["q4/0 q4/0 q3/0 q3/0", "q2/0 q2/0 q3/0 q3/0"], 70),
    ],
  },
  {
    level: 2,
    title: "긴 음표 · 2분·점2분·온음표",
    tip: "누른 채로 박을 세요. 2분음표는 2박, 온음표는 4박 동안 누르고 있어요.",
    exercises: [
      ex("2-1", "2분음표", ["h4/0 h4/0", "h3/0 h3/0"], 70),
      ex("2-2", "온음표", ["w4/0", "w3/0"], 70),
      ex("2-3", "점2분음표 + 4분음표", ["h.4/0 q4/0", "h.3/0 q3/0"], 70),
      ex("2-4", "4분·2분 섞어서", ["q4/0 q4/0 h4/0", "h3/0 q3/0 q3/0"], 70),
    ],
  },
  {
    level: 3,
    title: "쉼표 · 4분·2분쉼표",
    tip: "쉼표는 손을 떼고 쉬는 박이에요. 쉬는 박도 마음속으로 세요.",
    exercises: [
      ex("3-1", "1·3박만", ["q4/0 qr q4/0 qr"], 70),
      ex("3-2", "2·4박만", ["qr q4/0 qr q4/0"], 70),
      ex("3-3", "4분쉼표 섞어서", ["q4/0 q4/0 qr q4/0", "qr q3/0 q3/0 qr"], 70),
      ex("3-4", "2분쉼표", ["q4/0 q4/0 hr", "hr q3/0 q3/0"], 70),
    ],
  },
  {
    level: 4,
    title: "8분음표",
    tip: "한 박을 둘로 나눠 '1 & 2 &'. 숫자와 &에 한 번씩 쳐요.",
    exercises: [
      ex("4-1", "8분음표 8개", [rep("e4/0", 8)], 70),
      ex("4-2", "4분 + 8분", ["q4/0 q4/0 e4/0 e4/0 q4/0"], 70),
      ex("4-3", "8분 2개 + 4분", ["e4/0 e4/0 q4/0 e4/0 e4/0 q4/0"], 70),
      ex("4-4", "8분음표 줄 바꾸기", [rep("e4/0 e4/0 e3/0 e3/0", 2), rep("e2/0 e2/0 e3/0 e3/0", 2)], 65),
    ],
  },
  {
    level: 5,
    title: "엇박 · 8분쉼표",
    tip: "숫자에서는 쉬고 &에서만 쳐요. '(1) & (2) &'.",
    exercises: [
      ex("5-1", "&만 치기", [rep("er e4/0", 4)], 65),
      ex("5-2", "4분 + 엇박", ["q4/0 er e4/0 q4/0 er e4/0"], 65),
      ex("5-3", "8분·엇박 섞어서", ["e4/0 e4/0 er e4/0 qr e4/0 e4/0"], 65),
      ex("5-4", "엇박 줄 바꾸기", [rep("er e4/0", 2) + " " + rep("er e3/0", 2), rep("er e2/0", 2) + " " + rep("er e3/0", 2)], 60),
    ],
  },
  {
    level: 6,
    title: "점4분음표",
    tip: "점은 반 박 더. 점4분음표는 1박 반이라 다음 음이 &에 와요.",
    exercises: [
      ex("6-1", "점4분 + 8분", [rep("q.4/0 e4/0", 2)], 70),
      ex("6-2", "점4분 + 8분 + 2분", ["q.4/0 e4/0 h4/0", "q.3/0 e3/0 h3/0"], 70),
      ex("6-3", "가운데 점4분", ["q4/0 q.4/0 e4/0 q4/0"], 70),
    ],
  },
  {
    level: 7,
    title: "당김음 · 붙임줄",
    tip: "붙임줄로 이어진 음은 다시 치지 않고 계속 누르고 있어요.",
    exercises: [
      ex("7-1", "8분 4분 8분", ["e4/0 q4/0 e4/0 q4/0 q4/0"], 65),
      ex("7-2", "같은 리듬을 붙임줄로", ["e4/0 e4/0~ e4/0 e4/0 q4/0 q4/0"], 65),
      ex("7-3", "마디를 넘는 붙임줄", ["q4/0 q4/0 q4/0 e4/0 e4/0~", "q4/0 q4/0 h4/0"], 65),
    ],
  },
  {
    level: 8,
    title: "16분음표",
    tip: "한 박을 넷으로 '1 e & a'. 클릭을 16분으로 두고 천천히 시작하세요.",
    exercises: [
      ex("8-1", "16분 4개 + 4분", [rep(`${rep(`s${C}`, 4)} q${C}`, 2)], 60),
      ex("8-2", "16분음표 16개", [rep(`s${C}`, 16)], 55),
      ex("8-3", "8분 + 16분 2개 (1 & a)", [rep(`e${C} s${C} s${C}`, 4)], 60, { source: `${BOOK_A} · 예제 2-1 1마디` }),
      ex("8-4", "16분 2개 + 8분 (1 e &)", [rep(`s${C} s${C} e${C}`, 4)], 60, { source: `${BOOK_A} · 예제 2-1 2마디` }),
      ex("8-5", "16분 8분 16분 (1 e a)", [rep(`s${C} e${C} s${C}`, 4)], 60, { source: `${BOOK_A} · 예제 2-1 3마디` }),
    ],
  },
  {
    level: 9,
    title: "16분쉼표 · 싱코페이션",
    tip: "쉬는 16분도 '1 e & a'로 세면 칠 자리가 보여요. 9-1·9-3·9-5는 치는 자리가 같고 표기만 달라요.",
    exercises: [
      ex("9-1", "점8분 + 16분 (1 · a)", [rep(`e.${C} s${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-2 1마디` }),
      ex("9-2", "e · a 엇박", [rep(`sr s${C} sr s${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-2 2마디` }),
      ex("9-3", "16분 + 8분쉼표 + 16분 (1 · a)", [rep(`s${C} er s${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-2 3마디` }),
      ex("9-4", "16분 + 16분쉼표 + 8분 (1 · &)", [rep(`s${C} sr e${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-3 1마디` }),
      ex("9-5", "8분 + 16분쉼표 + 16분 (1 · a)", [rep(`e${C} sr s${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-3 2마디` }),
      ex("9-6", "16분쉼표로 시작 (e · &)", [rep(`sr s${C} e${C} qr`, 2)], 55, { source: `${BOOK_A} · 예제 2-3 3마디` }),
      ex("9-7", "연습곡 리듬 ① (1 · a | e)", [SONG[0]], 55, { source: `${BOOK_B} · 1마디` }),
      ex("9-8", "연습곡 리듬 ② (1 & a | e)", [SONG[8]], 55, { source: `${BOOK_B} · 9마디` }),
    ],
  },
  {
    level: 10,
    title: "예제",
    tip: "원곡 템포보다 느리게 시작해서, 90%를 넘으면 5씩 올려요.",
    exercises: [
      ex("10-1", "예제 2-1", EX_2_1, 60, { source: BOOK_A, target: 80 }),
      ex("10-2", "예제 2-2", EX_2_2, 60, { source: BOOK_A, target: 80 }),
      ex("10-3", "예제 2-3", EX_2_3, 60, { source: BOOK_A, target: 80 }),
      ex("10-4", "연습곡 2 · 1–4마디", song(1, 4), 60, { source: BOOK_B, target: 90 }),
      ex("10-5", "연습곡 2 · 5–8마디", song(5, 8), 60, { source: BOOK_B, target: 90 }),
      ex("10-6", "연습곡 2 · 9–12마디", song(9, 12), 60, { source: BOOK_B, target: 90 }),
      ex("10-7", "연습곡 2 · 13–18마디", song(13, 18), 60, { source: BOOK_B, target: 90 }),
      ex("10-8", "연습곡 2 · 전체", song(1, 18), 60, { source: BOOK_B, target: 90 }),
    ],
  },
];

export const EXERCISES: readonly Exercise[] = LEVELS.flatMap((level) => level.exercises);

export function exerciseById(id: string): Exercise {
  return EXERCISES.find((exercise) => exercise.id === id) ?? EXERCISES[0];
}

/** The next exercise in curriculum order (wraps to the first). */
export function nextExercise(id: string): Exercise {
  const i = EXERCISES.findIndex((exercise) => exercise.id === id);
  return EXERCISES[(i + 1) % EXERCISES.length];
}

/** Repeats when the setting is 자동: short patterns loop more. */
export function autoLoops(exercise: Exercise): number {
  const n = exercise.bars.length;
  if (n <= 1) return 4;
  if (n <= 4) return 2;
  return 1;
}
