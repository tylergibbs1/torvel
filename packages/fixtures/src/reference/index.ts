import type { ReferenceFixture } from "../types.ts";
import { finiteBufferBlocking, simultaneousEvents, zeroBufferBlocking } from "./blocking.ts";
import { batchSplit, routing, transportBounded, transportDistance } from "./flow.ts";
import { bottleneck, deterministicLine, warmupReset } from "./lines.ts";
import { mm1 } from "./mm1.ts";
import {
  atomicAcquisition,
  downtimeResume,
  resourceContention,
  shiftCalendar,
} from "./resources.ts";

/** PRD §9 reference verification suite. */
export const REFERENCE_FIXTURES: readonly ReferenceFixture[] = [
  deterministicLine,
  bottleneck,
  warmupReset,
  zeroBufferBlocking,
  finiteBufferBlocking,
  simultaneousEvents,
  resourceContention,
  atomicAcquisition,
  downtimeResume,
  shiftCalendar,
  batchSplit,
  transportDistance,
  transportBounded,
  routing,
  mm1,
];
