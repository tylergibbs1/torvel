import { z } from "zod";
import { Dataset, MAX_OBSERVERS, Statistic } from "./analysis.ts";
import { Table } from "./data/table.ts";
import {
  AssumptionId,
  AttributeName,
  ConnectionId,
  EntityTypeId,
  ObjectId,
  ScheduleId,
} from "./ids.ts";
import { Name } from "./objects/common.ts";
import { ModelObject } from "./objects/index.ts";
import { Duration, PositiveDuration } from "./units.ts";

export {
  AttributeAssignment,
  AttributeValue,
  PriorityRule,
  ResourceRequirement,
} from "./objects/common.ts";
export { ConveyorGap, DivertRule, MergeRule } from "./objects/conveyor.ts";
export { TableArrivals } from "./objects/data.ts";
export {
  Acceleration,
  Battery,
  DispatchRule,
  Fleet,
  Guidance,
  Vehicle,
  vehicleKinematics,
} from "./objects/fleet.ts";
export {
  AMOUNT_UNITS,
  Amount,
  type AmountDimension,
  AmountUnit,
  amountDimension,
  baseAmount,
  baseRatePerMs,
  type ConduitKind,
  FlowRate,
  FlowRateUnit,
  type FluidKind,
  type FluidOnlyKind,
  isConduitKind,
  isFluidKind,
  PositiveAmount,
  Priority,
  ProductName,
  rateDimension,
  TankThreshold,
  ValveOpening,
} from "./objects/fluid.ts";
export {
  type ArrivalObject,
  type FluidOnlyObject,
  isArrival,
  isFluidOnlyObject,
  isUnitHolder,
  ModelObject,
  OBJECT_FAMILY_KINDS,
  OBJECT_KINDS,
  type ObjectFamilyName,
  type ObjectKind,
  type ObjectOfFamily,
  type ObjectOfKind,
  type UnitHolder,
} from "./objects/index.ts";
export {
  Batch,
  type GateControl,
  GateTakt,
  type Maintenance,
  Processor,
  QueueDiscipline,
  RouterRule,
  Split,
} from "./objects/process.ts";
export {
  CarGroup,
  type Locomotive,
  type RailNode,
  type RailSwitch,
  type Track,
  TrainStep,
} from "./objects/rail.ts";
export {
  PreemptionPolicy,
  type ReleaseRule,
  ResourcePool,
  type ResourceSet,
} from "./objects/resources.ts";
export { Travel } from "./objects/space.ts";
export {
  FloorLanes,
  Lift,
  PickBatch,
  PickTour,
  PutAwayRule,
  RackFaces,
  RackHandling,
  RackStructure,
} from "./objects/storage.ts";

// ---------------------------------------------------------------- entity types

export const AttributeDefinition = z.discriminatedUnion("type", [
  z.object({ type: z.literal("number"), default: z.number().finite() }).strict(),
  z.object({ type: z.literal("string"), default: z.string() }).strict(),
]);
export type AttributeDefinition = z.infer<typeof AttributeDefinition>;

export const EntityType = z
  .object({
    id: EntityTypeId,
    name: Name,
    attributes: z.record(AttributeName, AttributeDefinition).default({}),
  })
  .strict();
export type EntityType = z.infer<typeof EntityType>;

// ---------------------------------------------------------------- schedules & downtime

const Interval = { start: Duration, end: PositiveDuration };

/**
 * One working interval inside the repeating cycle: `[start, end)` measured from
 * cycle start. `capacity` is how many units of a resource pool on this
 * schedule are on duty during the shift (all of them when unset); stations
 * ignore it.
 */
export const Shift = z
  .object({ ...Interval, capacity: z.number().int().positive().optional() })
  .strict();
export type Shift = z.infer<typeof Shift>;

/** A repeating interval of the cycle, inside a shift, when no new work starts. */
const ShiftBreak = z.object(Interval).strict();
export type ShiftBreak = z.infer<typeof ShiftBreak>;

/** A dated interval of model time, from the start of the run, when the schedule is closed. */
const ScheduleException = z.object(Interval).strict();
export type ScheduleException = z.infer<typeof ScheduleException>;

/**
 * A repeating shift calendar (a 168 h cycle is a weekly one). Outside its
 * shifts, during its breaks and during its exceptions an object starts no new
 * work; work already in progress finishes (shifts are non-preemptive).
 */
export const Schedule = z
  .object({
    id: ScheduleId,
    name: Name,
    cycle: PositiveDuration,
    shifts: z.array(Shift).min(1),
    breaks: z.array(ShiftBreak).default([]),
    exceptions: z.array(ScheduleException).default([]),
  })
  .strict();
export type Schedule = z.infer<typeof Schedule>;

export const Connection = z.object({ id: ConnectionId, from: ObjectId, to: ObjectId }).strict();
export type Connection = z.infer<typeof Connection>;

// ---------------------------------------------------------------- assumptions

export const AssumptionStatus = z.enum(["measured", "imported", "estimated", "unknown"]);
export type AssumptionStatus = z.infer<typeof AssumptionStatus>;

export const Assumption = z
  .object({
    id: AssumptionId,
    statement: z.string().trim().min(1).max(2000),
    status: AssumptionStatus,
    subject: z.object({ objectId: ObjectId, field: z.string().optional() }).strict().optional(),
    source: z.string().max(500).optional(),
  })
  .strict();
export type Assumption = z.infer<typeof Assumption>;

// ---------------------------------------------------------------- model

export const Model = z
  .object({
    entityTypes: z.array(EntityType).default([]),
    objects: z.array(ModelObject).default([]),
    connections: z.array(Connection).default([]),
    schedules: z.array(Schedule).default([]),
    assumptions: z.array(Assumption).default([]),
    /** Typed data tables; absent rather than empty, so models without tables keep their hash. */
    tables: z.array(Table).optional(),
    /** Time series a run records (docs/simulation-semantics.md); absent rather than empty, like tables. */
    datasets: z.array(Dataset).max(MAX_OBSERVERS).optional(),
    /** User tallies and time-weighted levels; absent rather than empty. */
    statistics: z.array(Statistic).max(MAX_OBSERVERS).optional(),
  })
  .strict();
export type Model = z.infer<typeof Model>;
