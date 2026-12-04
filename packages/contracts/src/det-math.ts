/**
 * Transcendental functions that give the same bits on every JavaScript runtime.
 *
 * `Math.log`, `Math.exp` and friends are only required to be approximately
 * right, and V8 (Node, Electron), JavaScriptCore (Bun, Safari) and different
 * CPU builds of the same engine round differently in the last bit. These are
 * fdlibm's algorithms written with IEEE-754 `+ - * /` only, which every
 * runtime evaluates identically, so a seed reproduces the same run anywhere.
 * Simulation and statistics code imports these instead of `Math.*`
 * (enforced by scripts/check-layers.mjs).
 */

const buf = new Float64Array(1);
const words = new Int32Array(buf.buffer);
// Float64Array uses platform byte order; every supported platform is little-endian.
const LO = 0;
const HI = 1;

function highWord(x: number): number {
  buf[0] = x;
  return words[HI] as number;
}
function lowWord(x: number): number {
  buf[0] = x;
  return words[LO] as number;
}
function withHighWord(x: number, hi: number): number {
  buf[0] = x;
  words[HI] = hi;
  return buf[0];
}

/** The double with these IEEE-754 words (fdlibm lists its constants this way). */
function bits(hi: number, lo: number): number {
  words[HI] = hi | 0;
  words[LO] = lo | 0;
  return buf[0] as number;
}

const LN2_HI = bits(0x3fe62e42, 0xfee00000);
const LN2_LO = bits(0x3dea39ef, 0x35793c76);
const TWO54 = bits(0x43500000, 0);
const L1 = bits(0x3fe55555, 0x55555593);
const L2 = bits(0x3fd99999, 0x9997fa04);
const L3 = bits(0x3fd24924, 0x94229359);
const L4 = bits(0x3fcc71c5, 0x1d8e78af);
const L5 = bits(0x3fc74664, 0x96cb03de);
const L6 = bits(0x3fc39a09, 0xd078c69f);
const L7 = bits(0x3fc2f112, 0xdf3e5244);

/** Natural logarithm (fdlibm e_log.c). */
export function log(x: number): number {
  let hx = highWord(x);
  const lx = lowWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lx) === 0) return Number.NEGATIVE_INFINITY;
    if (hx < 0) return Number.NaN;
    k -= 54;
    x *= TWO54;
    hx = highWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  let i = (hx + 0x95f64) & 0x100000;
  x = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1.0;
  if ((0x000fffff & (2 + hx)) < 3) {
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
    const r = f * f * (0.5 - 0.3333333333333333 * f);
    return k === 0 ? f - r : k * LN2_HI - (r - k * LN2_LO - f);
  }
  const s = f / (2.0 + f);
  const z = s * s;
  i = hx - 0x6147a;
  const w = z * z;
  const j = 0x6b851 - hx;
  const t1 = w * (L2 + w * (L4 + w * L6));
  const t2 = z * (L1 + w * (L3 + w * (L5 + w * L7)));
  i |= j;
  const r = t2 + t1;
  if (i > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0
      ? f - (hfsq - s * (hfsq + r))
      : k * LN2_HI - (hfsq - (s * (hfsq + r) + k * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - r) : k * LN2_HI - (s * (f - r) - k * LN2_LO - f);
}

/** ln(1 + x), accurate for small x (fdlibm s_log1p.c). */
export function log1p(x: number): number {
  const hx = highWord(x);
  const ax = hx & 0x7fffffff;
  let k = 1;
  let f = 0;
  let hu = 0;
  let c = 0;
  if (hx < 0x3fda827a) {
    if (ax >= 0x3ff00000) return x === -1 ? Number.NEGATIVE_INFINITY : Number.NaN;
    if (ax < 0x3e200000) return ax < 0x3c900000 ? x : x - x * x * 0.5;
    if (hx > 0 || hx <= (0xbfd2bec4 | 0)) {
      k = 0;
      f = x;
      hu = 1;
    }
  }
  if (hx >= 0x7ff00000) return x + x;
  if (k !== 0) {
    let u: number;
    if (hx < 0x43400000) {
      u = 1.0 + x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = k > 0 ? 1.0 - (u - x) : x - (u - 1.0);
      c /= u;
    } else {
      u = x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = 0;
    }
    hu &= 0x000fffff;
    if (hu < 0x6a09e) {
      u = withHighWord(u, hu | 0x3ff00000);
    } else {
      k += 1;
      u = withHighWord(u, hu | 0x3fe00000);
      hu = (0x00100000 - hu) >> 2;
    }
    f = u - 1.0;
  }
  const hfsq = 0.5 * f * f;
  if (hu === 0) {
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + (c + k * LN2_LO);
    const r = hfsq * (1.0 - 0.6666666666666666 * f);
    return k === 0 ? f - r : k * LN2_HI - (r - (k * LN2_LO + c) - f);
  }
  const s = f / (2.0 + f);
  const z = s * s;
  const r = z * (L1 + z * (L2 + z * (L3 + z * (L4 + z * (L5 + z * (L6 + z * L7))))));
  return k === 0
    ? f - (hfsq - s * (hfsq + r))
    : k * LN2_HI - (hfsq - (s * (hfsq + r) + (k * LN2_LO + c)) - f);
}

const O_THRESHOLD = bits(0x40862e42, 0xfefa39ef);
const U_THRESHOLD = bits(0xc0874910, 0xd52d3051);
const INV_LN2 = bits(0x3ff71547, 0x652b82fe);
const TWOM1000 = bits(0x01700000, 0);
const P1 = bits(0x3fc55555, 0x5555553e);
const P2 = bits(0xbf66c16c, 0x16bebd93);
const P3 = bits(0x3f11566a, 0xaf25de2c);
const P4 = bits(0xbebbbd41, 0xc5d26bf1);
const P5 = bits(0x3e663769, 0x72bea4d0);

/** e^x (fdlibm e_exp.c). */
export function exp(x: number): number {
  let hx = highWord(x);
  const xsb = (hx >>> 31) & 1;
  hx &= 0x7fffffff;
  if (hx >= 0x40862e42) {
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | lowWord(x)) !== 0) return x + x;
      return xsb === 0 ? x : 0;
    }
    if (x > O_THRESHOLD) return Number.POSITIVE_INFINITY;
    if (x < U_THRESHOLD) return 0;
  }
  let hi = 0;
  let lo = 0;
  let k = 0;
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      hi = x - (xsb === 0 ? LN2_HI : -LN2_HI);
      lo = xsb === 0 ? LN2_LO : -LN2_LO;
      k = 1 - xsb - xsb;
    } else {
      k = Math.trunc(INV_LN2 * x + (xsb === 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) {
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2.0) - x);
  const y = 1 - (lo - (x * c) / (2.0 - c) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2.0 * 8.98846567431158e307;
    return y * withHighWord(0, (0x3ff + k) << 20);
  }
  return y * withHighWord(0, (0x3ff + k + 1000) << 20) * TWOM1000;
}

const ATAN_HI = [
  bits(0x3fddac67, 0x0561bb4f),
  bits(0x3fe921fb, 0x54442d18),
  bits(0x3fef730b, 0xd281f69b),
  bits(0x3ff921fb, 0x54442d18),
] as const;
const ATAN_LO = [
  bits(0x3c7a2b7f, 0x222f65e2),
  bits(0x3c81a626, 0x33145c07),
  bits(0x3c700788, 0x7af0cbbd),
  bits(0x3c91a626, 0x33145c07),
] as const;
const AT0 = bits(0x3fd55555, 0x5555550d);
const AT1 = bits(0xbfc99999, 0x9998ebc4);
const AT2 = bits(0x3fc24924, 0x920083ff);
const AT3 = bits(0xbfbc71c6, 0xfe231671);
const AT4 = bits(0x3fb745cd, 0xc54c206e);
const AT5 = bits(0xbfb3b0f2, 0xaf749a6d);
const AT6 = bits(0x3fb10d66, 0xa0d03d51);
const AT7 = bits(0xbfadde2d, 0x52defd9a);
const AT8 = bits(0x3fa97b4b, 0x24760deb);
const AT9 = bits(0xbfa2b444, 0x2c6a6c2f);
const AT10 = bits(0x3f90ad3a, 0xe322da11);

/** Arc tangent in radians (fdlibm s_atan.c). */
export function atan(x: number): number {
  const hx = highWord(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x44100000) {
    if (ix > 0x7ff00000 || (ix === 0x7ff00000 && lowWord(x) !== 0)) return x + x;
    const z = (ATAN_HI[3] as number) + (ATAN_LO[3] as number);
    return hx > 0 ? z : -z;
  }
  let id: number;
  if (ix < 0x3fdc0000) {
    if (ix < 0x3e200000) return x;
    id = -1;
  } else {
    x = Math.abs(x);
    if (ix < 0x3ff30000) {
      if (ix < 0x3fe60000) {
        id = 0;
        x = (2.0 * x - 1.0) / (2.0 + x);
      } else {
        id = 1;
        x = (x - 1.0) / (x + 1.0);
      }
    } else if (ix < 0x40038000) {
      id = 2;
      x = (x - 1.5) / (1.0 + 1.5 * x);
    } else {
      id = 3;
      x = -1.0 / x;
    }
  }
  const z = x * x;
  const w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  if (id < 0) return x - x * (s1 + s2);
  const r = (ATAN_HI[id] as number) - (x * (s1 + s2) - (ATAN_LO[id] as number) - x);
  return hx < 0 ? -r : r;
}

const PI = bits(0x400921fb, 0x54442d18);
const PI_LO = bits(0x3ca1a626, 0x33145c07);
const PI_O_2 = bits(0x3ff921fb, 0x54442d18);

/** The angle of (x, y) from the x axis in radians, in [-π, π] (fdlibm e_atan2.c, finite input). */
export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return x + y;
  const hx = highWord(x);
  const hy = highWord(y);
  const yNegative = hy < 0;
  if (x === 1) return atan(y);
  if (y === 0) {
    if (hx >= 0) return y;
    return yNegative ? -PI : PI;
  }
  if (x === 0) return yNegative ? -PI_O_2 : PI_O_2;
  const k = ((hy & 0x7fffffff) - (hx & 0x7fffffff)) >> 20;
  let z: number;
  if (k > 60) z = PI_O_2 + 0.5 * PI_LO;
  else if (hx < 0 && k < -60) z = 0;
  else z = atan(Math.abs(y / x));
  if (hx >= 0) return yNegative ? -z : z;
  return yNegative ? z - PI_LO - PI : PI - (z - PI_LO);
}

const S1 = bits(0xbfc55555, 0x55555549);
const S2 = bits(0x3f811111, 0x1110f8a6);
const S3 = bits(0xbf2a01a0, 0x19c161d5);
const S4 = bits(0x3ec71de3, 0x57b1fe7d);
const S5 = bits(0xbe5ae5e6, 0x8a2b9ceb);
const S6 = bits(0x3de5d93a, 0x5acfd57c);
const C1 = bits(0x3fa55555, 0x5555554c);
const C2 = bits(0xbf56c16c, 0x16c15177);
const C3 = bits(0x3efa01a0, 0x19cb1590);
const C4 = bits(0xbe927e4f, 0x809c52ad);
const C5 = bits(0x3e21ee9e, 0xbdb4b1c4);
const C6 = bits(0xbda8fae9, 0xbe8838d4);

/** sin x for |x| ≤ π/4 (fdlibm k_sin.c with no tail). */
function kernelSin(x: number): number {
  if ((highWord(x) & 0x7fffffff) < 0x3e400000) return x;
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  return x + v * (S1 + z * r);
}

/** cos x for |x| ≤ π/4 (fdlibm k_cos.c with no tail). */
function kernelCos(x: number): number {
  const ix = highWord(x) & 0x7fffffff;
  if (ix < 0x3e400000) return 1;
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1 - (0.5 * z - z * r);
  const qx = ix > 0x3fe90000 ? 0.28125 : bits(ix - 0x00200000, 0);
  return 1 - qx - (0.5 * z - qx - z * r);
}

const RADIANS_PER_DEGREE = bits(0x3f91df46, 0xa2529d39);

/** [sin, cos] of `deg` degrees: whole quarter turns are exact (0 and ±1). */
function sinCosDeg(deg: number): readonly [number, number] {
  let r = deg % 360;
  if (r < 0) r += 360;
  const q = Math.floor(r / 90);
  let a = r - 90 * q;
  let swap = false;
  if (a > 45) {
    a = 90 - a;
    swap = true;
  }
  const x = a * RADIANS_PER_DEGREE;
  let s = kernelSin(x);
  let c = kernelCos(x);
  if (swap) [s, c] = [c, s];
  switch (q % 4) {
    case 0:
      return [s, c];
    case 1:
      return [c, -s];
    case 2:
      return [-s, -c];
    default:
      return [-c, s];
  }
}

/** Sine of an angle in degrees. */
export function sinDeg(deg: number): number {
  return sinCosDeg(deg)[0];
}

/** Cosine of an angle in degrees. */
export function cosDeg(deg: number): number {
  return sinCosDeg(deg)[1];
}

/** atan2 in degrees, in [-180, 180]. */
export function atan2Deg(y: number, x: number): number {
  return atan2(y, x) / RADIANS_PER_DEGREE;
}
