import { APP, displayClear, displayDraw, outstanding, playStock, readSettings, type Element } from "./device.ts";
import { allScored, CODES, commit, facts, MAX_SCORE, MIN_SCORE, newGame, nextGlass, openPick, ranking, restore, shuffle, startRating, type Game } from "./game.ts";
import * as screens from "./screens.ts";

// ---------------------------------------------------------------- settings

const SETTINGS_VERSION = 3;
const MAX_PLAYERS = 12;
const MAX_GLASSES = 12;

/** Comma-separated names, cut to what the ASCII fonts can draw. */
function names(value: unknown, max: number): string[] {
  if (typeof value !== "string") return [];
  const out: string[] = [];
  for (const raw of value.split(",")) {
    const name = raw.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 50).trim();
    if (name) out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
}

let playerNames: string[] = [];
let glassNames: string[] = [];
let defaultPlayers = 4;
let defaultGlasses = 5;
/** The tasting countdown of each glass; 0 when the settings turn the timer off. */
let tasteMs = 5 * 60_000;
const TASTE_STEP_MS = 30_000;
/** The timer stays within 99 minutes either way, so it always fits on the screen. */
const TASTE_MAX_MS = 99 * 60_000;

/**
 * The tasting of the current glass is on: its timer runs, past zero too. The timer is only a guide: at zero it beeps
 * and counts on, and the tasting ends when someone presses OK.
 */
function tasting(): boolean {
  return game.tasteEnd !== undefined;
}

/** A glass begins: its tasting timer first, when there is one. */
function beginGlass() {
  game.tasteEnd = undefined;
  game.tasteBeeped = false;
  if (game.phase !== "pick" || tasteMs <= 0) return;
  game.phase = "taste";
  game.tasteEnd = Date.now() + tasteMs;
}

const playerName = (p: number) => playerNames[p] ?? `P${p + 1}`;
/** Whether a host shuffles alone and sees the drinks; otherwise two people shuffle and everyone plays. */
let hostPours = false;

const letter = (b: number) => String.fromCharCode(65 + b);
/** The bottle in a glass: its name if the settings have one, else its letter. */
const bottleName = (b: number) => glassNames[b] ?? `BOTTLE ${letter(b)}`;
/** A bottle as it is labelled before the shuffle: its name, or the letter the shuffler marks it with. */
const bottleLabel = (b: number) => glassNames[b] ?? letter(b);
const codeOf = (b: number) => CODES[game.codes?.[b] ?? b] ?? letter(b);
const glassName = (i: number) => (game.pour ? bottleName(game.pour[i] ?? i) : (glassNames[i] ?? `GLASS ${i + 1}`));

/**
 * The stages of the shuffle. A host: the rules, then the list drink -> glass, then done. Two people: the rules for the
 * first, the list drink -> code word (the first hides each bottle and writes its word), the rules for the second, the
 * list code word -> glass, done. Neither of the two knows which drink is in which glass.
 */
function shuffleSteps(): screens.ShuffleStep[] {
  const n = game.glasses;
  const pour = game.pour ?? [];
  const cursor = game.pourCursor ?? 0;
  const steps: screens.ShuffleStep[] = [{ kind: "intro", host: hostPours, named: glassNames.length > 0 }];
  if (!hostPours) {
    const rows: [string, string][] = [];
    for (let b = 0; b < n; b++) rows.push([bottleLabel(b), codeOf(b)]);
    steps.push({ kind: "list", who: "SHUFFLER #1", head: glassNames.length > 0 ? "SHUFFLER #1: DRINK -> WORD" : "SHUFFLER #1: BOTTLE -> WORD", rows, cursor });
    steps.push({ kind: "handover" });
  }
  const rows: [string, string][] = [];
  for (let i = 0; i < n; i++) {
    const b = pour[i] ?? i;
    rows.push([hostPours ? bottleLabel(b) : codeOf(b), hostPours ? `GLASS ${i + 1}` : String(i + 1)]);
  }
  steps.push({ kind: "list", who: hostPours ? "HOST" : "SHUFFLER #2", head: hostPours ? "HOST: DRINK -> GLASS" : "SHUFFLER #2: WORD -> NUMBER", rows, cursor });
  steps.push({ kind: "done" });
  return steps;
}

function shuffleStep(): screens.ShuffleStep {
  const steps = shuffleSteps();
  return steps[Math.min(steps.length - 1, Math.max(0, game.pourStep ?? 0))]!;
}

/** The shuffle is over: the tasting of the first glass begins. */
function endShuffle() {
  change(() => {
    game.phase = "pick";
    game.player = 0;
    game.pourStep = undefined;
    game.pourCursor = undefined;
    beginGlass();
  });
  chime();
}

/** A chime as each bottle comes up, the first one too. */
function chime() {
  playStock("shared/sounds/calendar_event_starts.snd").then(settled, (err) => report(err, "chime"));
}

// ---------------------------------------------------------------- state

const STORE_KEY = "game";

let game: Game = newGame(defaultPlayers, defaultGlasses);
/** Earlier states for undo (hold OK), newest last. */
let history: string[] = [];
let confirmingNew = false;
let stopped = false;
let unbindInput: BusyUnbind | undefined;

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(game));
  } catch (err) {
    report(err, "save");
  }
}

/** Every change that matters goes through here: it can be undone and survives a restart. */
function change(action: () => void) {
  history.push(JSON.stringify(game));
  if (history.length > 30) history.shift();
  action();
  save();
}

function undo() {
  const prev = history.pop();
  if (prev === undefined) return;
  game = restore(prev) ?? game;
  save();
}

function fresh() {
  game = newGame(playerNames.length || defaultPlayers, defaultGlasses);
  // Named players: their count is known, so setup starts at the glasses.
  if (playerNames.length > 0) game.phase = "glasses";
  history = [];
  save();
}

function report(err: unknown, context: string) {
  console.error(`${APP}: ${context}: ${err instanceof Error ? err.message : String(err)}`);
}

// ---------------------------------------------------------------- painting

let sent: Record<string, string> = {};
let held = false;
let ticker: ReturnType<typeof setInterval> | undefined;
let resendTimer: ReturnType<typeof setTimeout> | undefined;
/** When the reveal last named a glass: the fireworks run from then. */
let fireworksFrom = 0;
/** The last of the 3, 2, 1 seconds that ticked, so each ticks once. */
let lastTick = 0;

function front(): Element[] {
  if (confirmingNew) return screens.confirmNewScreen();
  switch (game.phase) {
    case "players":
      return screens.setupScreen("PLAYERS", game.players);
    case "glasses":
      return screens.setupScreen("GLASSES", game.glasses);
    case "pour":
      return screens.pourFront(shuffleStep());
    case "taste":
      return screens.tasteScreen(game, (game.tasteEnd ?? 0) - Date.now());
    case "pick":
    case "glassDone":
      return screens.pickScreen(game, playerName(game.player), allScored(game));
    case "rate":
    case "pass":
      return screens.rateScreen(game, playerName(game.player));
    case "reveal":
      return screens.revealScreen(game, glassName, Math.floor(Date.now() / 500) % 2 === 0, Date.now() - fireworksFrom);
    case "stats": {
      const list = facts(game, playerName, glassName);
      // After the last award comes ALL DONE, so the wheel and Start always show something new.
      return screens.factScreen(list[game.stat % (list.length + 1)]);
    }
  }
}

/** The winner's frame pulses; everything else changes on input alone. */
function animated(): boolean {
  if (confirmingNew) return false;
  // The last seconds tick: a paint every tenth of a second catches each of them.
  if (game.phase === "taste") return true;
  if (game.phase !== "reveal" || game.revealed === 0) return false;
  if (Date.now() - fireworksFrom < screens.FIREWORKS_MS) return true;
  const order = ranking(game);
  return order[order.length - game.revealed]?.place === 1;
}

function settled() {
  if (held) paint();
}

function failedDraw(err: unknown) {
  report(err, "draw");
  sent = {};
  if (resendTimer === undefined && !stopped) {
    resendTimer = setTimeout(() => {
      resendTimer = undefined;
      paint();
    }, 1000);
  }
}

function paint() {
  if (stopped) return;
  // 3, 2, 1: a tick on each of the last seconds.
  if (tasting()) {
    const left = Math.ceil(((game.tasteEnd ?? 0) - Date.now()) / 1000);
    if (left >= 1 && left <= 3 && left !== lastTick) {
      lastTick = left;
      playStock("shared/sounds/calendar_reminder_ends.snd").then(settled, (err) => report(err, "tick"));
    } else if (left > 3) lastTick = 0;
  }
  // Time is up: one beep, and the timer counts on past zero until someone moves on.
  if (tasting() && !game.tasteBeeped && (game.tasteEnd ?? 0) <= Date.now()) {
    game.tasteBeeped = true;
    save();
    playStock("shared/sounds/calendar_reminder_ends.snd").then(settled, (err) => report(err, "beep"));
  }

  const wantTicker = animated();
  if (wantTicker && ticker === undefined) ticker = setInterval(paint, 100);
  if (!wantTicker && ticker !== undefined) {
    clearInterval(ticker);
    ticker = undefined;
  }

  // The bar answers draws one at a time: keep only the newest frame while one is in flight.
  if (outstanding() > 0) {
    held = true;
    return;
  }
  held = false;

  let elements: Element[];
  try {
    elements = front().concat(game.phase === "pour" ? screens.pourBack(shuffleStep()) : screens.backScreen(game, playerName, glassName));
  } catch (err) {
    report(err, "render");
    return;
  }

  const changed: Element[] = [];
  const seen: Record<string, boolean> = {};
  for (const el of elements) {
    seen[el.id] = true;
    const json = JSON.stringify(el);
    if (sent[el.id] !== json) {
      sent[el.id] = json;
      changed.push(el);
    }
  }
  const stale: string[] = [];
  for (const id in sent) {
    if (!seen[id]) {
      stale.push(id);
      delete sent[id];
    }
  }
  if (changed.length > 0) displayDraw(changed).then(settled, failedDraw);
  if (stale.length > 0) displayClear(stale).then(settled, failedDraw);
}

// ---------------------------------------------------------------- input

function onWheel(delta: number) {
  switch (game.phase) {
    case "players":
      game.players = Math.min(MAX_PLAYERS, Math.max(1, game.players + delta));
      break;
    case "glasses":
      game.glasses = Math.min(MAX_GLASSES, Math.max(2, game.glasses + delta));
      break;
    case "taste": {
      const left = (game.tasteEnd ?? 0) - Date.now();
      let next = Math.max(-TASTE_MAX_MS, Math.min(TASTE_MAX_MS, left + delta * TASTE_STEP_MS));
      // Turning it down stops at zero; past zero, turning it up gives time back.
      if (delta < 0 && left > 0 && next < 0) next = 0;
      if (next > 0) game.tasteBeeped = false;
      game.tasteEnd = Date.now() + next;
      save();
      break;
    }
    case "pick":
      // The wheel walks round the players.
      game.player = (game.player + delta + game.players) % game.players;
      break;
    case "rate":
      // The first turn lands in the middle, so nobody starts from an extreme by accident.
      game.dial = game.dial === null ? Math.floor((MIN_SCORE + MAX_SCORE) / 2) : Math.min(MAX_SCORE, Math.max(MIN_SCORE - 1, game.dial + delta));
      break;
    case "stats": {
      const n = facts(game, playerName, glassName).length + 1;
      game.stat = (game.stat + delta + n) % n;
      break;
    }
    case "pour": {
      const step = shuffleStep();
      if (step.kind !== "list") return;
      game.pourCursor = Math.min(step.rows.length - 1, Math.max(0, (game.pourCursor ?? 0) + delta));
      break;
    }
    default:
      return;
  }
}

function onOk() {
  switch (game.phase) {
    case "players":
      change(() => (game.phase = "glasses"));
      break;
    case "glasses":
      change(() => {
        startRating(game);
        // Every game opens with the pouring, the bar's shuffle shown on the back only.
        shuffle(game);
      });
      break;
    case "pour":
      // Only the last page takes OK; the rest moves on with Start, as the pages say.
      if (shuffleStep().kind === "done") endShuffle();
      break;
    case "pick":
      // The player under the wheel votes (or votes again).
      change(() => {
        game.phase = "rate";
        game.dial = null;
      });
      break;
    case "rate":
      if (game.dial !== null) {
        const value = game.dial;
        change(() => commit(game, value));
      }
      // Nothing is stored until the wheel has been turned: a stray OK does not vote.
      break;
    case "pass":
      change(() => (game.phase = "rate"));
      break;
    case "reveal":
      change(() => {
        // Each place twice: its average and "???", then its name; then the place above.
        if (game.revealed === 0) game.revealed = 1;
        else if (!game.named) {
          game.named = true;
          fireworksFrom = Date.now();
        }
        else if (game.revealed < game.glasses) {
          game.revealed++;
          game.named = false;
        } else {
          game.phase = "stats";
          game.stat = 0;
        }
      });
      break;
    case "stats": {
      const n = facts(game, playerName, glassName).length + 1;
      game.stat = (game.stat + 1) % n;
      break;
    }
  }
}

function stop() {
  if (stopped) return;
  stopped = true;
  if (ticker !== undefined) clearInterval(ticker);
  if (resendTimer !== undefined) clearTimeout(resendTimer);
  ticker = undefined;
  resendTimer = undefined;
  const unbind = unbindInput;
  unbindInput = undefined;
  // Called from the input handler: unbinding the last handle there would end the app mid-callback.
  if (unbind !== undefined) setTimeout(unbind, 0);
}

function onInput(event: BusyInputEvent) {
  if (stopped) return;

  if (confirmingNew) {
    if (event.key === "ok" && event.action === "short") {
      confirmingNew = false;
      fresh();
    } else if ((event.key === "back" || event.key === "start") && event.action === "short") {
      confirmingNew = false;
    } else return;
    paint();
    return;
  }

  if (event.key === "encoder") onWheel(event.delta);
  else if (event.key === "back") {
    // The game is saved after every step, so leaving loses nothing.
    if (event.action === "short") stop();
    return;
  } else if (event.key === "ok" && event.action === "short") onOk();
  // Hold OK steps back: from a score to the list of players, from the list to the timer; elsewhere it undoes.
  else if (event.key === "ok" && event.action === "long") {
    if (game.phase === "rate") change(() => (game.phase = "pick"));
    else if (game.phase === "pick") {
      if (tasting()) change(() => (game.phase = "taste"));
    } else undo();
  }
  // Start during the tasting: on to the vote, the timer runs on behind.
  else if (event.key === "start" && event.action === "short" && game.phase === "taste") change(() => openPick(game));
  // Start once everyone has voted: the next glass, or the reveal after the last. Before that, while the
  // timer runs, Start goes back to it.
  else if (event.key === "start" && event.action === "short" && game.phase === "pick") {
    if (allScored(game)) {
      change(() => {
        nextGlass(game);
        beginGlass();
      });
      chime();
    }
    else if (tasting()) change(() => (game.phase = "taste"));
    else return;
  }
  // In the awards, Start turns to the next one, as OK does.
  else if (event.key === "start" && event.action === "short" && game.phase === "stats") onOk();
  // On the setup screens and in the reveal, Start does what OK does.
  else if (event.key === "start" && event.action === "short" && (game.phase === "players" || game.phase === "glasses" || game.phase === "reveal")) onOk();
  // Start while shuffling: the next stage, or the tasting after the last.
  else if (event.key === "start" && event.action === "short" && game.phase === "pour") {
    if (shuffleStep().kind === "done") endShuffle();
    else
      change(() => {
        game.pourStep = (game.pourStep ?? 0) + 1;
        game.pourCursor = 0;
      });
  }
  else if (event.key === "start" && event.action === "long") confirmingNew = true;
  else return;

  paint();
}

// ---------------------------------------------------------------- start

async function start() {
  const values = (await readSettings(SETTINGS_VERSION)) ?? {};
  playerNames = names(values["player_names"], MAX_PLAYERS);
  glassNames = names(values["glass_names"], MAX_GLASSES);
  defaultPlayers = clampInt(values["players"], 1, MAX_PLAYERS, 4);
  defaultGlasses = clampInt(values["glasses"], 2, MAX_GLASSES, 5);
  // With the drinks named, there are as many glasses as names.
  if (glassNames.length >= 2) defaultGlasses = glassNames.length;
  hostPours = values["pour_mode"] === "host";
  tasteMs = values["taste_timer"] === false ? 0 : clampInt(values["taste_minutes"], 1, 30, 5) * 60_000;
  if (stopped) return;

  let saved: Game | null = null;
  try {
    saved = restore(localStorage.getItem(STORE_KEY));
  } catch (err) {
    report(err, "load");
  }
  // A game still in setup takes the current settings (names may have changed since).
  if (saved && saved.phase !== "players" && saved.phase !== "glasses") game = saved;
  else fresh();
  paint();
}

function main(): void {
  unbindInput = listen("input", onInput);
  start().catch((err) => {
    report(err, "start");
    fresh();
    paint();
  });
}

main();
