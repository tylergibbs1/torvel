import type { RunSettings, ValidationIssue } from "@unbuilt/contracts";
import { error } from "./issues.ts";
import { durationTicks } from "./ticks.ts";

export interface ResolvedRunSettings {
  readonly horizon: number;
  readonly warmup: number;
  readonly seeds: readonly number[];
  readonly traceLimit: number | null;
}

export type RunSettingsResult =
  | { readonly ok: true; readonly settings: ResolvedRunSettings }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Converts run settings to ticks and expands the seed policy into one seed per replication. */
export function resolveRunSettings(s: RunSettings): RunSettingsResult {
  const horizon = durationTicks(s.horizon);
  const warmup = durationTicks(s.warmup);
  const issues: ValidationIssue[] = [];
  if (horizon === null || horizon < 1) {
    issues.push(
      error("invalid_run_settings", "Horizon must be at least 1 ms and representable in ms ticks", {
        path: ["runSettings", "horizon"],
      }),
    );
  }
  if (warmup === null || (horizon !== null && warmup >= horizon)) {
    issues.push(
      error("invalid_run_settings", "Warm-up must be shorter than the horizon", {
        path: ["runSettings", "warmup"],
      }),
    );
  }
  if (horizon === null || warmup === null || issues.length > 0) return { ok: false, issues };
  const seeds =
    s.seedPolicy.kind === "explicit"
      ? s.seedPolicy.seeds
      : Array.from({ length: s.replications }, (_, i) =>
          s.seedPolicy.kind === "sequential" ? (s.seedPolicy.baseSeed + i) >>> 0 : 0,
        );
  return {
    ok: true,
    settings: {
      horizon,
      warmup,
      seeds,
      traceLimit: s.trace.kind === "bounded" ? s.trace.maxEntries : null,
    },
  };
}
