import type { EngineFleetRoute, EngineZoneSpan } from "./index.ts";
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

/** One motion of a turn: its stretches, the zones it crosses and how it is drawn. */
export interface TurnLeg {
  readonly stretches: readonly EngineStretch[];
  readonly zones: readonly EngineZoneSpan[];
  readonly walks: readonly TurnWalk[];
}

/**
 * Where a vehicle stopped mid-drive goes to reach a new site: first backwards along its route
 * (`back`, null when it does not turn round), then forwards (`ahead`), `metres` in all.
 */
export interface Turn {
  readonly back: TurnLeg | null;
  readonly ahead: TurnLeg;
  readonly metres: number;
}

const reversed = (s: readonly EngineStretch[]) => [...s].reverse();

/** The zones of a route crossed over its metres `lo`..`hi`, measured from `offset` into a leg. */
function spansOver(
  zones: readonly EngineZoneSpan[],
  lo: number,
  hi: number,
  offset: number,
): EngineZoneSpan[] {
  return zones
    .filter((z) => z.until > lo && z.at < hi)
    .map((z) => ({
      zone: z.zone,
      at: offset + Math.max(0, z.at - lo),
      until: offset + Math.min(hi, z.until) - lo,
    }));
}

/** The same zones crossed backwards from `hi` down to `lo`, in the order they are entered. */
function spansBack(zones: readonly EngineZoneSpan[], lo: number, hi: number): EngineZoneSpan[] {
  return zones
    .filter((z) => z.until > lo && z.at < hi)
    .map((z) => ({
      zone: z.zone,
      at: Math.max(0, hi - z.until),
      until: hi - Math.max(lo, z.at),
    }))
    .sort((a, b) => a.at - b.at);
}

/** Joins spans of one zone that meet where two routes join, so it is held across the join. */
function joined(spans: readonly EngineZoneSpan[]): EngineZoneSpan[] {
  const out: EngineZoneSpan[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last !== undefined && last.zone === s.zone && last.until >= s.at)
      out[out.length - 1] = { ...last, until: Math.max(last.until, s.until) };
    else out.push(s);
  }
  return out;
}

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
  const onward = (x: number): TurnLeg => ({
    stretches: sliceStretches(viaStart.stretches, x, viaStart.metres),
    zones: spansOver(viaStart.zones, x, viaStart.metres, 0),
    walks: part(from, target, share(x, viaStart.metres), 1, 0),
  });
  const options: Turn[] = [];
  if (s <= together) options.push({ back: null, ahead: onward(s), metres: viaStart.metres - s });
  else if (r.reversible)
    options.push({
      back: {
        stretches: reversed(sliceStretches(r.stretches, together, s)),
        zones: spansBack(r.zones, together, s),
        walks: part(from, to, share(s, m), share(together, m), 0),
      },
      ahead: onward(together),
      metres: s - together + viaStart.metres - together,
    });
  options.push({
    back: null,
    ahead: {
      stretches: [...sliceStretches(r.stretches, s, m), ...viaEnd.stretches],
      zones: joined([
        ...spansOver(r.zones, s, m, 0),
        ...spansOver(viaEnd.zones, 0, viaEnd.metres, m - s),
      ]),
      walks: [
        ...part(from, to, share(s, m), 1, 0),
        ...(viaEnd.metres === 0 ? [] : part(to, target, 0, 1, m - s)),
      ],
    },
    metres: m - s + viaEnd.metres,
  });
  return options.reduce((best, o) => (o.metres < best.metres ? o : best));
}
