export { ASSUMPTIONS, buildResult, familyTests, upgradeResult } from "./analyze.ts";
export { replicationsCsv, summaryCsv } from "./csv.ts";
export { type DefinitionResult, parseExperimentDefinition } from "./definition.ts";
export {
  createInProcessExecutor,
  defaultConcurrency,
  executeTask,
  type LocalTask,
  type ReplicationExecutor,
  type ReplicationTask,
} from "./executor.ts";
export { checkConstraint, feasibility } from "./feasibility.ts";
export { expandGrid } from "./grid.ts";
export { checkMetricRefs, readMetric } from "./metrics.ts";
export {
  type ArmTally,
  type ExperimentEvent,
  type ExperimentJob,
  type ReplicationTally,
  type StartOptions,
  type StartResult,
  startExperiment,
} from "./orchestrator.ts";
export {
  type ArmPlan,
  type ArmSource,
  type ArmSpec,
  type ExperimentPlan,
  type ExperimentPlanResult,
  type PlannedArm,
  planExperiment,
  type TrackedMetric,
} from "./plan.ts";
export { familyArms, RANKING_STATEMENT, rank } from "./ranking.ts";
export {
  CONFIDENCE_LEVEL,
  estimate,
  pairedDifference,
  QUANTILE_POINTS,
  quantiles,
} from "./stats/estimate.ts";
export {
  FAMILY_ALPHA,
  type FamilyMember,
  type HolmStep,
  holm,
  judgeDifferences,
  judgeFamily,
  pairedTTestP,
} from "./stats/holm.ts";
export { studentTCdf, studentTQuantile } from "./stats/student-t.ts";
export {
  type StartStudyResult,
  type StudyJob,
  type StudyOptions,
  type StudyProgress,
  startStudy,
} from "./study/run.ts";
export { type ArmSeries, type Candidate, objectiveVerdict, type VerdictFor } from "./verdict.ts";
