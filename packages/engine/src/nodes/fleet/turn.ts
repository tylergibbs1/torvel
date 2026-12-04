import type { EngineFleetRoute } from "./index.ts";
import { type EngineStretch, sliceStretches } from "./kinematics.ts";

/** One stretch of a turn drawn as part of the walk between two sites, as shares of its way. */
export interface TurnWalk {
  readonly from: number;
  readonly to: number;
  readonly fromShare: number;
  readonly toShare: number;
  /** Metres into its leg where this part starts. */
  readonly at: number;
}

/**
 * Where a vehicle stopped mid-drive goes to reach a new site: first backwards along its route
 * (`back`, empty when it does not turn round), then forwards (`ahead`), `metres` in all.
 */
export interface Turn {
  readonly back: readonly EngineStretch[];
  readonly backWalks: readonly TurnWalk[];
  readonly ahead: readonly EngineStretch[];
  readonly aheadWalks: readonly TurnWalk[];
  readonly metres: number;
}

const reversed = (s: readonly EngineStretch[]) => [...s].reverse();

/**
 * The shortest way to site `target` for a vehicle stopped `s` metres along `routes[from][to]`:
 * on along the route from `from` to `target` where the two run together, back to where they part
 * (only on a route that may be driven backwards), or on through `to`. Ties go in that order.
 */
export function turnTo(
  routes: readonly (readonly EngineFleetRoute[])[],
  from: number,
  to: number,
  target: number,
  s: number,
): Turn {
  const r = routes[from]?.[to] as EngineFleetRoute;
  const viaStart = routes[from]?.[target] as EngineFleetRoute;
  const viaEnd = routes[to]?.[target] as EngineFleetRoute;
  const m = r.metres;
  const together = Math.min(r.shared[target] ?? 0, viaStart.metres);
  const share = (x: number, of: number) => (of === 0 ? 1 : x / of);
  const part = (a: number, b: number, f0: number, f1: number, at: number): TurnWalk[] =>
    f0 === f1 ? [] : [{ from: a, to: b, fromShare: f0, toShare: f1, at }];
  const options: Turn[] = [];
  const onward = (x: number): TurnWalk[] => part(from, target, share(x, viaStart.metres), 1, 0);
  if (s <= together)
    options.push({
      back: [],
      backWalks: [],
      ahead: sliceStretches(viaStart.stretches, s, viaStart.metres),
      aheadWalks: onward(s),
      metres: viaStart.metres - s,
    });
  else if (r.reversible)
    options.push({
      back: reversed(sliceStretches(r.stretches, together, s)),
      backWalks: part(from, to, share(s, m), share(together, m), 0),
      ahead: sliceStretches(viaStart.stretches, together, viaStart.metres),
      aheadWalks: onward(together),
      metres: s - together + viaStart.metres - together,
    });
  options.push({
    back: [],
    backWalks: [],
    ahead: [...sliceStretches(r.stretches, s, m), ...viaEnd.stretches],
    aheadWalks: [
      ...part(from, to, share(s, m), 1, 0),
      ...(viaEnd.metres === 0 ? [] : part(to, target, 0, 1, m - s)),
    ],
    metres: m - s + viaEnd.metres,
  });
  return options.reduce((best, o) => (o.metres < best.metres ? o : best));
}
