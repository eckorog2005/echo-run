import { describe, expect, it } from 'vitest';
import { INPUT_SCALE } from '../../src/game/constants.ts';
import { dailySeed } from '../../src/game/daily.ts';
import type { GameState, Vec } from '../../src/game/model.ts';
import { mulberry32 } from '../../src/game/rng.ts';
import { RUN_CODE_VERSION, decodeRun, encodeRun } from '../../src/game/runCode.ts';
import { createGame, step } from '../../src/game/sim.ts';

function towardOrb(s: GameState): Vec {
  const dx = s.orb.x - s.player.x;
  const dy = s.orb.y - s.player.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function playedRun(seed: number, steer: (s: GameState, i: number) => Vec): GameState {
  const game = createGame(seed);
  for (let i = 0; !game.over && i < 20000; i++) step(game, steer(game, i));
  return game;
}

/** A thumb on the joystick: drifts toward a point near the rim with a little jitter every tick. */
function thumbRun(seed: number): GameState {
  const rnd = mulberry32(seed);
  const knob = { x: 0, y: 0 };
  return playedRun(seed, (s, i) => {
    const a = Math.atan2(s.orb.y - s.player.y, s.orb.x - s.player.x) + Math.sin(i / 23) * 0.5;
    knob.x += (Math.cos(a) * 1.1 - knob.x) * 0.15 + (rnd() - 0.5) * 0.025;
    knob.y += (Math.sin(a) * 1.1 - knob.y) * 0.15 + (rnd() - 0.5) * 0.025;
    const len = Math.hypot(knob.x, knob.y) || 1;
    const m = Math.min(1, len) / len;
    return { x: knob.x * m, y: knob.y * m };
  });
}

const bytesOf = (code: string): Buffer => Buffer.from(code, 'base64url');
const codeOf = (bytes: Buffer): string => bytes.toString('base64url');

describe('run codes', () => {
  it('round-trips an endless run', () => {
    const game = playedRun(1234, towardOrb);
    const code = encodeRun({ seed: game.seed, day: null, inputs: game.inputs });
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeRun(code)).toEqual({ seed: 1234, day: null, inputs: game.inputs });
  });

  it('round-trips a daily run with its date', () => {
    const seed = dailySeed('2026-12-21');
    const game = playedRun(seed, (s, i) => {
      const t = towardOrb(s);
      return { x: t.x + Math.sin(i / 9) * 0.6, y: t.y + Math.cos(i / 13) * 0.6 };
    });
    const log = { seed, day: '2026-12-21', inputs: game.inputs };
    expect(decodeRun(encodeRun(log))).toEqual(log);
  });

  it('round-trips the extremes of the input grid and long runs of one input', () => {
    const inputs = [
      ...Array.from({ length: 300 }, () => [INPUT_SCALE, -INPUT_SCALE]).flat(),
      0,
      0,
      -INPUT_SCALE,
      INPUT_SCALE,
      INPUT_SCALE,
      -INPUT_SCALE,
      ...Array.from({ length: 20000 }, () => [5, -6]).flat(),
    ];
    const log = { seed: 0xffffffff, day: null, inputs };
    expect(decodeRun(encodeRun(log))).toEqual(log);
  });

  it('round-trips random input logs', () => {
    const rnd = mulberry32(3);
    for (let t = 0; t < 300; t++) {
      const length = Math.floor(rnd() * 400) * 2;
      const busy = rnd();
      let x = 0;
      const inputs = Array.from({ length }, () => {
        if (rnd() < busy) x = Math.round(rnd() * 2 * INPUT_SCALE - INPUT_SCALE) + 0;
        return x;
      });
      const log = { seed: t, day: null, inputs };
      expect(decodeRun(encodeRun(log))).toEqual(log);
    }
  });

  it('keeps held steering short', () => {
    const game = playedRun(77, () => ({ x: 0, y: 0 }));
    expect(game.inputs.length).toBe(840);
    expect(encodeRun({ seed: 77, day: null, inputs: game.inputs }).length).toBeLessThan(40);
  });

  it('keeps thumb steering to well under 100 characters a second', () => {
    const game = thumbRun(5);
    const seconds = game.inputs.length / 2 / 60;
    expect(seconds).toBeGreaterThan(5);
    const code = encodeRun({ seed: game.seed, day: null, inputs: game.inputs });
    expect(code.length / seconds).toBeLessThan(80);
  });

  it('writes standard unpadded base64url, starting with the version and seed', () => {
    const code = encodeRun({ seed: 0xdeadbeef, day: null, inputs: [1, -1, 1, -1, 2, 3] });
    expect(codeOf(bytesOf(code))).toBe(code);
    expect([...bytesOf(code).subarray(0, 5)]).toEqual([RUN_CODE_VERSION, 0xde, 0xad, 0xbe, 0xef]);
  });

  it.each([
    ['an empty code', ''],
    ['characters outside base64url', 'AAAA+/AAAAAA'],
    ['a truncated header', 'AQAAAA'],
  ])('rejects %s', (_name, code) => {
    expect(decodeRun(code)).toBeNull();
  });

  it('rejects a code from another version', () => {
    const bytes = bytesOf(encodeRun({ seed: 1, day: null, inputs: [1, 2] }));
    bytes[0] = RUN_CODE_VERSION + 1;
    expect(decodeRun(codeOf(bytes))).toBeNull();
  });

  it('rejects a daily date that does not match the seed', () => {
    expect(decodeRun(encodeRun({ seed: 99, day: '2026-12-21', inputs: [] }))).toBeNull();
  });

  it('rejects inputs off the grid', () => {
    expect(decodeRun(encodeRun({ seed: 1, day: null, inputs: [-128, 0] }))).toBeNull();
  });

  it('rejects a code cut short or with a character changed', () => {
    const game = thumbRun(9);
    const code = encodeRun({ seed: game.seed, day: null, inputs: game.inputs });
    for (const cut of [1, 3, 10, Math.floor(code.length / 2)]) {
      expect(decodeRun(code.slice(0, -cut))).toBeNull();
    }
    for (const at of [20, Math.floor(code.length / 2), code.length - 8]) {
      const swapped = code[at] === 'A' ? 'B' : 'A';
      expect(decodeRun(code.slice(0, at) + swapped + code.slice(at + 1))).toBeNull();
    }
  });
});
