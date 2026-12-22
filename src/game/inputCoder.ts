/**
 * Compresses an input log for replay links. Each axis is stored as its change from the previous tick, and
 * an adaptive binary range coder (the scheme LZMA uses) learns how those changes are distributed, so held
 * steering costs almost nothing and a thumb's small wobbles cost a few bits each.
 */

const TOP = 2 ** 24;
const PROB_BITS = 11;
const PROB_ONE = 1 << PROB_BITS;
const ADAPT_SHIFT = 5;
/** Changes are at most ±254 (from -127 to 127), so a magnitude has at most 8 significant bits. */
const MAX_BITS = 8;
const CONTEXTS = 4;

/** Learned odds for one axis. The context is the size of that axis's previous change. */
class AxisModel {
  readonly changed = new Uint16Array(CONTEXTS).fill(PROB_ONE / 2);
  readonly negative = new Uint16Array(CONTEXTS * 2).fill(PROB_ONE / 2);
  readonly length = new Uint16Array(MAX_BITS * CONTEXTS).fill(PROB_ONE / 2);
  readonly mantissa = new Uint16Array(MAX_BITS * MAX_BITS).fill(PROB_ONE / 2);
  last = 0;
  lastChange = 0;
  lastNonZero = 0;

  get context(): number {
    const a = Math.abs(this.lastChange);
    return a === 0 ? 0 : a === 1 ? 1 : a <= 3 ? 2 : 3;
  }

  get signContext(): number {
    return this.context * 2 + (this.lastNonZero < 0 ? 1 : 0);
  }

  record(change: number): void {
    this.last += change;
    this.lastChange = change;
    if (change !== 0) this.lastNonZero = change;
  }
}

function adapt(probs: Uint16Array, i: number, bit: number): void {
  const p = probs[i] ?? 0;
  probs[i] = bit === 0 ? p + ((PROB_ONE - p) >> ADAPT_SHIFT) : p - (p >> ADAPT_SHIFT);
}

class Encoder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private cacheSize = 1;
  readonly out: number[] = [];

  bit(probs: Uint16Array, i: number, bit: number): void {
    const bound = (this.range >>> PROB_BITS) * (probs[i] ?? 0);
    if (bit === 0) this.range = bound;
    else {
      this.low += bound;
      this.range -= bound;
    }
    adapt(probs, i, bit);
    while (this.range < TOP) {
      this.range *= 256;
      this.shiftLow();
    }
  }

  // `low` can exceed 32 bits by one carry bit, so it is kept as a plain number rather than with bitwise ops.
  private shiftLow(): void {
    if (this.low < 0xff000000 || this.low >= 2 ** 32) {
      const carry = this.low >= 2 ** 32 ? 1 : 0;
      let pending = this.cache;
      do {
        this.out.push((pending + carry) & 0xff);
        pending = 0xff;
      } while (--this.cacheSize !== 0);
      this.cache = Math.floor(this.low / TOP) & 0xff;
    }
    this.cacheSize++;
    this.low = (this.low % TOP) * 256;
  }

  finish(): number[] {
    for (let i = 0; i < 5; i++) this.shiftLow();
    return this.out;
  }
}

class Decoder {
  private range = 0xffffffff;
  private code = 0;

  constructor(
    private readonly bytes: readonly number[],
    private at: number,
  ) {
    for (let i = 0; i < 5; i++) this.code = this.code * 256 + this.next();
  }

  /** Whether the decoder has needed more bytes than the code holds, which means it was cut off. */
  get overrun(): boolean {
    return this.at > this.bytes.length;
  }

  private next(): number {
    return this.bytes[this.at++] ?? 0;
  }

  bit(probs: Uint16Array, i: number): number {
    const bound = (this.range >>> PROB_BITS) * (probs[i] ?? 0);
    let bit = 0;
    if (this.code < bound) this.range = bound;
    else {
      this.code -= bound;
      this.range -= bound;
      bit = 1;
    }
    adapt(probs, i, bit);
    while (this.range < TOP) {
      this.range *= 256;
      this.code = this.code * 256 + this.next();
    }
    return bit;
  }
}

/** Compresses a flat [x0, y0, x1, y1, ...] input log; decodeInputs needs its length back. */
export function encodeInputs(inputs: readonly number[]): number[] {
  const enc = new Encoder();
  const axes = [new AxisModel(), new AxisModel()];
  inputs.forEach((value, i) => {
    const m = axes[i & 1];
    if (!m) return;
    const change = value - m.last;
    const ctx = m.context;
    enc.bit(m.changed, ctx, change === 0 ? 0 : 1);
    if (change !== 0) {
      enc.bit(m.negative, m.signContext, change < 0 ? 1 : 0);
      const size = Math.abs(change);
      const top = 31 - Math.clz32(size);
      for (let k = 0; k < top; k++) enc.bit(m.length, k * CONTEXTS + ctx, 1);
      if (top < MAX_BITS - 1) enc.bit(m.length, top * CONTEXTS + ctx, 0);
      for (let k = top - 1; k >= 0; k--) enc.bit(m.mantissa, top * MAX_BITS + k, (size >> k) & 1);
    }
    m.record(change);
  });
  return enc.finish();
}

/** Reads `count` values written by encodeInputs from `bytes`, starting at `at`; null if the data runs out. */
export function decodeInputs(bytes: readonly number[], at: number, count: number): number[] | null {
  const dec = new Decoder(bytes, at);
  const axes = [new AxisModel(), new AxisModel()];
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const m = axes[i & 1];
    if (!m) return null;
    const ctx = m.context;
    let change = 0;
    if (dec.bit(m.changed, ctx)) {
      const negative = dec.bit(m.negative, m.signContext);
      let top = 0;
      while (top < MAX_BITS - 1 && dec.bit(m.length, top * CONTEXTS + ctx)) top++;
      let size = 1;
      for (let k = top - 1; k >= 0; k--)
        size = (size << 1) | dec.bit(m.mantissa, top * MAX_BITS + k);
      change = negative ? -size : size;
    }
    m.record(change);
    out.push(m.last);
  }
  return dec.overrun ? null : out;
}
