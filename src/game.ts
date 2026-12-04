// The tasting itself: who rated which glass, the ranking and the fun facts. No device code here.

export const MIN_SCORE = 1;
export const MAX_SCORE = 10;

export type Phase =
  | "players" // setup: how many players
  | "glasses" // setup: how many glasses
  | "pour" // the pourer, alone at the back screen, fills the glasses in the bar's shuffled order
  | "taste" // everyone tastes the current glass, a countdown runs
  | "pick" // the wheel picks who votes on the current glass next
  | "rate" // the picked player scores the current glass
  | "pass" // older saves only: read back as "rate"
  | "glassDone" // older saves only: read back as "pick"
  | "reveal" // places from last to first, one per OK
  | "stats"; // fun facts, wheel to browse

export type Game = {
  players: number;
  glasses: number;
  /** scores[glass][player]: -1 not scored yet, 0 skipped, 1..10 a score. */
  scores: number[][];
  glass: number;
  player: number;
  phase: Phase;
  /** The score being dialed in, before OK. */
  dial: number | null;
  /** How many places have been revealed, from the last one up. */
  revealed: number;
  /** Whether the name of the place just reached is shown yet: first its average, then its name. */
  named?: boolean;
  /** Which fun fact is shown. */
  stat: number;
  /** When the tasting countdown of the current glass ends, Unix ms. */
  tasteEnd?: number;
  /** pour[glass] is the bottle that went into it: an index into the drinks list, or a letter A, B, C. */
  pour?: number[];
  /** Where the shuffle is: an index into its stages (see shuffleSteps in main.ts). */
  pourStep?: number;
  /** The row under the wheel in the shuffle's list. */
  pourCursor?: number;
  /** codes[bottle] is the code word the first of two shufflers puts on that bottle: an index into CODES. */
  codes?: number[];
  /** The tasting countdown has beeped at zero for the current glass. */
  tasteBeeped?: boolean;
};

export function newGame(players: number, glasses: number): Game {
  return { players, glasses, scores: [], glass: 0, player: 0, phase: "players", dial: null, revealed: 0, stat: 0 };
}

export function startRating(g: Game): void {
  g.scores = [];
  for (let i = 0; i < g.glasses; i++) {
    const row: number[] = [];
    for (let p = 0; p < g.players; p++) row.push(-1);
    g.scores.push(row);
  }
  g.glass = 0;
  g.player = 0;
  g.dial = null;
  g.phase = "pick";
}

/** The code words of a shuffle by two people: short, easy to write on a bottle, unlike letters and numbers. */
export const CODES = ["FOX", "OWL", "CAT", "DOG", "BEE", "ELK", "YAK", "EMU", "APE", "BAT", "COD", "RAM"];

function permutation(n: number, of = n): number[] {
  const order: number[] = [];
  for (let i = 0; i < of; i++) order.push(i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = order[i]!;
    order[i] = order[j]!;
    order[j] = t;
  }
  return order.slice(0, n);
}

/** A fresh random order of the bottles into the glasses, and fresh code words for the bottles. */
export function shuffle(g: Game): void {
  g.pour = permutation(g.glasses);
  g.codes = permutation(g.glasses, CODES.length);
  g.pourStep = 0;
  g.pourCursor = 0;
  g.phase = "pour";
}

/** The stored score, 0 for a skip, or null while not scored. */
export function scoreOf(g: Game, glass: number, player: number): number | null {
  const v = g.scores[glass]?.[player];
  return v === undefined || v < 0 ? null : v;
}

/** The first player, from `from` round the table, who has not scored the current glass; null if all have. */
export function firstUnscored(g: Game, from = 0): number | null {
  for (let k = 0; k < g.players; k++) {
    const p = (from + k) % g.players;
    if (scoreOf(g, g.glass, p) === null) return p;
  }
  return null;
}

/** Everyone has scored (or skipped) the current glass. */
export function allScored(g: Game): boolean {
  return firstUnscored(g) === null;
}

/** The list of who votes: the cursor on the first who has not, or on the first player when all have. */
export function openPick(g: Game): void {
  g.phase = "pick";
  g.dial = null;
  g.player = firstUnscored(g) ?? 0;
}

/** Stores the dial (0 = skip) for the picked player, back to the list on the next one who has not voted. */
export function commit(g: Game, value: number): void {
  g.scores[g.glass]![g.player] = value;
  g.dial = null;
  g.phase = "pick";
  g.player = firstUnscored(g, g.player + 1) ?? g.player;
}

export function nextGlass(g: Game): void {
  if (g.glass + 1 < g.glasses) {
    g.glass++;
    g.player = 0;
    g.phase = "pick";
  } else {
    // The last glass is done: straight to the last place, the reveal starts from there.
    g.phase = "reveal";
    g.revealed = 1;
    g.named = false;
  }
}

function mean(a: number[]): number | null {
  if (a.length === 0) return null;
  let s = 0;
  for (const x of a) s += x;
  return s / a.length;
}

function spread(a: number[]): number | null {
  if (a.length < 2) return null;
  const m = mean(a)!;
  let s = 0;
  for (const x of a) s += (x - m) * (x - m);
  return Math.sqrt(s / a.length);
}

function glassScores(g: Game, glass: number): number[] {
  const out: number[] = [];
  for (let p = 0; p < g.players; p++) {
    const v = scoreOf(g, glass, p);
    if (v) out.push(v);
  }
  return out;
}

function playerScores(g: Game, player: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < g.glasses; i++) {
    const v = scoreOf(g, i, player);
    if (v) out.push(v);
  }
  return out;
}

export type Place = { glass: number; avg: number | null; place: number; votes: number };

/** Best average first. Equal averages share a place (1, 1, 3). Glasses nobody scored come last. */
export function ranking(g: Game): Place[] {
  const rows: Place[] = [];
  for (let i = 0; i < g.glasses; i++) {
    const s = glassScores(g, i);
    rows.push({ glass: i, avg: mean(s), place: 0, votes: s.length });
  }
  rows.sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.glass - b.glass);
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.avg !== null && r.avg !== null && Math.abs(prev.avg - r.avg) < 1e-9 ? prev.place : i + 1;
  });
  return rows;
}

export type Fact = { title: string; value: string; detail: string };

const fmt = (x: number) => (Math.round(x * 10) / 10).toFixed(1);

/** Pearson correlation of two players over the glasses both scored; null under 3 shared glasses or no variation. */
function agreement(g: Game, a: number, b: number): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < g.glasses; i++) {
    const x = scoreOf(g, i, a);
    const y = scoreOf(g, i, b);
    if (x && y) {
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length < 3) return null;
  const mx = mean(xs)!;
  const my = mean(ys)!;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

export function facts(g: Game, playerName: (p: number) => string, glassName: (i: number) => string): Fact[] {
  const out: Fact[] = [];
  const places = ranking(g);
  // Equal averages share first place: all of them win.
  const winners = places.filter((p) => p.place === 1 && p.avg !== null);
  if (winners.length > 0) {
    out.push({ title: winners.length > 1 ? "WINNERS, A TIE" : "WINNER", value: winners.map((w) => glassName(w.glass)).join(" & "), detail: fmt(winners[0]!.avg!) });
  }

  // Awards for the drinks themselves, so even one player gets more than the winner.
  const rated = places.filter((p) => p.avg !== null);
  const last = rated[rated.length - 1];
  if (last && winners.length > 0 && last.avg! < winners[0]!.avg!) {
    out.push({ title: "LAST PLACE", value: glassName(last.glass), detail: fmt(last.avg!) });
  }
  // The two neighbours in the ranking whose averages came closest, without being equal.
  let close: { a: number; b: number; gap: number } | null = null;
  for (let i = 0; i + 1 < rated.length; i++) {
    const gap = rated[i]!.avg! - rated[i + 1]!.avg!;
    if (gap > 0 && (close === null || gap < close.gap)) close = { a: rated[i]!.glass, b: rated[i + 1]!.glass, gap };
  }
  if (close && rated.length > 2) out.push({ title: "PHOTO FINISH", value: `${glassName(close.a)} & ${glassName(close.b)}`, detail: `${fmt(close.gap)} apart` });

  const critics: { p: number; avg: number }[] = [];
  for (let p = 0; p < g.players; p++) {
    const avg = mean(playerScores(g, p));
    if (avg !== null) critics.push({ p, avg });
  }
  critics.sort((a, b) => a.avg - b.avg);
  if (critics.length > 1 && critics[0]!.avg < critics[critics.length - 1]!.avg) {
    out.push({ title: "HARSHEST", value: playerName(critics[0]!.p), detail: `avg ${fmt(critics[0]!.avg)}` });
    const kind = critics[critics.length - 1]!;
    out.push({ title: "KINDEST", value: playerName(kind.p), detail: `avg ${fmt(kind.avg)}` });
  }

  let divisive: { glass: number; sd: number } | null = null;
  for (let i = 0; i < g.glasses; i++) {
    const sd = spread(glassScores(g, i));
    if (sd !== null && sd > 0 && (divisive === null || sd > divisive.sd)) divisive = { glass: i, sd };
  }
  if (divisive) out.push({ title: "DIVISIVE", value: glassName(divisive.glass), detail: `+-${fmt(divisive.sd)}` });

  let top: { p: number; glass: number; v: number } | null = null;
  for (let i = 0; i < g.glasses; i++)
    for (let p = 0; p < g.players; p++) {
      const v = scoreOf(g, i, p);
      if (v && (top === null || v > top.v)) top = { p, glass: i, v };
    }
  if (top && g.players > 1) out.push({ title: "TOP SCORE", value: playerName(top.p), detail: `${top.v} for ${glassName(top.glass)}` });

  let twins: { a: number; b: number; r: number } | null = null;
  let rivals: { a: number; b: number; r: number } | null = null;
  for (let a = 0; a < g.players; a++)
    for (let b = a + 1; b < g.players; b++) {
      const r = agreement(g, a, b);
      if (r === null) continue;
      if (twins === null || r > twins.r) twins = { a, b, r };
      if (rivals === null || r < rivals.r) rivals = { a, b, r };
    }
  if (twins) out.push({ title: "TASTE TWINS", value: `${playerName(twins.a)}&${playerName(twins.b)}`, detail: `agree ${Math.round(twins.r * 100)}%` });
  if (rivals && twins && rivals !== twins && rivals.r < twins.r) {
    out.push({ title: "OPPOSITES", value: `${playerName(rivals.a)}&${playerName(rivals.b)}`, detail: `agree ${Math.round(rivals.r * 100)}%` });
  }
  return out;
}

/** A saved game read back, or null if it is not one this version wrote. */
export function restore(text: string | null): Game | null {
  if (!text) return null;
  try {
    const g = JSON.parse(text) as Game;
    if (typeof g.players !== "number" || typeof g.glasses !== "number" || !Array.isArray(g.scores) || typeof g.phase !== "string") return null;
    if (g.phase === "pass") g.phase = "rate";
    if (g.phase === "glassDone") g.phase = "pick";
    return g;
  } catch {
    return null;
  }
}
