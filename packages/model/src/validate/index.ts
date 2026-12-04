import { byKind, type KindTable, type ModelObject } from "@torvel/contracts";
import type { PathLengths } from "../paths.ts";
import { DATA_CHECKS, DATA_DURATIONS } from "./data.ts";
import { PROCESS_DURATIONS } from "./process.ts";
import { RESOURCES_DURATIONS } from "./resources.ts";
import type { FamilyCheck, TimedField } from "./shared.ts";
import { SPACE_CHECKS, SPACE_DURATIONS } from "./space.ts";

// One check file per object family (packages/contracts/src/objects); a family adds its file
// and its lines below. A kind without its durations entry fails to compile.

const DURATIONS: KindTable<ModelObject, TimedField[], [lengths: PathLengths]> = {
  ...PROCESS_DURATIONS,
  ...RESOURCES_DURATIONS,
  ...SPACE_DURATIONS,
  ...DATA_DURATIONS,
};

/** Converted duration of every timed parameter of `o`. */
export const nodeDurations = (o: ModelObject, lengths: PathLengths): TimedField[] =>
  byKind(DURATIONS, o, lengths);

/** Each family's own checks, run after the shared ones and before the floor-overlap check. */
export const FAMILY_CHECKS: readonly FamilyCheck[] = [...SPACE_CHECKS, ...DATA_CHECKS];
