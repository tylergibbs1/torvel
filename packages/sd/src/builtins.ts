/**
 * The XMILE 1.0 builtins this engine runs (OASIS XMILE §3.5), with their arity.
 * Delays and smooths follow Sterman (2000) ch. 11: an order-n material delay is a
 * cascade of n first-order stocks each holding D/n of the delay; an information delay
 * (smooth) is n cascaded first-order exponential smooths.
 */
export const FUNCTIONS = {
  ABS: [1, 1],
  EXP: [1, 1],
  LN: [1, 1],
  LOG10: [1, 1],
  SQRT: [1, 1],
  INT: [1, 1],
  MIN: [2, 2],
  MAX: [2, 2],
  STEP: [2, 2],
  RAMP: [2, 3],
  PULSE: [2, 3],
  IF_THEN_ELSE: [3, 3],
  DELAY1: [2, 3],
  DELAY3: [2, 3],
  DELAYN: [3, 4],
  SMTH1: [2, 3],
  SMTH3: [2, 3],
  SMTHN: [3, 4],
} as const satisfies Record<string, readonly [number, number]>;
export type FunctionName = keyof typeof FUNCTIONS;

export function isFunction(name: string): name is FunctionName {
  return Object.hasOwn(FUNCTIONS, name);
}

/** Names that read the clock or a constant instead of a variable. */
const CONSTANTS = ["time", "dt", "starttime", "stoptime", "pi"] as const;
export type ConstantName = (typeof CONSTANTS)[number];

export function isConstant(name: string): name is ConstantName {
  return (CONSTANTS as readonly string[]).includes(name);
}

const KEYWORDS = ["and", "or", "not", "if", "then", "else", "mod"];

/** Names a variable may not take (XMILE §3.2.1 reserves keywords and builtin names). */
export function isReserved(canonicalName: string): boolean {
  return (
    isConstant(canonicalName) ||
    KEYWORDS.includes(canonicalName) ||
    isFunction(canonicalName.toUpperCase())
  );
}

export interface DelaySpec {
  /** Material delays conserve what flows through; smooths are information delays. */
  readonly material: boolean;
  /** Fixed order, or null when the order is the third argument. */
  readonly order: number | null;
}

export const DELAYS: Readonly<Partial<Record<FunctionName, DelaySpec>>> = {
  DELAY1: { material: true, order: 1 },
  DELAY3: { material: true, order: 3 },
  DELAYN: { material: true, order: null },
  SMTH1: { material: false, order: 1 },
  SMTH3: { material: false, order: 3 },
  SMTHN: { material: false, order: null },
};
