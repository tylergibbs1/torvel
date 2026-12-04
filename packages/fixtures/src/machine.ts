/**
 * Exhaustive transition tables for state machines written as `transition(state, event)`.
 *
 * A table names one sample state per state kind and one sample event per event type, and the
 * expected next kind for every pair. The `Record` types make a missing kind, a missing event or
 * a missing cell a compile error, so adding a state or an event to a machine fails its test
 * until every new pair has a stated answer. `"same"` means the event is ignored by design: the
 * transition must return the very same object (subscribers skip work by identity).
 */
export type Cell<K extends string> = K | "same";

export interface TransitionTable<
  S extends { readonly kind: string },
  E extends { readonly type: string },
> {
  readonly transition: (state: S, event: E) => S;
  readonly states: { readonly [K in S["kind"]]: Extract<S, { kind: K }> };
  readonly events: { readonly [T in E["type"]]: Extract<E, { type: T }> };
  /** The full table, or a function of (state kind, event type) when a rule reads shorter. */
  readonly expected:
    | { readonly [K in S["kind"]]: { readonly [T in E["type"]]: Cell<S["kind"]> } }
    | ((from: S["kind"], event: E["type"]) => Cell<S["kind"]>);
}

/** One cell whose transition disagreed with the table. */
export interface TransitionMismatch {
  readonly from: string;
  readonly event: string;
  readonly expected: string;
  readonly actual: string;
}

/** Runs every state × event pair; an empty list means the machine matches its table. */
export function checkTransitions<
  S extends { readonly kind: string },
  E extends { readonly type: string },
>(table: TransitionTable<S, E>): readonly TransitionMismatch[] {
  const mismatches: TransitionMismatch[] = [];
  const kinds = Object.keys(table.states) as S["kind"][];
  const types = Object.keys(table.events) as E["type"][];
  for (const kind of kinds) {
    const state = table.states[kind] as S;
    for (const type of types) {
      const event = table.events[type] as E;
      const next = table.transition(state, event);
      const actual = next === state ? "same" : next.kind;
      const expected =
        typeof table.expected === "function"
          ? table.expected(kind, type)
          : table.expected[kind][type];
      if (actual !== expected) mismatches.push({ from: kind, event: type, expected, actual });
    }
  }
  return mismatches;
}
