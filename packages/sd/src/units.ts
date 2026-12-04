import { timeUnitOf } from "@torvel/stepper";

/**
 * Dimensional analysis for equations (Sterman 2000, §2.3 and Appendix B: every
 * equation must be dimensionally consistent without fudge factors). A unit is a
 * product of named dimensions with integer exponents; time words share one spelling.
 */
export type Dims = ReadonlyMap<string, number>;

const DIMENSIONLESS = new Set(["1", "dmnl", "dimensionless", "unitless"]);

export class UnitsSyntaxError extends Error {
  override readonly name = "UnitsSyntaxError";
}

function dimName(word: string): string {
  return timeUnitOf(word) ?? word.toLowerCase();
}

function combine(a: Dims, b: Dims, sign: 1 | -1): Dims {
  const out = new Map(a);
  for (const [k, v] of b) {
    const n = (out.get(k) ?? 0) + sign * v;
    if (n === 0) out.delete(k);
    else out.set(k, n);
  }
  return out;
}

function power(a: Dims, n: number): Dims {
  if (n === 0) return new Map();
  return new Map([...a].map(([k, v]) => [k, v * n]));
}

/** Parses `people/day`, `widgets*hour^-1`, `1/(person*day)`, `Dmnl`. */
export function parseUnits(text: string): Dims {
  const tokens = text.match(/[A-Za-z_$][A-Za-z0-9_$]*|-?\d+|[*/^()]/g) ?? [];
  if (tokens.join("") !== text.replace(/\s+/g, "")) {
    throw new UnitsSyntaxError(`cannot read the units "${text}"`);
  }
  let i = 0;
  const factor = (): Dims => {
    const t = tokens[i++];
    let base: Dims;
    if (t === "(") {
      base = product();
      if (tokens[i++] !== ")") throw new UnitsSyntaxError(`a ( is not closed in "${text}"`);
    } else if (t !== undefined && DIMENSIONLESS.has(t.toLowerCase())) base = new Map();
    else if (t !== undefined && /^[A-Za-z_$]/.test(t)) base = new Map([[dimName(t), 1]]);
    else throw new UnitsSyntaxError(`expected a unit name in "${text}"`);
    if (tokens[i] === "^") {
      i++;
      const n = Number(tokens[i++]);
      if (!Number.isInteger(n)) throw new UnitsSyntaxError(`exponents are integers in "${text}"`);
      base = power(base, n);
    }
    return base;
  };
  const product = (): Dims => {
    let acc = factor();
    while (tokens[i] === "*" || tokens[i] === "/") {
      const op = tokens[i++];
      acc = combine(acc, factor(), op === "*" ? 1 : -1);
    }
    return acc;
  };
  const result = product();
  if (i !== tokens.length) throw new UnitsSyntaxError(`unexpected text in "${text}"`);
  return result;
}

export const units = {
  none: new Map() as Dims,
  of: (dim: string): Dims => new Map([[dimName(dim), 1]]),
  times: (a: Dims, b: Dims) => combine(a, b, 1),
  over: (a: Dims, b: Dims) => combine(a, b, -1),
  power,
  equal(a: Dims, b: Dims): boolean {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
  },
  /** Stable spelling: `people/day`, `1/day`, `1`. */
  format(a: Dims): string {
    const keys = [...a.keys()].sort();
    const up = keys.flatMap((k) => {
      const v = a.get(k) as number;
      return v > 0 ? [v === 1 ? k : `${k}^${v}`] : [];
    });
    const down = keys.flatMap((k) => {
      const v = a.get(k) as number;
      return v < 0 ? [v === -1 ? k : `${k}^${-v}`] : [];
    });
    const top = up.length > 0 ? up.join("*") : "1";
    if (down.length === 0) return top;
    return `${top}/${down.length > 1 ? `(${down.join("*")})` : down[0]}`;
  },
};
