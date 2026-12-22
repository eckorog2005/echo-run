import { INPUT_SCALE } from './constants.ts';
import { dailySeed } from './daily.ts';
import { decodeInputs, encodeInputs } from './inputCoder.ts';

/**
 * Bump whenever `step`'s rules, course generation, the arena, or the input grid change: an old code would
 * replay to a different run (see docs/adr/0001-replay-by-resimulation.md).
 */
export const RUN_CODE_VERSION = 1;

/** Far longer than any run can last; guards against decoding absurd codes. */
const MAX_TICKS = 1_000_000;
const HEADER_BYTES = 9;

/** Everything needed to replay a run: its seed, the daily date it was played on (if any), and its input log. */
export interface RunLog {
  seed: number;
  /** YYYY-MM-DD for a daily run, null for endless. */
  day: string | null;
  /** Flat [x0, y0, x1, y1, ...] grid steps, as in GameState.inputs. */
  inputs: readonly number[];
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let k = 0; k < chars; k++) out += ALPHABET[(n >> (18 - k * 6)) & 63];
  }
  return out;
}

function fromBase64Url(code: string): number[] | null {
  const bytes: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const ch of code) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return bytes;
}

function dayNumber(day: string | null): number {
  return day ? parseInt(day.replaceAll('-', ''), 10) : 0;
}

function dayKey(n: number): string | null {
  if (n === 0) return null;
  const s = String(n);
  if (!/^\d{8}$/.test(s)) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

const pushU32 = (out: number[], n: number): void => {
  out.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
};

const readU32 = (b: readonly number[], at: number): number =>
  (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>>
  0;

function pushVarint(out: number[], n: number): void {
  for (let c = n; ; c = Math.floor(c / 0x80)) {
    if (c < 0x80) return void out.push(c);
    out.push((c & 0x7f) | 0x80);
  }
}

function readVarint(b: readonly number[], at: number): { value: number; next: number } | null {
  let value = 0;
  for (let i = at, scale = 1; i < at + 4; i++, scale *= 0x80) {
    const byte = b[i];
    if (byte === undefined) return null;
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return { value, next: i + 1 };
  }
  return null;
}

/** 16-bit FNV-1a over the inputs, so a link cut short or mangled in transit is rejected, not replayed wrongly. */
function checksum(inputs: readonly number[]): number {
  let h = 0x811c9dc5;
  for (const v of inputs) h = Math.imul(h ^ (v & 0xff), 0x01000193);
  return (h ^ (h >>> 16)) & 0xffff;
}

/**
 * Packs a run into a URL-safe string: version, seed, daily date, tick count, and a checksum, then the
 * compressed input log (see inputCoder.ts).
 */
export function encodeRun(log: RunLog): string {
  const out: number[] = [RUN_CODE_VERSION];
  pushU32(out, log.seed);
  pushU32(out, dayNumber(log.day));
  pushVarint(out, log.inputs.length / 2);
  const sum = checksum(log.inputs);
  out.push(sum >> 8, sum & 0xff);
  for (const byte of encodeInputs(log.inputs)) out.push(byte);
  return toBase64Url(out);
}

/**
 * Unpacks a code made by encodeRun; null if it is malformed, cut off, from another version, or claims a
 * false date.
 */
export function decodeRun(code: string): RunLog | null {
  const b = fromBase64Url(code);
  if (!b || b.length < HEADER_BYTES || b[0] !== RUN_CODE_VERSION) return null;
  const seed = readU32(b, 1);
  const dayN = readU32(b, 5);
  const day = dayKey(dayN);
  if (dayN !== 0 && (!day || dailySeed(day) !== seed)) return null;

  const ticks = readVarint(b, HEADER_BYTES);
  if (!ticks || ticks.value > MAX_TICKS) return null;
  const sum = ((b[ticks.next] ?? 0) << 8) | (b[ticks.next + 1] ?? 0);
  const inputs = decodeInputs(b, ticks.next + 2, ticks.value * 2);
  if (!inputs || inputs.some((v) => Math.abs(v) > INPUT_SCALE) || checksum(inputs) !== sum)
    return null;
  return { seed, day, inputs };
}
