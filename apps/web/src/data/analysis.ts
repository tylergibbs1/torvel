import type {
  Dashboard,
  DashboardInput,
  DatasetInput,
  DatasetSeries,
  Estimate,
  Model,
} from "@torvel/contracts";

/** A stored or in-session simulation run, newest first in `AnalysisAccess.runs`. */
export interface RunEntry {
  readonly runId: string;
  readonly scenario: string;
  readonly createdAt: string;
  readonly status: string;
}

/** What a run recorded that dashboards draw: summary metrics and each dataset per replication. */
export interface RunAnalysis {
  readonly runId: string;
  readonly scenario: string;
  readonly replications: number;
  /** Keyed by metric key (`system.throughputPerHour`, `statistic.late.count`, ...). */
  readonly metrics: Readonly<Record<string, Estimate>>;
  /** Each dataset the run recorded, one series per replication. */
  readonly datasets: Readonly<Record<string, readonly DatasetSeries[]>>;
  /** Each statistic's unit as the run recorded it: "s" for durations. */
  readonly statisticUnits: Readonly<Record<string, string>>;
  /**
   * Set when this is the run under way, drawn at the playhead (seconds of model time): its
   * figures are so far, and metrics only the finished run knows are absent.
   */
  readonly live?: { readonly atSeconds: number; readonly horizonSeconds: number };
}

/** The project's dashboards and the model's datasets and statistics, as the server holds them. */
export interface AnalysisProject {
  readonly dashboards: readonly Dashboard[];
  readonly model: Model;
}

/**
 * Runs, their recordings and the project's dashboards, on the server. Dashboard and dataset edits
 * are server transactions that share the editor's undo stack (workspace/server-undo.ts).
 */
export interface AnalysisAccess {
  project(): Promise<AnalysisProject>;
  runs(): Promise<readonly RunEntry[]>;
  run(runId: string): Promise<RunAnalysis>;
  /** A batch run of the current model with its run settings; resolves when it is stored. */
  runBatch(): Promise<string>;
  /** Adds or replaces a dashboard; returns the revision it made. */
  setDashboard(dashboard: DashboardInput): Promise<number>;
  removeDashboard(id: string): Promise<number>;
  /** Adds or replaces a dataset; refused, with the reason, when its expression does not type. */
  setDataset(dataset: DatasetInput): Promise<number>;
  /** Reverts one of those transactions; returns the revision the revert made. */
  revert(revision: number): Promise<number>;
}
