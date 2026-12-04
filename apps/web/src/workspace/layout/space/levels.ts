import type { LevelId } from "@torvel/contracts";
import { elevationOf } from "../../../data/space.ts";
import type { Footprint, ModelDocument } from "../../../data/types.ts";
import { useModel } from "../../../state/model-store.ts";
import { useSpace } from "./space-store.ts";

/**
 * The level Layout shows: the one picked, or the ground floor once the picked level is gone
 * (undone, or removed by someone else).
 */
export function useShownLevel(): LevelId | null {
  const picked = useSpace((s) => s.level);
  const exists = useModel((s) => s.history.present.space.levels.some((l) => l.id === picked));
  return picked !== null && exists ? picked : null;
}

/** Each floor with something standing on it: its level, elevation and the document cut to it. */
export function levelFloors(
  doc: ModelDocument,
): { level: LevelId | null; elevation: number; doc: ModelDocument }[] {
  const floors = [null, ...doc.space.levels.map((l) => l.id)].map((level) => ({
    level,
    elevation: elevationOf(doc.space.levels, level ?? undefined),
    doc: onLevel(doc, level),
  }));
  return floors.filter((f) => f.level === null || Object.keys(f.doc.layout.footprints).length > 0);
}

/**
 * The document with only the footprints standing on `level`, and the paths whose two ends do
 * (a path is drawn between its ends, so one without them has nothing to draw).
 */
export function onLevel(doc: ModelDocument, level: LevelId | null): ModelDocument {
  const all = Object.entries(doc.layout.footprints);
  const kept = all.filter(([, fp]) => (fp.level ?? null) === level);
  if (kept.length === all.length) return doc;
  const footprints = Object.fromEntries(kept) as Record<string, Footprint>;
  return {
    ...doc,
    layout: {
      ...doc.layout,
      footprints,
      paths: doc.layout.paths.filter((p) => footprints[p.from] && footprints[p.to]),
    },
  };
}
