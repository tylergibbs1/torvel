import { type Layout, type Model, polylineLength, type Travel } from "@torvel/contracts";

/** Drawn length in metres of each layout path, by path id. Empty without a layout. */
export type PathLengths = ReadonlyMap<string, number>;

export function pathLengths(layout: Layout | undefined): PathLengths {
  return new Map((layout?.paths ?? []).map((p) => [p.id as string, polylineLength(p.points)]));
}

/** Travel the engine can time: path travel turned into the distance it covers. */
export type ResolvedTravel = Exclude<Travel, { kind: "path" }>;

/** null when the travel follows a path the layout does not have. */
export function resolveTravel(t: Travel, lengths: PathLengths): ResolvedTravel | null {
  if (t.kind !== "path") return t;
  const metres = lengths.get(t.path);
  return metres === undefined
    ? null
    : { kind: "distance", distance: { value: metres, unit: "m" }, speed: t.speed };
}

/**
 * The model with every path travel replaced by its resolved distance, so the model
 * hash changes when a path is redrawn. Models without path travel come back unchanged.
 */
export function resolvePaths(model: Model, lengths: PathLengths): Model {
  if (!model.objects.some((o) => o.kind === "transportLink" && o.travel.kind === "path"))
    return model;
  return {
    ...model,
    objects: model.objects.map((o) => {
      if (o.kind !== "transportLink") return o;
      const travel = resolveTravel(o.travel, lengths);
      return travel ? { ...o, travel } : o;
    }),
  };
}
