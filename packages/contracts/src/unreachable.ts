/**
 * The `default` of a switch that handles every member of a union: `x` is `never` there, so a
 * new member fails to compile until the switch handles it. Throws if a value from outside the
 * types (unparsed input) gets through anyway.
 */
export function unreachable(x: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(x)}`);
}
