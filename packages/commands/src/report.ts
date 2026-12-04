import {
  type AdjustedTest,
  type ComparisonFamily,
  type Estimate,
  type ExperimentResult,
  metricKey,
  OBJECT_KIND_LABELS,
  type ObjectiveVerdict,
  type Project,
} from "@torvel/contracts";
import { compile, formatDistribution } from "@torvel/model";
import type { ProjectFiles } from "@torvel/persistence";
import { CHART_CSS, dashboardHtml, headlineKpis } from "./report-charts.ts";
import { experimentDashboardsHtml } from "./report-compare.ts";
import { esc } from "./report-svg.ts";
import type { RunRecord } from "./results.ts";

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toPrecision(5));

export function formatEstimate(e: Estimate): string {
  switch (e.kind) {
    case "empty":
      return "no data";
    case "insufficient":
      return `${num(e.mean)} (n=1, no interval)`;
    case "interval":
      return `${num(e.mean)} ± ${num(e.ci.halfWidth)} (95% CI, n=${e.n})`;
  }
}

/** "Holm-adjusted, 3 comparisons": the family every comparison verdict is judged in. */
export function familyPhrase(f: ComparisonFamily): string {
  return `Holm-adjusted, ${f.size} ${f.size === 1 ? "comparison" : "comparisons"}`;
}

const pct = (level: number) => `${Number((level * 100).toPrecision(4))}%`;

/** A comparison as judged: mean, interval at Holm's level, adjusted p and its family. */
export function formatTest(t: AdjustedTest): string {
  return `${num(t.mean)} ± ${num(t.interval.halfWidth)} (${pct(t.interval.level)} CI, adjusted p = ${num(t.adjustedP)}; ${familyPhrase(t.family)})`;
}

/** One sentence on the first objective; only a `best` verdict names a winner. */
export function verdictSentence(objective: string, v: ObjectiveVerdict): string {
  switch (v.kind) {
    case "best":
      return `Best observed on ${objective}: ${v.best.arm}, ${formatTest(v.best.test)} vs baseline (paired). Not a proven optimum.`;
    case "tie":
      return `Tie on ${objective}: ${v.tied.map((x) => x.arm).join(", ")} each improved on the baseline (${familyPhrase(v.family)}), and their paired differences from each other include zero.`;
    case "no-difference": {
      const family = v.family === null ? "" : ` (${familyPhrase(v.family)})`;
      switch (v.reason) {
        case "unchanged":
          return `${objective} did not change in any scenario: every paired difference is exactly zero. The metric may be limited by an input the scenarios leave alone, such as arrivals.`;
        case "within-noise":
          return `No scenario differed from the baseline on ${objective}${family}.`;
        case "worse":
          return `No scenario improved on the baseline on ${objective}; some are worse${family}.`;
        case "too-few-replications":
          return `No scenario improved on ${objective}${family}; some differences rest on one replication, which gives no interval.`;
      }
      break;
    }
    case "no-candidate":
      return `No candidate was compared on ${objective}: every one is infeasible, failed or has no paired data.`;
  }
}

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const th = head.map((h) => `<th>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

const LIMITATIONS = [
  "Results are estimates from a finite number of independent replications; confidence intervals assume replications are independent and need at least two.",
  "Transport is an abstraction (time, distance/speed, or layout path length/speed); it does not model vehicle dynamics or collisions.",
  "Statistics cover the observation window [warm-up, horizon). A warm-up does not by itself guarantee steady state.",
  "Model inputs marked estimated or unknown in the assumption register carry their own uncertainty, which intervals do not include.",
];

function inputsSection(project: Project): string {
  const objects = project.model.objects.map((o) => {
    const params: string[] = [];
    for (const [key, value] of Object.entries(o)) {
      if (["id", "name", "kind", "description"].includes(key)) continue;
      if (value && typeof value === "object" && "kind" in value && "unit" in value) {
        params.push(
          `${key}: ${formatDistribution(value as Parameters<typeof formatDistribution>[0])}`,
        );
      } else params.push(`${key}: ${JSON.stringify(value)}`);
    }
    return [o.id, OBJECT_KIND_LABELS[o.kind].label, o.name, params.join("; ")];
  });
  const assumptions = project.model.assumptions.map((a) => [
    a.id,
    a.status,
    a.statement,
    a.subject ? `${a.subject.objectId}${a.subject.field ? `.${a.subject.field}` : ""}` : "",
    a.source ?? "",
  ]);
  const scenarios = project.scenarios.map((s) => [
    s.id,
    s.name,
    s.patches
      .map((p) => `${p.objectId}.${p.path.join(".")} = ${JSON.stringify(p.value)}`)
      .join("; ") || "(none)",
  ]);
  return `<h2>Inputs</h2>${table(["Object", "Type", "Name", "Parameters"], objects)}
<h3>Assumptions</h3>${assumptions.length ? table(["Id", "Status", "Statement", "Subject", "Source"], assumptions) : "<p>No assumptions recorded.</p>"}
<h3>Scenarios</h3>${scenarios.length ? table(["Id", "Name", "Patches"], scenarios) : "<p>Baseline only.</p>"}`;
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}th,td{border:1px solid #ddd;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f5f5f5}code{font-family:ui-monospace,monospace}${CHART_CSS}</style>
</head><body>${body}</body></html>
`;
}

/** Each user statistic of the run: its kind, metrics as mean ± 95% half-width, and definition. */
function statisticsSection(run: RunRecord, project: Project): string {
  const defined = project.model.statistics ?? [];
  const ids = [...new Set(run.replications.flatMap((r) => Object.keys(r.statistics ?? {})))].sort();
  if (ids.length === 0) return "";
  const rows = ids.map((id) => {
    const s = defined.find((x) => x.id === id);
    const metrics = Object.entries(run.summary.metrics)
      .filter(([k]) => k.startsWith(`statistic.${id}.`))
      .map(([k, e]) => `${k.slice(k.lastIndexOf(".") + 1)} ${formatEstimate(e)}`);
    const definition =
      s === undefined
        ? "(no longer in the model)"
        : s.kind === "tally"
          ? `${s.value} per entity accepted by ${s.at}${s.when ? ` when ${s.when}` : ""}`
          : `${s.value}, time-weighted`;
    return [s?.name ?? id, s?.kind ?? "", definition, metrics.join("; ")];
  });
  return `<h2>User statistics</h2>${table(["Statistic", "Kind", "Definition", "Mean ± 95% CI half-width"], rows)}`;
}

/** Self-contained HTML report (no scripts, no remote resources) for one simulation run. */
export function runReportHtml(run: RunRecord, files: ProjectFiles, generatedAt: string): string {
  const { project, layout } = files;
  const m = run.manifest;
  // The manifest hashes the run's effective model (its scenario, path lengths resolved): compare
  // it with the current project compiled the same way, never with the base model's hash.
  const now = compile(project, { scenario: m.scenario, layout });
  const matches = now.ok && now.modelHash === m.modelHash;
  const metrics = Object.entries(run.summary.metrics).map(([k, e]) => [k, formatEstimate(e)]);
  const warnings = run.summary.warnings.map((w) => `${w.code}: ${w.message}`);
  return page(
    `${project.name} — run ${run.runId}`,
    `<h1>${esc(project.name)}: scenario ${esc(m.scenario)}</h1>
<p>Run <code>${esc(run.runId)}</code>, status ${esc(m.status)}, ${run.summary.replications} replication(s).</p>
<h2>Key results</h2>${headlineKpis(run, project.model)}
${(project.dashboards ?? []).map((d) => dashboardHtml(run, project.model, d)).join("\n")}
${statisticsSection(run, project)}
${inputsSection(project)}
<h2>Run configuration</h2>${table(
      ["Setting", "Value"],
      [
        ["Horizon", `${m.settings.horizon.value} ${m.settings.horizon.unit}`],
        ["Warm-up", `${m.settings.warmup.value} ${m.settings.warmup.unit}`],
        ["Replications", String(m.seeds.length)],
        ["Seeds", m.seeds.join(", ")],
        ["Engine", m.engineVersion],
        ["RNG", m.rngAlgorithm],
        ["Tick", `${m.tickMs} ms`],
        ["Model hash", m.modelHash],
        [
          "Patches in force",
          m.patches === undefined
            ? "not recorded (run made before runs kept their patches)"
            : m.patches
                .map((p) => `${p.objectId}.${p.path.join(".")} = ${JSON.stringify(p.value)}`)
                .join("; ") || "none (baseline)",
        ],
        ["Project schema", String(m.projectSchemaVersion)],
      ],
    )}
<h2>Results and uncertainty</h2>${table(["Metric", "Mean ± 95% CI half-width"], metrics)}
<p>Entity conservation ${run.summary.conservationBalanced ? "balanced in every replication" : "NOT balanced in some replication"}.</p>
<h2>Limitations</h2><ul>${[...LIMITATIONS, ...warnings].map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<h2>Provenance</h2>${table(
      ["Item", "Value"],
      [
        ["Generated", generatedAt],
        ["Run id", run.runId],
        ["Current model matches run", matches ? "yes" : "no — the model changed after this run"],
      ],
    )}
<h3>Metric definitions</h3>${table(
      ["Metric", "Kind", "Unit", "Definition"],
      m.metricDefinitions.map((d) => [d.label, d.kind, d.unit, d.definition]),
    )}`,
  );
}

/** HTML report for an experiment: inputs, arms, paired differences, ranking and assumptions. */
export function experimentReportHtml(
  id: string,
  result: ExperimentResult,
  project: Project,
  generatedAt: string,
): string {
  const d = result.definition;
  const arms = result.arms.flatMap((a) =>
    a.summaries.map((s) => [
      a.id,
      a.role,
      s.metric,
      formatEstimate(s.estimate),
      s.difference ? formatEstimate(s.difference.estimate) : "—",
      s.test ? `${formatTest(s.test)}${s.test.significant ? ", significant" : ""}` : "—",
      a.feasibility.status,
    ]),
  );
  const assumptions = Object.entries(result.assumptions).map(
    ([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`,
  );
  return page(
    `${project.name} — experiment ${d.name}`,
    `<h1>${esc(project.name)}: experiment ${esc(d.name)}</h1>
<p>Experiment <code>${esc(id)}</code>, status ${esc(result.status)}, ${result.arms.length} arm(s) × ${d.replications} replication(s), common seeds ${esc(result.seeds.join(", "))}.</p>
${inputsSection(project)}
<h2>Run configuration</h2>${table(
      ["Setting", "Value"],
      [
        ["Horizon", `${d.horizon.value} ${d.horizon.unit}`],
        ["Warm-up", `${d.warmup.value} ${d.warmup.unit}`],
        ["Baseline", d.baseline],
        [
          "Engines",
          [...new Set(result.arms.map((a) => a.manifest?.engineVersion ?? "n/a"))].join(", "),
        ],
      ],
    )}
<h2>Results and uncertainty</h2>${table(["Arm", "Role", "Metric", "Mean ± 95% CI", "Paired difference vs baseline (unadjusted)", "Judged vs baseline (Holm)", "Feasibility"], arms)}
${
  result.ranking
    ? `<h3>Ranking</h3><p>${esc(verdictSentence(result.ranking.objectives.map((o) => metricKey(o.metric))[0] ?? "", result.ranking.verdict))}</p><p>${esc(result.ranking.statement)}</p>${table(
        ["Rank", "Arm", "Feasibility"],
        result.ranking.entries.map((e) => [String(e.rank), e.arm, e.feasibility]),
      )}`
    : ""
}
${experimentDashboardsHtml(result, project.model, project.dashboards ?? [])}
<h2>Limitations</h2><ul>${LIMITATIONS.map((l) => `<li>${esc(l)}</li>`).join("")}${assumptions.join("")}</ul>
<h2>Provenance</h2>${table(
      ["Item", "Value"],
      [
        ["Generated", generatedAt],
        ["Experiment", id],
      ],
    )}`,
  );
}
