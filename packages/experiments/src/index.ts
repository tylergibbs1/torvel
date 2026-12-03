export { ASSUMPTIONS, buildResult } from "./analyze.ts";
export { replicationsCsv, summaryCsv } from "./csv.ts";
export { type DefinitionResult, parseExperimentDefinition } from "./definition.ts";
export {
  createInProcessExecutor,
  defaultConcurrency,
  executeTask,
  type ReplicationExecutor,
  type ReplicationTask,
} from "./executor.ts";
export { checkConstraint, feasibility } from "./feasibility.ts";
export { expandGrid } from "./grid.ts";
export { checkMetricRefs, readMetric } from "./metrics.ts";
export {
  type ExperimentEvent,
  type ExperimentJob,
  type StartOptions,
  type StartResult,
  startExperiment,
} from "./orchestrator.ts";
export {
  type ArmPlan,
  type ExperimentPlan,
  type ExperimentPlanResult,
  type PlannedArm,
  planExperiment,
  type TrackedMetric,
} from "./plan.ts";
export { RANKING_STATEMENT, rank } from "./ranking.ts";
export {
  CONFIDENCE_LEVEL,
  estimate,
  pairedDifference,
  QUANTILE_POINTS,
  quantiles,
} from "./stats/estimate.ts";
export { studentTQuantile } from "./stats/student-t.ts";
export { type ArmSeries, objectiveVerdict, type VerdictFor } from "./verdict.ts";
