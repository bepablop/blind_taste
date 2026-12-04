// Front 72x16 RGB and back 160x80 grey. Device fonts are ASCII only.

import type { Element } from "./device.ts";
import { MAX_SCORE, ranking, scoreOf, type Fact, type Game } from "./game.ts";

const WHITE = "#FFFFFFFF";
const DIM = "#777777FF";
const AMBER = "#FFB000FF";
const GOLD = "#FFD700FF";

function text(id: string, x: number, y: number, value: string, font: string, color: string, display = "front"): Element {
  return { id, type: "text", x, y, text: value, font, color, display, z_index: 1 };
}

/** Long text scrolls inside `width` instead of running off the screen. */
function scrolling(id: string, x: number, y: number, value: string, font: string, color: string, width: number): Element {
  return { ...text(id, x, y, value, font, color), width, scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 1500 };
}

function rect(id: string, x: number, y: number, width: number, height: number, color: string, display = "front"): Element {
  return { id, type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0, display, z_index: 1 };
}

/** 1 is red, 10 green, through amber. */
function scoreColor(v: number): string {
  const t = (v - 1) / (MAX_SCORE - 1);
  const r = Math.round(255 * Math.min(1, 2 - 2 * t));
  const g = Math.round(255 * Math.min(1, 2 * t));
  const hex = (n: number) => (n < 16 ? "0" : "") + n.toString(16).toUpperCase();
  return `#${hex(r)}${hex(g)}30FF`;
}

/** A label on top, a hint under it, a big value on the right: the shape of most screens here. */
function labeled(label: string, hint: string, value: string, valueColor = WHITE): Element[] {
  return [
    scrolling("label", 1, 0, label, "small", WHITE, value ? 46 : 70),
    scrolling("hint", 1, 9, hint, "tiny", DIM, value ? 46 : 70),
    text("value", 50, 3, value, "normal", valueColor),
  ];
}

/** Ten pips under the dial, lit up to the score. */
function pips(score: number | null): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < MAX_SCORE; i++) {
    const lit = score !== null && i < score;
    out.push(rect(`pip_${i}`, 49 + i * 2, 15, 1, 1, lit ? scoreColor(score!) : "#333333FF"));
  }
  return out;
}

const GREEN = "#30E060FF";
/** A tick: the fonts are ASCII only, so it is drawn from pixels. 7 x 5. */
const TICK = ["......X", ".....X.", "X...X..", ".X.X...", "..X...."];

function tick(prefix: string, x: number, y: number, display = "front"): Element[] {
  const color = display === "back" ? WHITE : GREEN;
  const out: Element[] = [];
  TICK.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] === "X") out.push(rect(`${prefix}_${dy}_${dx}`, x + dx, y + dy, 1, 1, color, display));
  });
  return out;
}

/** Who votes next: the player under the wheel, and whether they have voted on this glass. */
export function pickScreen(g: Game, name: string, all: boolean): Element[] {
  const v = scoreOf(g, g.glass, g.player);
  // Which glass is being voted on, as on the score screen; once everyone has, what Start does.
  const hint = all ? "all voted, START: next" : `glass ${g.glass + 1}`;
  const out = labeled(name, hint, v === null ? "-" : v === 0 ? "skip" : " ", v === null ? DIM : "#AAAAAAFF");
  if (v !== null && v > 0) out.push(...tick("tick", 54, 5));
  return out;
}

export function setupScreen(what: "PLAYERS" | "GLASSES", value: number): Element[] {
  return labeled(what, "", String(value));
}

export function rateScreen(g: Game, name: string): Element[] {
  const dial = g.dial;
  // Below 1 on the wheel: this player passes on this glass.
  const value = dial === null ? "-" : dial === 0 ? "skip" : String(dial);
  return labeled(name, `glass ${g.glass + 1}`, value, dial === null || dial === 0 ? DIM : scoreColor(dial)).concat(pips(dial));
}

/**
 * The tasting countdown of a glass: m:ss, gold in the last half minute; past zero it counts on, in red, with a
 * minus, and stops at 99 minutes. The clock sits on the right and the label gives way to it.
 */
export function tasteScreen(g: Game, msLeft: number): Element[] {
  const over = msLeft <= 0;
  const secs = Math.min(99 * 60 + 59, over ? Math.floor(-msLeft / 1000) : Math.ceil(msLeft / 1000));
  const clock = `${over && secs > 0 ? "-" : ""}${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  // Widths in the normal font: up to "-99:59" fits next to the label.
  let w = 0;
  for (const c of clock) w += c === ":" ? 2 : c === "-" ? 5 : 6;
  // Measured on the screen: "99:59" leaves room for "START: vote" (41 px); only "-12:34" and longer make it scroll.
  const labelW = 70 - w - 2;
  return [
    scrolling("label", 1, 0, `TASTE ${g.glass + 1}`, "small", WHITE, labelW),
    scrolling("hint", 1, 9, "START: vote", "tiny", DIM, labelW),
    { ...text("value", 71, 3, clock, "normal", over ? "#FF5040FF" : secs <= 30 ? GOLD : WHITE), align: "top_right" },
  ];
}

export function glassDoneScreen(g: Game): Element[] {
  const last = g.glass + 1 >= g.glasses;
  return labeled(`GLASS ${g.glass + 1} DONE`, last ? "OK reveal, Start redo" : "OK next, Start redo", "");
}

/** Gold, silver and bronze for the podium: the colour of the place and its frame. */
const PODIUM: [string][] = [["#FFD700FF"], ["#D8E0F0FF"], ["#E8945AFF"]];

/** How long the fireworks run after a glass is named. */
export const FIREWORKS_MS = 1800;

/** Where the bursts go off, when (ms after the name) and in what colour; more of them for the winner. */
const BURSTS: [number, number, number, string][] = [
  [12, 5, 0, "#FF4060FF"],
  [58, 6, 250, "#40C0FFFF"],
  [36, 4, 500, "#FFD700FF"],
  [22, 9, 800, "#60FF80FF"],
  [50, 3, 1000, "#FF80FFFF"],
];

/** A burst: eight sparks flying out from the centre, fading as they go. */
function fireworks(ms: number, winner: boolean): Element[] {
  const out: Element[] = [];
  const bursts = winner ? BURSTS : BURSTS.slice(0, 3);
  bursts.forEach(([cx, cy, at, color], b) => {
    const t = ms - at;
    if (t < 0 || t > 800) return;
    const r = 1 + Math.floor(t / 110);
    // Fading: the alpha byte drops over the last half.
    const alpha = t < 400 ? "FF" : (Math.max(0, 255 - Math.floor(((t - 400) / 400) * 255)) | 0x10).toString(16).toUpperCase().padStart(2, "0");
    const c = color.slice(0, 7) + alpha;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    dirs.forEach(([dx, dy], k) => {
      const d = dx !== 0 && dy !== 0 ? Math.round(r * 0.7) : r;
      const x = cx + dx * d;
      const y = cy + dy * d;
      if (x < 0 || x > 71 || y < 0 || y > 15) return;
      out.push({ ...rect(`fw_${b}_${k}`, x, y, 1, 1, c), z_index: 5 });
    });
  });
  return out;
}

export function revealScreen(g: Game, glassName: (i: number) => string, pulse: boolean, sinceNamed: number): Element[] {
  const order = ranking(g);
  if (g.revealed === 0) return labeled("THE REVEAL", "press OK", "");
  // From the last place up: step 1 shows the last one.
  const row = order[order.length - g.revealed]!;
  const podium = PODIUM[row.place - 1];
  const first = row.place === 1;
  const color = podium ? podium[0] : WHITE;
  const avgText = row.avg === null ? "-" : (Math.round(row.avg * 10) / 10).toFixed(1);
  const out: Element[] = [
    // Place, name (still "???" until the next OK), average; a pixel higher inside a frame.
    text("place", 2, podium ? 2 : 3, `#${row.place}`, "normal", color),
    scrolling("label", 22, podium ? 3 : 4, g.named ? glassName(row.glass) : "???", "small", color, 30),
    { ...text("hint", 70, podium ? 3 : 4, avgText, "small", podium ? WHITE : DIM), align: "top_right" },
  ];
  // The podium gets a frame in its colour; the winner's breathes.
  if (podium) {
    out.push({ id: "frame", type: "rectangle", x: 0, y: 0, width: 72, height: 16, fill: "none", border_width: 1, border_color: first && !pulse ? "#8A7000FF" : color, z_index: 1 });
  }
  if (g.named && sinceNamed >= 0 && sinceNamed < FIREWORKS_MS) out.push(...fireworks(sinceNamed, first));
  return out;
}

export function factScreen(fact: Fact | undefined): Element[] {
  if (!fact) return labeled("ALL DONE", "hold START: new", "");
  const head = fact.detail ? `${fact.title}  ${fact.detail}` : fact.title;
  return [
    scrolling("label", 1, 0, head, "tiny", AMBER, 70),
    scrolling("value", 1, 7, fact.value, "small", WHITE, 70),
  ];
}

/** One stage of the shuffle, as main.ts lays them out. */
export type ShuffleStep =
  | { kind: "intro"; host: boolean; named: boolean }
  /**
   * A list to scroll with the wheel: what goes where. Shuffler #1: drink -> code word; shuffler #2: code word -> glass;
   * a host: drink -> glass.
   */
  | { kind: "list"; who: string; head: string; rows: [string, string][]; cursor: number }
  | { kind: "handover" }
  | { kind: "done" };

/** The table sees who is shuffling and how far down the list they are. */
export function pourFront(step: ShuffleStep): Element[] {
  switch (step.kind) {
    case "intro":
      return labeled(step.host ? "HOST SHUFFLES" : "SHUFFLER #1", "shuffle rules on the back", "");
    case "list":
      return labeled(step.who, "don't peek at the back", "");
    case "handover":
      return labeled("SHUFFLER #2", "shuffle rules on the back", "");
    case "done":
      return labeled("SHUFFLE DONE", "START: start tasting", "");
  }
}

const SOFT = "#AAAAAAFF";
const LIST_ROWS = 4;

/** The shuffler's own screen: the rules, then the list to scroll. */
export function pourBack(step: ShuffleStep): Element[] {
  const out: Element[] = [];
  const back = (id: string, x: number, y: number, value: string, font: string, color: string) => text(id, x, y, value, font, color, "back");
  const page = (title: string, lines: string[]) => {
    out.push(back("b_title", 2, 2, title, "small", WHITE));
    lines.forEach((line, i) => out.push(back(`b_${i}`, 2, 16 + i * 12, line, "small", i === lines.length - 1 ? WHITE : SOFT)));
    return out;
  };
  switch (step.kind) {
    case "intro":
      if (step.host) return page("HOST SHUFFLES", ["Only the host may see this screen.", "Each drink goes into a glass.", "", "Press START to begin"]);
      return page(
        "SHUFFLER #1",
        step.named
          ? ["Only shuffler #1 may see this screen.", "Each drink gets a code word: hide", "the bottle, write the word on it.", "Press START to begin"]
          : ["Only shuffler #1 may see this screen.", "Mark the bottles A, B, C... Each gets", "a word: hide A, B, C..., write it.", "Press START to begin"],
      );
    case "list": {
      out.push(back("b_title", 2, 2, step.head, "small", SOFT));
      // A window of rows that follows the cursor.
      const first = Math.max(0, Math.min(step.cursor - 1, step.rows.length - LIST_ROWS));
      for (let i = 0; i < LIST_ROWS && first + i < step.rows.length; i++) {
        const r = first + i;
        const [from, to] = step.rows[r]!;
        const here = r === step.cursor;
        const line = `${here ? ">" : " "} ${from}  ->  ${to}`;
        const el = back(`b_r${i}`, 2, 15 + i * 12, line, "small", here ? WHITE : SOFT);
        out.push(here ? { ...el, width: 140, scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 1500 } : el);
      }
      out.push(back("b_hint", 2, 68, "Wheel: scroll.  START: all done", "small", DIM));
      return out;
    }
    case "handover":
      return page("SHUFFLER #2", ["Shuffler #1, step away now.", "Only shuffler #2 may see this screen.", "Each word gets a number: hide", "the words, write the number.", "Press START to begin"]);
    case "done":
      return page("SHUFFLE DONE", ["Press START to start tasting"]);
  }
}

export function confirmNewScreen(): Element[] {
  return labeled("NEW GAME?", "OK yes, BACK no", "");
}

const ROWS = 7;

/** The buttons beyond wheel and OK, on the back at the start of a game only. */
const RULES = ["Start: vote, then next glass", "Wheel + OK: pick a player, score", "Hold OK: one step back", "Hold Start: new game", "Back: leave, the game is saved"];
/** Players listed on the back. */
const NAME_ROWS = 5;

/** The back: who has scored which glass (never the scores themselves), then the ranking once revealed. */
export function backScreen(g: Game, playerName: (p: number) => string, glassName: (i: number) => string): Element[] {
  const out: Element[] = [];
  if (g.phase !== "reveal" && g.phase !== "stats") {
    const setup = g.phase === "players" || g.phase === "glasses";
    let anyScored = false;
    for (let p = 0; p < g.players; p++) if (scoreOf(g, g.glass, p) !== null) anyScored = true;
    // The buttons are explained during the first tasting of the game; then who has voted.
    const rules = setup || (g.glass === 0 && !anyScored && g.phase === "taste");
    const head = setup ? `BLIND TASTE: ${g.players} x ${g.glasses}` : `GLASS ${g.glass + 1}${g.phase === "taste" ? ": TASTE" : ": VOTES"}`;
    out.push(text("b_title", 2, 2, head, "small", WHITE, "back"));
    if (rules) {
      RULES.forEach((line, i) => out.push(text(`b_${i}`, 2, 16 + i * 12, line, "small", "#AAAAAAFF", "back")));
      return out;
    }
    // Who has voted on this glass, never the score; a window that follows the cursor.
    const choosing = g.phase === "pick" || g.phase === "rate";
    const rows = Math.min(g.players, NAME_ROWS);
    const first = choosing ? Math.max(0, Math.min(g.player - 2, g.players - rows)) : 0;
    let all = true;
    for (let p = 0; p < g.players; p++) if (scoreOf(g, g.glass, p) === null) all = false;
    for (let i = 0; i < rows; i++) {
      const p = first + i;
      const v = scoreOf(g, g.glass, p);
      const here = choosing && p === g.player;
      const y = 14 + i * 10;
      // A long name runs along its row, short of the tick column.
      out.push({ ...text(`b_n${i}`, 2, y, `${here ? ">" : " "}${playerName(p)}`, "small", here ? WHITE : "#AAAAAAFF", "back"), width: 66, scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 1500 });
      if (v !== null && v > 0) out.push(...tick(`b_t${i}`, 72, y + 2, "back"));
      else out.push(text(`b_m${i}`, 70, y, v === 0 ? "skip" : "-", "small", v === 0 ? "#AAAAAAFF" : DIM, "back"));
    }
    const hint = g.phase === "taste" ? "START: vote" : all ? "All voted. START: next glass" : "Wheel + OK: who votes";
    out.push(text("b_hint", 2, 70, hint, "small", DIM, "back"));
    return out;
  }
  if (g.phase === "reveal" || g.phase === "stats") {
    out.push(text("b_title", 2, 2, "RANKING", "small", WHITE, "back"));
    out.push({ ...text("b_avg", 138, 2, "avg", "small", DIM, "back"), align: "top_right" });
    const order = ranking(g);
    // Best first; a place shows once the front has reached it, its name once the front has shown it.
    const from = g.phase === "stats" ? 0 : order.length - g.revealed;
    // Once the winner is named, the bottom line says where the awards are; the ranking gives it a row.
    const done = g.phase === "stats" || (g.revealed >= order.length && g.named === true);
    if (done) out.push(text("b_hint", 2, 70, g.phase === "stats" ? "START: next award" : "START: awards", "small", DIM, "back"));
    for (let i = 0; i < order.length && i < (done ? ROWS - 1 : ROWS); i++) {
      const r = order[i]!;
      const reached = i >= from;
      const named = reached && (g.phase === "stats" || i > from || g.named === true);
      const avg = !reached ? "?" : r.avg === null ? "-" : (Math.round(r.avg * 10) / 10).toFixed(1);
      const color = !reached ? DIM : r.place === 1 ? WHITE : "#AAAAAAFF";
      const y = 14 + i * 9;
      out.push(text(`b_p${i}`, 2, y, reached ? `${r.place}.` : "?", "small", color, "back"));
      // A long name runs along its row, short of the average column.
      out.push({ ...scrolling(`b_${i}`, 20, y, named ? glassName(r.glass) : "???", "small", color, 92), display: "back" });
      out.push({ ...text(`b_a${i}`, 138, y, avg, "small", color, "back"), align: "top_right" });
    }
    return out;
  }
  return out;
}
