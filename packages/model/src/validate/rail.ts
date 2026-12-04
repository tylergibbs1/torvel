import type { Model, ObjectOfKind, ValidationIssue } from "@torvel/contracts";
import { error, warning } from "../issues.ts";
import { trackMetres, trainMetres, yardIndex } from "../rail/yard.ts";
import { distributionTicks, durationTicks } from "../ticks.ts";
import type { FamilyCheck, FamilyDurations } from "./shared.ts";

// Checks of the rail family (packages/contracts/src/objects/rail.ts).

const constant = (ticks: number | null) =>
  ticks === null ? null : { kind: "constant" as const, ticks };

export const RAIL_DURATIONS: FamilyDurations<"rail"> = {
  railYard: (o) =>
    o.switches.map((s, i) => ({
      field: `switches[${i}].throwTime`,
      ticks: constant(durationTicks(s.throwTime)),
    })),
  train: (o) =>
    o.itinerary.flatMap((s, i) =>
      s.kind === "wait"
        ? [{ field: `itinerary[${i}].time`, ticks: constant(durationTicks(s.time)) }]
        : [],
    ),
  railTransport: (o) => [
    // A train ride always takes time; never assume a loop through it is instant.
    { field: "ride", ticks: "computed" },
    ...(o.loadTime ? [{ field: "loadTime", ticks: distributionTicks(o.loadTime) }] : []),
    ...(o.unloadTime ? [{ field: "unloadTime", ticks: distributionTicks(o.unloadTime) }] : []),
  ],
};

type Yard = ObjectOfKind<"railYard">;

/** Broken track: unknown or repeated ids, zero lengths, and junctions without a proper switch. */
function yardIssues(y: Yard): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const bad = (message: string, path: (string | number)[]) =>
    issues.push(error("invalid_rail", `rail yard "${y.id}": ${message}`, { objectId: y.id, path }));
  const ix = yardIndex(y);
  const seen = (ids: readonly string[], what: string, field: string) => {
    const s = new Set<string>();
    ids.forEach((id, i) => {
      if (s.has(id)) bad(`${what} "${id}" is listed twice`, [field, i, "id"]);
      s.add(id);
    });
  };
  seen(
    y.nodes.map((n) => n.id),
    "node",
    "nodes",
  );
  seen(
    y.tracks.map((t) => t.id),
    "track",
    "tracks",
  );
  const degree = new Map<string, string[]>();
  y.tracks.forEach((t, i) => {
    for (const end of ["from", "to"] as const) {
      if (!ix.nodes.has(t[end]))
        bad(`track "${t.id}" ends at unknown node "${t[end]}"`, ["tracks", i, end]);
      degree.set(t[end], [...(degree.get(t[end]) ?? []), t.id]);
    }
    if (t.from === t.to)
      bad(`track "${t.id}" joins node "${t.from}" to itself`, ["tracks", i, "to"]);
    else if (trackMetres(t, ix.nodeById) <= 0)
      bad(`track "${t.id}" has no length: move its nodes apart or give it a length`, ["tracks", i]);
  });
  const switched = new Set<string>();
  y.switches.forEach((s, i) => {
    const at = ["switches", i];
    if (switched.has(s.node)) bad(`node "${s.node}" has two switches`, [...at, "node"]);
    switched.add(s.node);
    const meeting = degree.get(s.node) ?? [];
    const legs = [s.toe, s.normal, s.reverse];
    if (new Set(legs).size !== 3 || legs.some((t) => !meeting.includes(t)) || meeting.length !== 3)
      bad(
        `the switch at node "${s.node}" must name the three tracks that meet there as toe, normal and reverse`,
        at,
      );
  });
  for (const [node, tracks] of degree) {
    if (tracks.length > 3)
      bad(`${tracks.length} tracks meet at node "${node}"; at most three can (one switch)`, [
        "nodes",
      ]);
    else if (tracks.length === 3 && !switched.has(node))
      bad(`three tracks meet at node "${node}": add a switch there`, ["switches"]);
  }
  return issues;
}

/** Trains and Rail Transports name a yard, tracks in it, and a start their train fits. */
function railIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = new Map(model.objects.map((o) => [o.id as string, o]));
  const yards = new Map<string, Yard>();
  for (const o of model.objects) {
    if (o.kind !== "railYard") continue;
    yards.set(o.id, o);
    issues.push(...yardIssues(o));
  }
  const yardFor = (o: ObjectOfKind<"train" | "railTransport">): Yard | null => {
    const y = yards.get(o.yard);
    if (y === undefined)
      issues.push(
        error(
          "unknown_reference",
          `${o.kind} "${o.id}" uses yard "${o.yard}", which is not a rail yard in the model`,
          {
            objectId: o.id,
            path: ["yard"],
          },
        ),
      );
    return y ?? null;
  };
  const trackCheck = (y: Yard, objectId: string, track: string, path: (string | number)[]) => {
    if (y.tracks.some((t) => t.id === track)) return true;
    issues.push(
      error(
        "invalid_rail",
        `"${objectId}" names track "${track}", which rail yard "${y.id}" lacks`,
        {
          objectId,
          path,
        },
      ),
    );
    return false;
  };
  const loaded = new Set<string>();
  const startTracks = new Map<string, string>();
  for (const o of model.objects) {
    if (o.kind !== "train") continue;
    const y = yardFor(o);
    if (y === null) continue;
    const ix = yardIndex(y);
    if (trackCheck(y, o.id, o.start.track, ["start", "track"])) {
      const t = y.tracks.find((x) => x.id === o.start.track);
      if (t && t.from !== o.start.facing && t.to !== o.start.facing)
        issues.push(
          error(
            "invalid_rail",
            `train "${o.id}" faces node "${o.start.facing}", which is not an end of track "${t.id}"`,
            {
              objectId: o.id,
              path: ["start", "facing"],
            },
          ),
        );
      if (t && trainMetres(o) > trackMetres(t, ix.nodeById) + 1e-9)
        issues.push(
          error(
            "invalid_rail",
            `train "${o.id}" is ${trainMetres(o)} m long and does not fit on its start track "${t.id}" (${trackMetres(t, ix.nodeById)} m)`,
            { objectId: o.id, path: ["start", "track"] },
          ),
        );
      const key = `${y.id}/${o.start.track}`;
      const other = startTracks.get(key);
      if (other !== undefined)
        issues.push(
          error(
            "invalid_rail",
            `trains "${other}" and "${o.id}" both start on track "${o.start.track}"; a block holds one train`,
            {
              objectId: o.id,
              path: ["start", "track"],
            },
          ),
        );
      startTracks.set(key, o.id);
    }
    o.itinerary.forEach((s, i) => {
      const at = ["itinerary", i];
      if (s.kind === "move" || s.kind === "couple") trackCheck(y, o.id, s.track, [...at, "track"]);
      if (s.kind !== "load" && s.kind !== "unload") return;
      const t = byId.get(s.transport);
      if (t?.kind !== "railTransport" || t.yard !== y.id)
        issues.push(
          error(
            "unknown_reference",
            `train "${o.id}" ${s.kind}s at "${s.transport}", which is not a Rail Transport on yard "${y.id}"`,
            {
              objectId: o.id,
              path: [...at, "transport"],
            },
          ),
        );
      if (s.kind === "load") loaded.add(s.transport);
    });
  }
  for (const o of model.objects) {
    if (o.kind !== "railTransport") continue;
    const y = yardFor(o);
    if (y === null) continue;
    trackCheck(y, o.id, o.loadTrack, ["loadTrack"]);
    trackCheck(y, o.id, o.unloadTrack, ["unloadTrack"]);
    if (!loaded.has(o.id))
      issues.push(
        warning("unused", `railTransport "${o.id}" waits for a train, but no train loads at it`, {
          objectId: o.id,
        }),
      );
  }
  return issues;
}

export const RAIL_CHECKS: readonly FamilyCheck[] = [railIssues];
