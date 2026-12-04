import type { ExperimentDefinition, RunSettings } from "../../data/types.ts";
import { t } from "../../locales/t.ts";

/**
 * What the Experiments header describes: the experiment on screen, with the settings it ran with,
 * or the editor's draft while a new run is being set up. Nothing else can say "draft".
 */
export type ShownSettings =
  | { readonly from: "experiment"; readonly settings: RunSettings }
  | { readonly from: "draft"; readonly draft: ExperimentDefinition };

/**
 * The draft only while composing, or before any experiment exists; otherwise the experiment in
 * flight (or last followed), then the stored results.
 */
export function shownSettings(at: {
  composing: boolean;
  running: RunSettings | null;
  finished: RunSettings | null;
  draft: ExperimentDefinition;
}): ShownSettings {
  const settings = at.composing ? null : (at.running ?? at.finished);
  return settings === null ? { from: "draft", draft: at.draft } : { from: "experiment", settings };
}

const duration = (d: { value: number; unit: string }) => `${d.value} ${d.unit}`;

function seedText(seeds: readonly number[]): string {
  const first = seeds[0] ?? 0;
  const last = seeds.at(-1) ?? first;
  const consecutive = seeds.every((s, i) => s === first + i);
  return consecutive
    ? t("experiments.seedRange", { from: first, to: last })
    : t("experiments.seedList", { seeds: seeds.join(", ") });
}

/** One line: replications, horizon, seeds and warm-up of what the header describes. */
export function SettingsSummary({ shown }: { shown: ShownSettings }) {
  const text =
    shown.from === "experiment"
      ? t("experiments.shownSummary", {
          runs: t("experiments.runCount", { count: shown.settings.replications }),
          scenarios: t("experiments.scenarioCount", { count: shown.settings.scenarios.length }),
          horizon: duration(shown.settings.horizon),
          seeds: seedText(shown.settings.seeds),
          warmup: duration(shown.settings.warmup),
        })
      : t("experiments.summary", {
          runs: t("experiments.runCount", { count: shown.draft.replications }),
          horizon: duration(shown.draft.horizon),
          seeds:
            shown.draft.seedPolicy === "common"
              ? t("experiments.seedCommon")
              : t("experiments.seedIndependent"),
          warmup: duration(shown.draft.warmup),
        });
  return (
    <span
      className="min-w-0 flex-1 truncate text-12 text-muted-foreground tnum"
      data-handle="experiments:settings-summary"
      data-shown={shown.from}
    >
      {text}
    </span>
  );
}
