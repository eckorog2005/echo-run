import {
  CARD_DELAY_TICKS,
  ERASER_BANNER_TICKS,
  GRACE_TICKS,
  LOW_TIME_LEFT,
  REPLAY_SPEED,
  RESUME_STEP_TICKS,
  RESUME_TICKS,
  ROUND_TICKS,
  TICK,
  WORLD_H,
  WORLD_W,
} from './constants.ts';
import { claimDaily, dailySeed, loadDaily, saveDaily, type DailyRecord } from './daily.ts';
import type { DeathCause, Echo, GameState, StepEvent, Vec } from './model.ts';
import { Replay, rerun } from './replay.ts';
import { decodeRun, encodeRun, type RunLog } from './runCode.ts';
import type { PadContent, Scene } from './scene.ts';
import { shareText } from './share.ts';
import { advanceEchoes, createGame, idle, step } from './sim.ts';
import type { KeyValueStore } from '../storage.ts';

export type Screen = 'title' | 'play' | 'dead' | 'replay';
export type Mode = 'daily' | 'endless';

/** What a finished run meant for the player's records. */
export type Outcome =
  | { kind: 'counted'; shareLine: string }
  | { kind: 'practice' }
  | { kind: 'newBest' }
  | { kind: 'plain' };

/** Everything the death card shows about a finished run. */
export interface RunResult {
  mode: Mode;
  outcome: Outcome;
  cause: DeathCause;
  score: number;
  erased: number;
  /** Endless best after this run. */
  best: number;
  /** The run packed for a replay link; see runCode.ts. */
  runCode: string;
}

/** `menu` asks for the title card, after a shared replay ends. */
export type SessionEvent = StepEvent | { type: 'card'; result: RunResult } | { type: 'menu' };

/** Confirm is Space or Enter; skip is Escape or a tap on the stage. */
export type Press = 'confirm' | 'skip';

/** What a press did: skipped the replay, started the countdown out of a pause, asks for a run to start, or nothing. */
export type PressResult = 'skipped' | 'resumed' | { start: Mode } | null;

export interface Hud {
  score: number;
  echoes: number;
  bestLabel: string;
  best: string;
  /** Mode chip text; empty on the title screen. */
  mode: string;
  /** "Round N" for the live run or replay; empty on the title screen. */
  roundLabel: string;
  /** Fraction of the round timer left, 0..1; 0 when no round is running. */
  timeLeft: number;
  /** Seconds left in the round, one decimal, e.g. "4.2 s". */
  secondsLeft: string;
  /** Under LOW_TIME_LEFT of a running round is left; false when no round is running. */
  lowTime: boolean;
  /** Round and mode for the phone timer row; drops the date so "practice" is never truncated. Empty on the title screen. */
  timerLabel: string;
}

/** A replay link that was opened but not watched yet. */
export interface WaitingReplay {
  /** The daily date it was played on, or null for an endless run. */
  day: string | null;
  isToday: boolean;
  /** Watching it now would show today's course before the counted attempt. */
  spoils: boolean;
}

/** What opening a replay link did: started the replay, kept it waiting, or nothing (an unreadable code). */
export type OpenShared = 'watching' | 'waiting' | null;

export interface TitleInfo {
  today: string;
  daily: DailyRecord | null;
  shareLine: string | null;
  waiting: WaitingReplay | null;
}

export interface SessionDeps {
  store: KeyValueStore;
  /** Today's local date key, YYYY-MM-DD. */
  today: () => string;
  /** A fresh 32-bit seed for an endless run. */
  randomSeed: () => number;
}

const BEST_KEY = 'echo-best-endless';
const SKIP_PROMPT = 'tap to skip';
const STEER: PadContent = { kind: 'steer' };
const SKIP_PAD: PadContent = { kind: 'prompt', label: SKIP_PROMPT };
const RESUME_PAD: PadContent = { kind: 'prompt', label: 'tap to resume' };
const TRAIL_LENGTH = 14;
const EMPTY: number[] = [];

function timeLeft(g: GameState): number {
  return Math.max(0, 1 - g.roundTick / ROUND_TICKS);
}

function isLowTime(left: number): boolean {
  return left < LOW_TIME_LEFT;
}

/** A few looping figure-eight echoes behind the title menu. */
function demoEchoes(): Echo[] {
  const specs: [number, number, number, number, number][] = [
    [3, 2, 300, 210, 0],
    [2, 3, 360, 250, 1.3],
    [1, 2, 220, 280, 2.1],
    [4, 3, 400, 180, 0.6],
  ];
  return specs.map(([a, b, rx, ry, ph], k) => {
    const len = 420 + k * 60;
    const path = new Float32Array(len * 2);
    for (let i = 0; i < len; i++) {
      const t = (i / len) * Math.PI * 2;
      path[i * 2] = WORLD_W / 2 + Math.sin(a * t + ph) * rx;
      path[i * 2 + 1] = WORLD_H / 2 + Math.sin(b * t) * ry;
    }
    return { n: k + 1, path, x: 0, y: 0, live: true };
  });
}

/**
 * The run lifecycle: title, play, death card, and replay. Owns the daily
 * counted-attempt and endless-best rules and builds the Scene for every screen.
 * Free of DOM, audio, and wall-clock time: drive it with tick() at 60 Hz.
 */
export class Session {
  private _screen: Screen = 'title';
  private mode: Mode = 'endless';
  private today = '';
  private daily: DailyRecord | null = null;
  private practice = false;
  private game: GameState | null = null;
  private replay: Replay | null = null;
  private result: RunResult | null = null;
  private trail: Vec[] = [];
  /** Ticks until the death card is due; null once it has been shown. */
  private cardIn: number | null = null;
  private endlessBest: number;
  /** Set while a run is paused: resumeIn is null while waiting for a press, then the countdown's ticks left. */
  private paused: { resumeIn: number | null } | null = null;
  /** Set while watching a replay from a shared link: the daily date it was played on, or null for endless. */
  private shared: { day: string | null } | null = null;
  /** A replay link opened but not watched yet; kept across runs until it is watched. */
  private waiting: RunLog | null = null;
  private menuDue = false;
  private readonly demo = demoEchoes();
  private demoTick = 0;

  constructor(private readonly deps: SessionDeps) {
    this.refreshDaily();
    this.endlessBest = parseInt(deps.store.get(BEST_KEY) ?? '0', 10) || 0;
  }

  get screen(): Screen {
    return this._screen;
  }

  start(mode: Mode): void {
    this.mode = mode;
    this.refreshDaily();
    // Claimed as the run starts, so leaving or reloading partway still uses up the counted attempt.
    this.practice = mode === 'daily' && !claimDaily(this.deps.store, this.today);
    this.game = createGame(mode === 'daily' ? dailySeed(this.today) : this.deps.randomSeed());
    this.replay = null;
    this.result = null;
    this.trail = [];
    this.cardIn = null;
    this.paused = null;
    this.shared = null;
    this._screen = 'play';
  }

  /**
   * Pauses the run in play, or stops a resume countdown; returns whether it did. A press starts the
   * countdown, and play resumes when it ends.
   */
  pause(): boolean {
    if (this._screen !== 'play' || this.paused?.resumeIn === null) return false;
    this.paused = { resumeIn: null };
    return true;
  }

  /**
   * Opens a replay link. It plays straight away, unless it is today's daily and the player hasn't used
   * today's counted attempt: then it waits on the title card, so they can play the course unseen first.
   */
  openShared(code: string): OpenShared {
    const log = decodeRun(code);
    if (!log) return null;
    this.waiting = log;
    this.refreshDaily();
    if (this.waitingReplay()?.spoils) return 'waiting';
    this.watchShared();
    return 'watching';
  }

  /** The replay link waiting to be watched, if any. */
  waitingReplay(): WaitingReplay | null {
    if (!this.waiting) return null;
    const { day } = this.waiting;
    const isToday = day === this.today;
    return { day, isToday, spoils: isToday && this.daily === null };
  }

  /** Plays the waiting replay link, then returns to the title; false if none is waiting. */
  watchShared(): boolean {
    const log = this.waiting;
    if (!log) return false;
    this.waiting = null;
    this.mode = log.day ? 'daily' : 'endless';
    this.practice = false;
    this.shared = { day: log.day };
    this.game = rerun(log.seed, log.inputs);
    this.replay = new Replay(this.game);
    this.result = null;
    this.trail = [];
    this.cardIn = null;
    this.paused = null;
    this._screen = 'replay';
    return true;
  }

  /** Plays the finished run back; only valid on the dead screen. */
  watchReplay(): void {
    if (this._screen !== 'dead' || !this.game) return;
    this.replay = new Replay(this.game);
    this.trail = [];
    this._screen = 'replay';
  }

  /** Leaves the replay; the death card, or the title after a shared replay, comes back on the next tick. */
  skipReplay(): void {
    if (this._screen !== 'replay') return;
    this.replay = null;
    if (this.shared) {
      this.menu();
      this.menuDue = true;
      return;
    }
    this._screen = 'dead';
    this.cardIn = 0;
  }

  menu(): void {
    this._screen = 'title';
    this.game = null;
    this.replay = null;
    this.paused = null;
    this.shared = null;
    this.refreshDaily();
  }

  /**
   * Any press skips the replay, or starts the countdown out of a pause. Confirm runs the shown card's main
   * button: Daily run on the title until today's counted attempt is done, Endless after, and Run again on the
   * death card.
   */
  press(kind: Press): PressResult {
    if (this._screen === 'replay') {
      this.skipReplay();
      return 'skipped';
    }
    if (this.paused) {
      if (this.paused.resumeIn !== null) return null;
      this.paused.resumeIn = RESUME_TICKS;
      return 'resumed';
    }
    if (kind !== 'confirm') return null;
    if (this._screen === 'title') return { start: this.daily ? 'endless' : 'daily' };
    if (this._screen === 'dead' && this.result && this.cardIn === null) return { start: this.mode };
    return null;
  }

  private refreshDaily(): void {
    this.today = this.deps.today();
    this.daily = loadDaily(this.deps.store, this.today);
  }

  /** Advances one fixed tick. `input` only steers during play. */
  tick(input: Vec): SessionEvent[] {
    const events: SessionEvent[] = [];
    if (this._screen === 'play' && this.paused) {
      if (this.paused.resumeIn !== null && --this.paused.resumeIn <= 0) this.paused = null;
    } else if (this._screen === 'play' && this.game) {
      const g = this.game;
      events.push(...step(g, input));
      this.pushTrail(g.player);
      if (events.some((e) => e.type === 'collect')) this.trail = [];
      if (g.over) this.finish(g);
      else if (events.length && this.counted) this.saveDaily(g, { kind: 'left' });
    } else if (this._screen === 'dead' && this.game) {
      idle(this.game);
    } else if (this._screen === 'replay' && this.replay) {
      const r = this.replay;
      for (let i = 0; i < REPLAY_SPEED; i++) {
        if (r.advance().some((e) => e.type === 'collect')) this.trail = [];
        if (!r.state.over) this.pushTrail(r.state.player);
      }
      if (r.done) this.skipReplay();
    } else if (this._screen === 'title') {
      this.demoTick++;
      advanceEchoes(this.demo, this.demoTick, null);
      for (const e of this.demo) e.live = true;
    }

    if (this._screen === 'dead' && this.cardIn !== null && this.result && this.cardIn-- <= 0) {
      this.cardIn = null;
      events.push({ type: 'card', result: this.result });
    }
    if (this.menuDue) {
      this.menuDue = false;
      events.push({ type: 'menu' });
    }
    return events;
  }

  /** Whether the run in play is today's counted attempt. */
  private get counted(): boolean {
    return this.mode === 'daily' && !this.practice && !this.shared;
  }

  private saveDaily(g: GameState, cause: DailyRecord['cause']): DailyRecord {
    const rec: DailyRecord = { score: g.score, erased: g.erased, cause };
    saveDaily(this.deps.store, this.today, rec);
    return rec;
  }

  private pushTrail(p: Vec): void {
    this.trail.push({ ...p });
    if (this.trail.length > TRAIL_LENGTH) this.trail.shift();
  }

  /** Settles records for a run that just ended and schedules the death card. */
  private finish(g: GameState): void {
    const cause = g.cause ?? { kind: 'time' as const };
    let outcome: Outcome = { kind: 'plain' };
    if (this.mode === 'endless') {
      if (g.score > this.endlessBest) {
        this.endlessBest = g.score;
        this.deps.store.set(BEST_KEY, String(g.score));
        outcome = { kind: 'newBest' };
      }
    } else if (this.practice) {
      outcome = { kind: 'practice' };
    } else {
      this.daily = this.saveDaily(g, cause);
      outcome = { kind: 'counted', shareLine: shareText(this.today, this.daily) };
    }
    this.result = {
      mode: this.mode,
      outcome,
      cause,
      score: g.score,
      erased: g.erased,
      best: this.endlessBest,
      runCode: encodeRun({
        seed: g.seed,
        day: this.mode === 'daily' ? this.today : null,
        inputs: g.inputs,
      }),
    };
    this._screen = 'dead';
    this.cardIn = CARD_DELAY_TICKS;
  }

  hud(): Hud {
    const g = this._screen === 'title' ? null : this.game;
    const daily = this.mode === 'daily';
    const running =
      this._screen === 'replay' && this.replay
        ? this.replay.state
        : this._screen === 'play'
          ? g
          : null;
    const lastRun = running ?? g;
    const left = running ? timeLeft(running) : 0;
    const roundLabel = lastRun ? `Round ${lastRun.round + 1}` : '';
    const shared = this.shared;
    const modeName = shared
      ? `Shared ${daily ? 'daily' : 'endless'}`
      : daily
        ? `Daily${this.practice ? ' · practice' : ''}`
        : 'Endless';
    return {
      score: g ? g.score : 0,
      echoes: g ? g.echoes.length : 0,
      bestLabel: daily ? 'Today' : 'Best',
      best: daily ? (this.daily ? String(this.daily.score) : '–') : String(this.endlessBest),
      mode:
        this._screen === 'title'
          ? ''
          : shared
            ? `Shared replay · ${shared.day ? `Daily · ${shared.day}` : 'Endless'}`
            : daily
              ? `Daily · ${this.today}${this.practice ? ' · practice' : ''}`
              : 'Endless',
      roundLabel,
      timeLeft: left,
      secondsLeft: `${(left * ROUND_TICKS * TICK).toFixed(1)} s`,
      lowTime: running !== null && isLowTime(left),
      timerLabel: lastRun ? `${roundLabel} · ${modeName}` : '',
    };
  }

  titleInfo(): TitleInfo {
    const { today, daily } = this;
    return {
      today,
      daily,
      shareLine: daily ? shareText(today, daily) : null,
      waiting: this.waitingReplay(),
    };
  }

  scene(): Scene {
    if (this._screen === 'replay' && this.replay) {
      const r = this.replay.state;
      return {
        ...this.runScene(r, true),
        banner: `${this.shared ? 'Shared replay' : 'Replay'} · round ${this.replay.round + 1} of ${this.replay.rounds} · ${SKIP_PROMPT}`,
        bannerAlpha: 1,
        pad: SKIP_PAD,
      };
    }
    if (this.game && (this._screen === 'play' || this._screen === 'dead')) {
      const g = this.game;
      const playing = this._screen === 'play';
      if (playing && this.paused)
        return { ...this.runScene(g, true), ...this.pauseOverlay(this.paused) };
      const fadeTicks = g.eraser ? ERASER_BANNER_TICKS : GRACE_TICKS;
      return {
        ...this.runScene(g, playing),
        banner: g.eraser
          ? 'eraser up: grab it to delete your oldest echo'
          : `echo #${g.echoes.length} joins`,
        bannerAlpha: playing && g.echoes.length ? Math.max(0, 1 - g.roundTick / fadeTicks) : 0,
        pad: playing ? STEER : null,
      };
    }
    return {
      echoes: this.demo,
      route: EMPTY,
      routeLen: 0,
      player: null,
      trail: [],
      orb: null,
      eraser: null,
      timeLeft: 0,
      lowTime: false,
      killerN: null,
      numbered: false,
      banner: null,
      bannerAlpha: 0,
      pad: STEER,
    };
  }

  /** While paused: a prompt to tap, then the 3-2-1 countdown with the joystick back, so the thumb can settle. */
  private pauseOverlay(p: {
    resumeIn: number | null;
  }): Pick<Scene, 'banner' | 'bannerAlpha' | 'pad'> {
    if (p.resumeIn === null)
      return { banner: 'Paused · tap to resume', bannerAlpha: 1, pad: RESUME_PAD };
    return {
      banner: String(Math.ceil(p.resumeIn / RESUME_STEP_TICKS)),
      bannerAlpha: 1,
      pad: STEER,
    };
  }

  /** The parts of a play or replay frame that come straight from a GameState. */
  private runScene(
    g: GameState,
    showPlayer: boolean,
  ): Omit<Scene, 'banner' | 'bannerAlpha' | 'pad'> {
    const left = showPlayer ? timeLeft(g) : 0;
    return {
      echoes: g.echoes,
      route: showPlayer ? g.rec : EMPTY,
      routeLen: showPlayer ? g.rec.length : 0,
      player: showPlayer ? g.player : null,
      trail: showPlayer ? this.trail : [],
      orb: g.orb,
      eraser: g.eraser,
      timeLeft: left,
      lowTime: showPlayer && isLowTime(left),
      killerN: g.cause?.kind === 'echo' ? g.cause.n : null,
      numbered: true,
    };
  }
}
