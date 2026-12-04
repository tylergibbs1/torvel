import { byKind, type KindTable, type ModelObject } from "@torvel/contracts";
import type { Travels } from "../space/index.ts";
import { CONVEYOR_CHECKS, CONVEYOR_DURATIONS } from "./conveyor.ts";
import { DATA_CHECKS, DATA_DURATIONS } from "./data.ts";
import { FLEET_CHECKS, FLEET_DURATIONS } from "./fleet.ts";
import { FLUID_CHECKS, FLUID_DURATIONS } from "./fluid.ts";
import { PROCESS_DURATIONS } from "./process.ts";
import { RAIL_CHECKS, RAIL_DURATIONS } from "./rail.ts";
import { RESOURCES_DURATIONS } from "./resources.ts";
import type { FamilyCheck, TimedField } from "./shared.ts";
import { SPACE_CHECKS, SPACE_DURATIONS } from "./space.ts";
import { STORAGE_CHECKS, STORAGE_DURATIONS } from "./storage.ts";

// One check file per object family (packages/contracts/src/objects); a family adds its file
// and its lines below. A kind without its durations entry fails to compile.

const DURATIONS: KindTable<ModelObject, TimedField[], [travels: Travels]> = {
  ...PROCESS_DURATIONS,
  ...RESOURCES_DURATIONS,
  ...SPACE_DURATIONS,
  ...CONVEYOR_DURATIONS,
  ...FLEET_DURATIONS,
  ...STORAGE_DURATIONS,
  ...FLUID_DURATIONS,
  ...RAIL_DURATIONS,
  ...DATA_DURATIONS,
};

/** Converted duration of every timed parameter of `o`. */
export const nodeDurations = (o: ModelObject, travels: Travels): TimedField[] =>
  byKind(DURATIONS, o, travels);

/** Each family's own checks, run after the shared ones and before the floor-overlap check. */
export const FAMILY_CHECKS: readonly FamilyCheck[] = [
  ...SPACE_CHECKS,
  ...CONVEYOR_CHECKS,
  ...FLEET_CHECKS,
  ...STORAGE_CHECKS,
  ...FLUID_CHECKS,
  ...RAIL_CHECKS,
  ...DATA_CHECKS,
];
