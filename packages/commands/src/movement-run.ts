import { type Layout, type Movement, type PositiveDuration, TorvelError } from "@torvel/contracts";
import { PedScenario, PedSimulation } from "@torvel/pedestrian";
import { TrafficScenario, TrafficSimulation } from "@torvel/traffic";
import type { z } from "zod";
import type {
  MovementRunResult,
  PedRunResult,
  TrafficRunResult,
} from "./commands/movement-results.ts";
import type { TrackRequest } from "./commands/movement-shared.ts";

/**
 * Runs movement scenarios to their end: the command handlers' work, and the offline
 * workspace's (it imports this module directly). Browser-safe: no Node APIs.
 */

/**
 * The movement a project draws, with the ground floor's layout walls added to the walls walkers
 * cannot cross (walls on other levels stand where no walker goes).
 */
export function drawnMovement(layout: Pick<Layout, "movement" | "walls">): Movement | undefined {
  const ped = layout.movement?.pedestrians;
  const walls = layout.walls.filter((w) => w.level === undefined);
  if (!ped || walls.length === 0) return layout.movement;
  const lines = walls.map((w) => w.points.map((p): [number, number] => [p.x, p.y]));
  return { ...layout.movement, pedestrians: { ...ped, walls: [...ped.walls, ...lines] } };
}

/** Runs a pedestrian scenario to its end; the density grid and track log only when asked. */
export function runPedestrians(
  scenario: PedScenario,
  densityMap: boolean,
  want: TrackRequest | undefined,
): z.infer<typeof PedRunResult> {
  const sim = new PedSimulation(
    scenario,
    want ? { trackSampleMs: want.sampleMs, trackCapacity: want.maxRows } : {},
  );
  const result = sim.run();
  const { meanPerM2, ...density } = result.density;
  const track = want ? sim.trackLog(want.fromMs, want.toMs) : null;
  return {
    ...result,
    density: densityMap ? { ...density, meanPerM2: [...meanPerM2] } : density,
    ...(track ? { track } : {}),
  };
}

/** Runs a traffic scenario to its end; the track log only when asked. */
export function runTraffic(
  scenario: TrafficScenario,
  want: TrackRequest | undefined,
): z.infer<typeof TrafficRunResult> {
  const sim = new TrafficSimulation(
    scenario,
    want ? { trackSampleMs: want.sampleMs, trackCapacity: want.maxRows } : {},
  );
  const result = sim.run();
  const track = want ? sim.trackLog(want.fromMs, want.toMs) : null;
  return { ...result, ...(track ? { track } : {}) };
}

/** Parses a drawn space or network with the run's settings; a gap the drawing left is an error. */
function runnable<T>(schema: z.ZodType<T>, what: string, input: Record<string, unknown>): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  throw new TorvelError(
    "invalid_input",
    `The ${what} cannot run yet: ${first?.message ?? "it is incomplete"}.`,
  );
}

/** movement.run: runs what a project draws, each part on its own, naming what a drawing lacks. */
export function runDrawnMovement(
  movement: Movement | undefined,
  input: {
    readonly duration: z.infer<typeof PositiveDuration>;
    readonly seed: number;
    readonly track?: TrackRequest | undefined;
  },
): MovementRunResult {
  if (!movement?.pedestrians && !movement?.traffic)
    throw new TorvelError(
      "invalid_input",
      "This project has no pedestrians or roads yet. Draw them in Layout or set them with model.apply.",
    );
  const run = { duration: input.duration, seed: input.seed };
  const pedestrians = movement.pedestrians
    ? runPedestrians(
        runnable(PedScenario, "pedestrian space", { ...movement.pedestrians, ...run }),
        true,
        input.track,
      )
    : undefined;
  const traffic = movement.traffic
    ? runTraffic(
        runnable(TrafficScenario, "road network", { ...movement.traffic, ...run }),
        input.track,
      )
    : undefined;
  return { ...(pedestrians ? { pedestrians } : {}), ...(traffic ? { traffic } : {}) };
}
