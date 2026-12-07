import type { ReferenceFixture } from "../types.ts";
import {
  blockedFeederBeatsNewcomer,
  blockedFeedersFifo,
  finiteBufferBlocking,
  simultaneousEvents,
  zeroBufferBlocking,
} from "./blocking.ts";
import {
  breaksAndExceptions,
  plannedMaintenance,
  setupMatrix,
  shiftCapacity,
} from "./calendars.ts";
import {
  assembleAndUnbatch,
  matchByKey,
  matchLinesPerType,
  scheduleGate,
  taktGate,
  unbatchPassesSingles,
} from "./combining.ts";
import { CONVEYOR_FIXTURES } from "./conveyors.ts";
import {
  availabilityBusyLight,
  availabilityCalendarLight,
  availabilityCalendarSaturated,
  busyClockHandTrace,
  failureFinishesCurrent,
  failureWaitsForPart,
} from "./downtime.ts";
import { assignedDelay, lookupServiceTime } from "./expressions.ts";
import {
  fleetBattery,
  fleetDispatchFifo,
  fleetDispatchNearest,
  fleetDispatchPriority,
  fleetLift,
  fleetMultiLoad,
  fleetRedirect,
  fleetRedirectZones,
  fleetSpeedLimit,
  fleetTrapezoid,
  fleetTriangle,
  fleetZoneArea,
  fleetZoneBlocking,
} from "./fleets.ts";
import { batchSplit, routing, transportBounded, transportDistance, transportPath } from "./flow.ts";
import { FLUID_FIXTURES } from "./fluid.ts";
import { bottleneck, deterministicLine, warmupReset } from "./lines.ts";
import { lineSweep, machineRepairLoop, mmckSweep } from "./markov.ts";
import { assignThenCondition, measureStartToEnd } from "./marks.ts";
import { mek1Erlang, mg1Lognormal } from "./mg1.ts";
import { mm1 } from "./mm1.ts";
import { liftToMezzanine, moveAlongNetwork, networkTieBreak, networkWalk } from "./networks.ts";
import { observersByHand } from "./observers.ts";
import {
  erlangBLoss,
  mm1kDrop,
  priorityQueueCobham,
  priorityQueueOrder,
  queueDropsWhenFull,
  resourcePriorityCobham,
  resourcePriorityOrder,
} from "./queue-rules.ts";
import { queueTimeoutDiverts, queueTimeoutLeaves } from "./queue-timeouts.ts";
import {
  blockedSourcePauses,
  blockedSourceQueues,
  mmcPool,
  mmcPoolExtraSlots,
  tandemNoBuffer,
} from "./queueing.ts";
import { RAIL_FIXTURES } from "./rail.ts";
import {
  grantOrderFifo,
  grantOrderStrict,
  operatorHeldWhileBlocked,
  operatorReleasedAtProcessEnd,
  resourceWaitBehindRouter,
  unusedGrantReturned,
} from "./resource-holding.ts";
import {
  atomicAcquisition,
  downtimeResume,
  resourceContention,
  shiftCalendar,
} from "./resources.ts";
import {
  preemptionSeizeAnyOther,
  preemptionTerminate,
  preemptionWait,
  seizeAlternatives,
  seizeHoldsAcrossObjects,
} from "./seize-release.ts";
import { STORAGE_FIXTURES } from "./storage.ts";
import { nhppRateTable, traceArrivals } from "./tables.ts";
import { seizeWalkingUnits, walkAlongAisle, walkAndStay, walkToWorkAndBack } from "./walking.ts";
import { walkingPreemptionOnArrival, walkingPreemptionWait } from "./walking-preemption.ts";

/** PRD §9 reference verification suite. */
export const REFERENCE_FIXTURES: readonly ReferenceFixture[] = [
  deterministicLine,
  bottleneck,
  warmupReset,
  zeroBufferBlocking,
  finiteBufferBlocking,
  simultaneousEvents,
  blockedFeedersFifo,
  blockedFeederBeatsNewcomer,
  resourceContention,
  atomicAcquisition,
  downtimeResume,
  shiftCalendar,
  operatorHeldWhileBlocked,
  operatorReleasedAtProcessEnd,
  grantOrderFifo,
  grantOrderStrict,
  resourceWaitBehindRouter,
  unusedGrantReturned,
  batchSplit,
  transportDistance,
  transportPath,
  transportBounded,
  routing,
  failureWaitsForPart,
  busyClockHandTrace,
  mm1,
  mg1Lognormal,
  mek1Erlang,
  mmcPool,
  mmcPoolExtraSlots,
  blockedSourcePauses,
  blockedSourceQueues,
  tandemNoBuffer,
  availabilityCalendarLight,
  availabilityCalendarSaturated,
  availabilityBusyLight,
  failureFinishesCurrent,
  machineRepairLoop,
  queueDropsWhenFull,
  mm1kDrop,
  erlangBLoss,
  priorityQueueOrder,
  resourcePriorityOrder,
  priorityQueueCobham,
  resourcePriorityCobham,
  seizeHoldsAcrossObjects,
  seizeAlternatives,
  preemptionWait,
  preemptionSeizeAnyOther,
  preemptionTerminate,
  breaksAndExceptions,
  shiftCapacity,
  plannedMaintenance,
  setupMatrix,
  lookupServiceTime,
  assignedDelay,
  traceArrivals,
  nhppRateTable,
  taktGate,
  scheduleGate,
  matchByKey,
  matchLinesPerType,
  assembleAndUnbatch,
  unbatchPassesSingles,
  queueTimeoutLeaves,
  queueTimeoutDiverts,
  assignThenCondition,
  measureStartToEnd,
  observersByHand,
  walkToWorkAndBack,
  walkAndStay,
  walkAlongAisle,
  seizeWalkingUnits,
  walkingPreemptionWait,
  walkingPreemptionOnArrival,
  networkWalk,
  networkTieBreak,
  liftToMezzanine,
  moveAlongNetwork,
  ...CONVEYOR_FIXTURES,
  fleetTrapezoid,
  fleetTriangle,
  fleetDispatchNearest,
  fleetDispatchFifo,
  fleetDispatchPriority,
  fleetLift,
  fleetMultiLoad,
  fleetRedirect,
  fleetRedirectZones,
  fleetSpeedLimit,
  fleetZoneArea,
  fleetZoneBlocking,
  fleetBattery,
  ...STORAGE_FIXTURES,
  ...FLUID_FIXTURES,
  ...RAIL_FIXTURES,
  ...lineSweep,
  ...mmckSweep,
];
