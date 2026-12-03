import { RNG_ALGORITHM } from "@unbuilt/contracts";

export { RNG_ALGORITHM };

const TWO_32 = 4294967296;
const MUL_HI = 0x5851f42d;
const MUL_LO = 0x4c957f2d;

/**
 * PCG32 (XSH-RR, 64-bit state, 32-bit output), O'Neill's reference algorithm,
 * implemented with 32-bit halves so it needs no BigInt in the hot path.
 */
export class Pcg32 {
  private hi = 0;
  private lo = 0;
  private readonly incHi: number;
  private readonly incLo: number;

  constructor(stateHi: number, stateLo: number, seqHi: number, seqLo: number) {
    this.incHi = ((seqHi << 1) | (seqLo >>> 31)) >>> 0;
    this.incLo = ((seqLo << 1) | 1) >>> 0;
    this.advance();
    const lo = this.lo + (stateLo >>> 0);
    this.lo = lo >>> 0;
    this.hi = (this.hi + (stateHi >>> 0) + (lo >= TWO_32 ? 1 : 0)) >>> 0;
    this.advance();
  }

  private advance(): void {
    const aHi = this.hi;
    const aLo = this.lo;
    const a0 = aLo & 0xffff;
    const a1 = aLo >>> 16;
    const b0 = MUL_LO & 0xffff;
    const b1 = MUL_LO >>> 16;
    const mid = a0 * b1 + a1 * b0;
    const loFull = a0 * b0 + (mid % 65536) * 65536;
    const carry = Math.floor(loFull / TWO_32);
    const mulHi =
      a1 * b1 + Math.floor(mid / 65536) + carry + Math.imul(aHi, MUL_LO) + Math.imul(aLo, MUL_HI);
    const lo = (loFull >>> 0) + this.incLo;
    this.lo = lo >>> 0;
    this.hi = (mulHi + this.incHi + (lo >= TWO_32 ? 1 : 0)) >>> 0;
  }

  /** Next uniformly distributed unsigned 32-bit integer. */
  nextU32(): number {
    const oldHi = this.hi;
    const oldLo = this.lo;
    this.advance();
    const xHi = (oldHi >>> 18) ^ oldHi;
    const xLo = (((oldLo >>> 18) | (oldHi << 14)) ^ oldLo) >>> 0;
    const xorshifted = ((xLo >>> 27) | (xHi << 5)) >>> 0;
    const rot = oldHi >>> 27;
    return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
  }

  /** Uniform in the open interval (0, 1); consumes one 32-bit draw. */
  nextOpen01(): number {
    return (this.nextU32() + 0.5) / TWO_32;
  }
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/** FNV-1a 64-bit over the UTF-8 bytes of `text`. */
export function fnv1a64(text: string): bigint {
  let h = FNV_OFFSET;
  for (const byte of utf8(text)) {
    h ^= BigInt(byte);
    h = (h * FNV_PRIME) & MASK_64;
  }
  return h;
}

function* utf8(text: string): Generator<number> {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) yield cp;
    else if (cp < 0x800) {
      yield 0xc0 | (cp >> 6);
      yield 0x80 | (cp & 0x3f);
    } else if (cp < 0x10000) {
      yield 0xe0 | (cp >> 12);
      yield 0x80 | ((cp >> 6) & 0x3f);
      yield 0x80 | (cp & 0x3f);
    } else {
      yield 0xf0 | (cp >> 18);
      yield 0x80 | ((cp >> 12) & 0x3f);
      yield 0x80 | ((cp >> 6) & 0x3f);
      yield 0x80 | (cp & 0x3f);
    }
  }
}

function halves(h: bigint): [number, number] {
  return [Number(h >> 32n), Number(h & 0xffffffffn)];
}

/**
 * Independent stream for one (replication seed, object, purpose). Adding an
 * object or reordering the model never shifts another object's draws.
 */
export function substream(seed: number, objectId: string, purpose: string): Pcg32 {
  const key = `${RNG_ALGORITHM}|${seed}|${objectId}|${purpose}`;
  const [sHi, sLo] = halves(fnv1a64(`${key}|state`));
  const [qHi, qLo] = halves(fnv1a64(`${key}|stream`));
  return new Pcg32(sHi, sLo, qHi, qLo);
}
