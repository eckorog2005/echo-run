import { describe, expect, it } from 'vitest';
import {
  CARD_DELAY_TICKS,
  RESUME_STEP_TICKS,
  RESUME_TICKS,
  ROUND_TICKS,
} from '../../src/game/constants.ts';
import { dailySeed } from '../../src/game/daily.ts';
import type { Vec } from '../../src/game/model.ts';
import { rerun } from '../../src/game/replay.ts';
import { decodeRun } from '../../src/game/runCode.ts';
import { Session, type RunResult, type SessionEvent } from '../../src/game/session.ts';
import { memoryStore, type KeyValueStore } from '../../src/storage.ts';

const TODAY = '2026-10-03';
const STILL: Vec = { x: 0, y: 0 };

function session(store: KeyValueStore = memoryStore(), today = TODAY): Session {
  return new Session({ store, today: () => today, randomSeed: () => 42 });
}

/** Steers straight at the orb, using only what the session shows. */
function towardOrb(s: Session): Vec {
  const { player, orb } = s.scene();
  if (!player || !orb) return STILL;
  const dx = orb.x - player.x;
  const dy = orb.y - player.y;
  const len = Math.hypot(dx, dy);
  return len < 1 ? STILL : { x: dx / len, y: dy / len };
}

/** Ticks until an event of the given type appears; returns it and how many ticks it took. */
function tickUntil<T extends SessionEvent['type']>(
  s: Session,
  type: T,
  steer: (s: Session) => Vec = () => STILL,
  max = 10000,
): { event: Extract<SessionEvent, { type: T }>; ticks: number } {
  for (let i = 1; i <= max; i++) {
    const event = s.tick(steer(s)).find((e) => e.type === type);
    if (event) return { event: event as Extract<SessionEvent, { type: T }>, ticks: i };
  }
  throw new Error(`no ${type} event`);
}

/** Plays until death, then waits for the death card. */
function runToCard(s: Session, steer?: (s: Session) => Vec): RunResult {
  tickUntil(s, 'die', steer);
  return tickUntil(s, 'card').event.result;
}

describe('Session', () => {
  it('starts on the title screen showing the demo echoes', () => {
    const s = session();
    expect(s.screen).toBe('title');
    expect(s.scene().player).toBeNull();
    expect(s.scene().echoes.length).toBeGreaterThan(0);
  });

  it('counts the first daily run of the day and gives a share line (story 1)', () => {
    const store = memoryStore();
    const s = session(store);
    s.start('daily');
    expect(s.screen).toBe('play');
    expect(s.hud().mode).toBe(`Daily · ${TODAY}`);
    const result = runToCard(s);
    expect(result.outcome).toEqual({
      kind: 'counted',
      shareLine: `Echo Run ${TODAY} · 0 orbs · out of time`,
    });
    expect(result.cause).toEqual({ kind: 'time' });
    expect(s.titleInfo().daily).toEqual({ score: 0, erased: 0, cause: { kind: 'time' } });
  });

  it('treats later daily runs that day as practice and keeps the saved result (story 2)', () => {
    const store = memoryStore();
    const first = session(store);
    first.start('daily');
    runToCard(first);

    const s = session(store);
    s.start('daily');
    expect(s.hud().mode).toBe(`Daily · ${TODAY} · practice`);
    const result = runToCard(s, towardOrb);
    expect(result.score).toBeGreaterThan(0);
    expect(result.outcome).toEqual({ kind: 'practice' });
    expect(s.hud()).toMatchObject({ bestLabel: 'Today', best: '0' });
  });

  it("shows the day's saved score as soon as the counted attempt ends", () => {
    const s = session();
    s.start('daily');
    expect(s.hud()).toMatchObject({ bestLabel: 'Today', best: '–' });
    tickUntil(s, 'die');
    expect(s.hud().best).toBe('0');
    s.menu();
    expect(s.hud().best).toBe('0');
  });

  it("picks up a new day's empty record when returning to the menu after midnight", () => {
    const store = memoryStore();
    let today = TODAY;
    const s = new Session({ store, today: () => today, randomSeed: () => 42 });
    s.start('daily');
    runToCard(s);
    today = '2026-10-04';
    s.menu();
    expect(s.hud().best).toBe('–');
    expect(s.titleInfo()).toEqual({
      today: '2026-10-04',
      daily: null,
      shareLine: null,
      waiting: null,
    });
    s.start('daily');
    expect(s.hud()).toMatchObject({ mode: 'Daily · 2026-10-04', best: '–' });
    expect(runToCard(s).outcome.kind).toBe('counted');
  });

  it('does not read storage to build the HUD each frame', () => {
    const store = memoryStore();
    let reads = 0;
    const counting: KeyValueStore = {
      get: (k) => (reads++, store.get(k)),
      set: (k, v) => store.set(k, v),
    };
    const s = session(counting);
    s.start('daily');
    reads = 0;
    for (let i = 0; i < 100; i++) {
      s.tick(STILL);
      s.hud();
      s.scene();
    }
    expect(reads).toBe(0);
  });

  it('plays the same daily course every time that day', () => {
    const a = session();
    const b = session(memoryStore());
    a.start('daily');
    b.start('daily');
    expect(a.scene().orb).toEqual(b.scene().orb);
  });

  it('saves a new endless best that survives a reload (story 3)', () => {
    const store = memoryStore();
    const s = session(store);
    s.start('endless');
    expect(s.hud()).toMatchObject({ mode: 'Endless', bestLabel: 'Best', best: '0' });
    const result = runToCard(s, towardOrb);
    expect(result.score).toBeGreaterThan(0);
    expect(result.outcome).toEqual({ kind: 'newBest' });
    expect(result.best).toBe(result.score);

    const reloaded = session(store);
    reloaded.start('endless');
    expect(reloaded.hud().best).toBe(String(result.score));
    const worse = runToCard(reloaded);
    expect(worse.outcome).toEqual({ kind: 'plain' });
    expect(worse.best).toBe(result.score);
  });

  it('shows the death card a fixed number of ticks after dying', () => {
    const s = session();
    s.start('endless');
    const died = tickUntil(s, 'die');
    expect(died.ticks).toBe(ROUND_TICKS);
    expect(s.screen).toBe('dead');
    expect(tickUntil(s, 'card').ticks).toBe(CARD_DELAY_TICKS);
    for (let i = 0; i < 200; i++) expect(s.tick(STILL)).toEqual([]);
  });

  it('returns to the death card when the replay is skipped', () => {
    const s = session();
    s.start('endless');
    const result = runToCard(s, towardOrb);
    s.watchReplay();
    expect(s.screen).toBe('replay');
    s.tick(STILL);
    expect(s.scene().banner).toMatch(/^Replay · round 1 of \d+/);
    s.skipReplay();
    expect(s.screen).toBe('dead');
    expect(s.tick(STILL)).toEqual([{ type: 'card', result }]);
  });

  it('returns to the death card when the replay finishes', () => {
    const s = session();
    s.start('endless');
    const result = runToCard(s);
    s.watchReplay();
    expect(tickUntil(s, 'card').event.result).toEqual(result);
    expect(s.screen).toBe('dead');
  });

  it('highlights the echo that ended the run', () => {
    const s = session();
    s.start('endless');
    let result: RunResult | null = null;
    // Circle the orb before grabbing it so later echoes cross the route.
    for (let i = 0; i < 20000 && !result; i++) {
      const t = towardOrb(s);
      const ev = s.tick({ x: t.x + Math.sin(i / 9) * 0.6, y: t.y + Math.cos(i / 13) * 0.6 });
      result = ev.find((e) => e.type === 'card')?.result ?? null;
    }
    expect(result?.cause.kind).toBe('echo');
    const n = result?.cause.kind === 'echo' ? result.cause.n : -1;
    expect(s.scene().killerN).toBe(n);
  });

  it('ignores steering outside of play and goes back to the title on menu', () => {
    const s = session();
    expect(s.tick({ x: 1, y: 0 })).toEqual([]);
    s.start('endless');
    s.menu();
    expect(s.screen).toBe('title');
    expect(s.scene().player).toBeNull();
    expect(s.hud().score).toBe(0);
  });

  it('reports no round and no time left on the title screen', () => {
    const s = session();
    expect(s.hud()).toMatchObject({
      roundLabel: '',
      timeLeft: 0,
      secondsLeft: '0.0 s',
      timerLabel: '',
    });
    s.start('endless');
    s.menu();
    expect(s.hud()).toMatchObject({
      roundLabel: '',
      timeLeft: 0,
      secondsLeft: '0.0 s',
      timerLabel: '',
    });
  });

  it('reports the round and the time left during play, refilling the timer when an orb is collected', () => {
    const s = session();
    s.start('endless');
    expect(s.hud()).toMatchObject({ roundLabel: 'Round 1', timeLeft: 1, secondsLeft: '7.0 s' });
    for (let i = 0; i < ROUND_TICKS / 2; i++) s.tick(STILL);
    expect(s.hud().timeLeft).toBeCloseTo(0.5, 5);
    expect(s.hud().secondsLeft).toBe('3.5 s');
    for (let i = 0; i < 6; i++) s.tick(STILL);
    expect(s.hud().secondsLeft).toBe('3.4 s');

    tickUntil(s, 'collect', towardOrb);
    expect(s.hud()).toMatchObject({
      roundLabel: 'Round 2',
      timeLeft: 1,
      timerLabel: 'Round 2 · Endless',
    });
    s.tick(STILL);
    expect(s.hud().timeLeft).toBeCloseTo(1 - 1 / ROUND_TICKS, 5);
  });

  it('flags low time on the HUD and the scene at the same tick', () => {
    const s = session();
    expect(s.hud().lowTime).toBe(false);
    expect(s.scene().lowTime).toBe(false);
    s.start('endless');
    for (let i = 0; i < 294; i++) s.tick(STILL);
    expect(s.hud()).toMatchObject({ secondsLeft: '2.1 s', lowTime: false });
    expect(s.scene().lowTime).toBe(false);
    s.tick(STILL);
    expect(s.hud().lowTime).toBe(true);
    expect(s.scene().lowTime).toBe(true);
  });

  it('reports the final round with no time left once the run is over', () => {
    const s = session();
    s.start('endless');
    tickUntil(s, 'die');
    expect(s.hud()).toMatchObject({
      roundLabel: 'Round 1',
      timeLeft: 0,
      secondsLeft: '0.0 s',
      lowTime: false,
    });
    expect(s.scene().lowTime).toBe(false);
    s.tick(STILL);
    expect(s.hud()).toMatchObject({ roundLabel: 'Round 1', timeLeft: 0 });
  });

  it('reports the replayed round and its time left during a replay', () => {
    const s = session();
    s.start('endless');
    runToCard(s, towardOrb);
    s.watchReplay();
    s.tick(STILL);
    const first = s.hud();
    expect(first.roundLabel).toBe('Round 1');
    expect(first.timeLeft).toBeGreaterThan(0.9);
    expect(first.timeLeft).toBeLessThan(1);
    expect(first).toMatchObject({ secondsLeft: '7.0 s', lowTime: false });

    let reachedRound2 = false;
    for (let i = 0; i < ROUND_TICKS && s.screen === 'replay' && !reachedRound2; i++) {
      s.tick(STILL);
      reachedRound2 = s.hud().roundLabel === 'Round 2';
    }
    expect(reachedRound2).toBe(true);
    expect(s.hud().timeLeft).toBeGreaterThan(0.9);
  });

  it('labels the timer with the round and mode, leaving out the date so practice always shows', () => {
    const store = memoryStore();
    const s = session(store);
    s.start('daily');
    expect(s.hud().timerLabel).toBe('Round 1 · Daily');
    runToCard(s);
    s.start('daily');
    expect(s.hud().timerLabel).toBe('Round 1 · Daily · practice');
  });
});

describe('Session presses', () => {
  it("starts a Daily run from the title until today's counted attempt is done, and Endless after", () => {
    const s = session();
    expect(s.press('confirm')).toEqual({ start: 'daily' });
    s.start('daily');
    runToCard(s);
    s.menu();
    expect(s.press('confirm')).toEqual({ start: 'endless' });
  });

  it('runs again in the same mode from the death card, but only once the card is shown', () => {
    const s = session();
    s.start('endless');
    tickUntil(s, 'die');
    expect(s.press('confirm')).toBeNull();
    tickUntil(s, 'card');
    expect(s.press('confirm')).toEqual({ start: 'endless' });
  });

  it('does nothing on a skip outside the replay, or on any press during play', () => {
    const s = session();
    expect(s.press('skip')).toBeNull();
    s.start('endless');
    expect(s.press('confirm')).toBeNull();
    expect(s.press('skip')).toBeNull();
    runToCard(s);
    expect(s.press('skip')).toBeNull();
    expect(s.screen).toBe('dead');
  });

  it.each(['confirm', 'skip'] as const)(
    'skips the replay on a %s press and brings the death card back',
    (kind) => {
      const s = session();
      s.start('endless');
      const result = runToCard(s);
      s.watchReplay();
      s.tick(STILL);
      expect(s.press(kind)).toBe('skipped');
      expect(s.screen).toBe('dead');
      expect(s.tick(STILL)).toEqual([{ type: 'card', result }]);
    },
  );
});

describe('Session pad content', () => {
  it('shows the joystick on the title and during play, nothing on the death screen, and a skip prompt in the replay', () => {
    const s = session();
    expect(s.scene().pad).toEqual({ kind: 'steer' });
    s.start('endless');
    expect(s.scene().pad).toEqual({ kind: 'steer' });
    runToCard(s);
    expect(s.scene().pad).toBeNull();
    s.watchReplay();
    s.tick(STILL);
    expect(s.scene().pad).toEqual({ kind: 'prompt', label: 'tap to skip' });
    expect(s.scene().banner).toMatch(/· tap to skip$/);
  });
});

describe('Session replay', () => {
  it('stays silent: a replay of a run that collected orbs emits only the death card', () => {
    const s = session();
    s.start('endless');
    expect(runToCard(s, towardOrb).score).toBeGreaterThan(0);
    s.watchReplay();
    const types = new Set<string>();
    for (let i = 0; i < 20000 && s.screen === 'replay'; i++)
      for (const e of s.tick(STILL)) types.add(e.type);
    for (let i = 0; i < 5; i++) for (const e of s.tick(STILL)) types.add(e.type);
    expect([...types]).toEqual(['card']);
  });
});

describe('Session daily claim', () => {
  it('uses up the counted attempt when a daily run is left partway, keeping the orbs reached', () => {
    const store = memoryStore();
    const s = session(store);
    s.start('daily');
    tickUntil(s, 'collect', towardOrb);
    for (let i = 0; i < 10; i++) s.tick(STILL);

    const reloaded = session(store);
    expect(reloaded.titleInfo()).toEqual({
      today: TODAY,
      daily: { score: 1, erased: 0, cause: { kind: 'left' } },
      shareLine: `Echo Run ${TODAY} · 1 orb · left mid-run`,
      waiting: null,
    });
    expect(reloaded.press('confirm')).toEqual({ start: 'endless' });
    reloaded.start('daily');
    expect(reloaded.hud().mode).toBe(`Daily · ${TODAY} · practice`);
  });

  it('counts a daily run left before any orb as no orbs', () => {
    const store = memoryStore();
    session(store).start('daily');
    expect(session(store).titleInfo().daily).toEqual({
      score: 0,
      erased: 0,
      cause: { kind: 'left' },
    });
  });

  it('replaces the left mark with how the counted attempt really ended', () => {
    const store = memoryStore();
    const s = session(store);
    s.start('daily');
    const result = runToCard(s, towardOrb);
    expect(result.outcome.kind).toBe('counted');
    expect(session(store).titleInfo().daily).toEqual({
      score: result.score,
      erased: result.erased,
      cause: result.cause,
    });
  });
});

describe('Session pause', () => {
  it('freezes the run until a press, then counts down 3-2-1 before play resumes', () => {
    const s = session();
    s.start('endless');
    for (let i = 0; i < 60; i++) s.tick(STILL);
    expect(s.pause()).toBe(true);
    const frozen = s.hud();
    for (let i = 0; i < 600; i++) expect(s.tick({ x: 1, y: 0 })).toEqual([]);
    expect(s.hud()).toEqual(frozen);
    expect(s.scene()).toMatchObject({
      banner: 'Paused · tap to resume',
      bannerAlpha: 1,
      pad: { kind: 'prompt', label: 'tap to resume' },
    });

    expect(s.press('skip')).toBe('resumed');
    const shown: string[] = [];
    for (let i = 0; i < RESUME_TICKS; i++) {
      shown.push(s.scene().banner ?? '');
      expect(s.scene().pad).toEqual({ kind: 'steer' });
      s.tick({ x: 1, y: 0 });
    }
    expect([...new Set(shown)]).toEqual(['3', '2', '1']);
    expect(shown.filter((b) => b === '2')).toHaveLength(RESUME_STEP_TICKS);
    expect(s.hud()).toEqual(frozen);

    s.tick(STILL);
    expect(s.hud().timeLeft).toBeLessThan(frozen.timeLeft);
    expect(s.scene().banner).not.toMatch(/Paused|^\d$/);
  });

  it('runs out of time after the same number of played ticks, however long it was paused', () => {
    const s = session();
    s.start('endless');
    for (let i = 0; i < 100; i++) s.tick(STILL);
    s.pause();
    for (let i = 0; i < 1000; i++) s.tick(STILL);
    s.press('confirm');
    for (let i = 0; i < RESUME_TICKS; i++) s.tick(STILL);
    expect(tickUntil(s, 'die').ticks).toBe(ROUND_TICKS - 100);
  });

  it('ignores presses during the countdown, and pausing again holds it', () => {
    const s = session();
    s.start('endless');
    s.pause();
    expect(s.pause()).toBe(false);
    s.press('confirm');
    s.tick(STILL);
    expect(s.press('confirm')).toBeNull();
    expect(s.pause()).toBe(true);
    expect(s.scene().banner).toBe('Paused · tap to resume');
  });

  it('only pauses a run in play', () => {
    const s = session();
    expect(s.pause()).toBe(false);
    s.start('endless');
    tickUntil(s, 'die');
    expect(s.pause()).toBe(false);
    tickUntil(s, 'card');
    s.watchReplay();
    expect(s.pause()).toBe(false);
  });

  it('starts the next run unpaused', () => {
    const s = session();
    s.start('endless');
    s.pause();
    s.start('endless');
    s.tick(STILL);
    expect(s.hud().timeLeft).toBeLessThan(1);
  });

  it('reproduces a paused run from its run code', () => {
    const s = session();
    s.start('endless');
    tickUntil(s, 'collect', towardOrb);
    s.pause();
    for (let i = 0; i < 300; i++) s.tick(STILL);
    s.press('confirm');
    const result = runToCard(s, towardOrb);
    const log = decodeRun(result.runCode);
    if (!log) throw new Error('unreadable run code');
    const replayed = rerun(log.seed, log.inputs);
    expect({ score: replayed.score, cause: replayed.cause }).toEqual({
      score: result.score,
      cause: result.cause,
    });
  });
});

describe('Session shared replays', () => {
  function playedEndless(): RunResult {
    const s = session();
    s.start('endless');
    return runToCard(s, towardOrb);
  }

  it('packs every finished run into a run code with its seed and daily date', () => {
    const endless = playedEndless();
    expect(decodeRun(endless.runCode)).toMatchObject({ seed: 42, day: null });

    const s = session();
    s.start('daily');
    const daily = runToCard(s);
    expect(decodeRun(daily.runCode)).toMatchObject({ seed: dailySeed(TODAY), day: TODAY });
  });

  it('plays a shared run back, then returns to the title', () => {
    const result = playedEndless();
    const s = session();
    expect(s.openShared(result.runCode)).toBe('watching');
    expect(s.screen).toBe('replay');
    expect(s.waitingReplay()).toBeNull();
    s.tick(STILL);
    expect(s.scene().banner).toMatch(/^Shared replay · round 1 of \d+ · tap to skip$/);
    expect(s.hud()).toMatchObject({
      score: result.score,
      mode: 'Shared replay · Endless',
      timerLabel: 'Round 1 · Shared endless',
    });
    const menu = tickUntil(s, 'menu');
    expect(menu.event).toEqual({ type: 'menu' });
    expect(s.screen).toBe('title');
    expect(s.tick(STILL)).toEqual([]);
  });

  it('goes to the title on the tick after a shared replay is skipped', () => {
    const s = session();
    s.openShared(playedEndless().runCode);
    s.tick(STILL);
    expect(s.press('skip')).toBe('skipped');
    expect(s.screen).toBe('title');
    expect(s.tick(STILL)).toEqual([{ type: 'menu' }]);
  });

  it("labels a shared daily with its date and leaves the viewer's own daily alone", () => {
    const store = memoryStore();
    const player = session(memoryStore(), '2026-10-01');
    player.start('daily');
    const code = runToCard(player).runCode;

    const viewer = session(store);
    expect(viewer.openShared(code)).toBe('watching');
    expect(viewer.hud().mode).toBe('Shared replay · Daily · 2026-10-01');
    tickUntil(viewer, 'menu');
    expect(viewer.titleInfo().daily).toBeNull();
    expect(store.get(`echo-daily:${TODAY}`)).toBeNull();
  });

  it('stays on the title for a code it cannot read', () => {
    const s = session();
    expect(s.openShared('not a code')).toBeNull();
    expect(s.screen).toBe('title');
    expect(s.waitingReplay()).toBeNull();
    expect(s.watchShared()).toBe(false);
  });
});

describe('Session play-first prompt', () => {
  function todaysDailyCode(): string {
    const player = session();
    player.start('daily');
    return runToCard(player, towardOrb).runCode;
  }

  it("keeps a link to today's daily waiting while the viewer's counted attempt is unplayed", () => {
    const s = session();
    expect(s.openShared(todaysDailyCode())).toBe('waiting');
    expect(s.screen).toBe('title');
    expect(s.titleInfo().waiting).toEqual({ day: TODAY, isToday: true, spoils: true });
    expect(s.press('confirm')).toEqual({ start: 'daily' });
  });

  it('offers the waiting replay, no longer a spoiler, once the counted attempt is done', () => {
    const s = session();
    s.openShared(todaysDailyCode());
    s.start('daily');
    runToCard(s);
    expect(s.waitingReplay()).toEqual({ day: TODAY, isToday: true, spoils: false });
    s.menu();
    expect(s.titleInfo().waiting?.spoils).toBe(false);

    expect(s.watchShared()).toBe(true);
    expect(s.screen).toBe('replay');
    expect(s.hud().mode).toBe(`Shared replay · Daily · ${TODAY}`);
    tickUntil(s, 'menu');
    expect(s.waitingReplay()).toBeNull();
    expect(s.titleInfo().waiting).toBeNull();
  });

  it('plays it anyway when asked, without touching the counted attempt', () => {
    const store = memoryStore();
    const s = session(store);
    s.openShared(todaysDailyCode());
    expect(s.watchShared()).toBe(true);
    expect(s.screen).toBe('replay');
    tickUntil(s, 'menu');
    expect(s.titleInfo().daily).toBeNull();
    expect(store.get(`echo-daily:${TODAY}`)).toBeNull();
  });

  it("plays straight away when the viewer has already used today's attempt", () => {
    const store = memoryStore();
    const s = session(store);
    s.start('daily');
    runToCard(s);
    s.menu();
    expect(s.openShared(todaysDailyCode())).toBe('watching');
  });
});
