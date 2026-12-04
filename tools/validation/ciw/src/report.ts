import { ALPHA, type KpiComparison, type Verdict } from "./compare.ts";
import type { OracleVersions } from "./run-ciw.ts";
import { SEMANTIC_MAPPINGS } from "./semantics.ts";
import type { ValidModel } from "./spec.ts";

export interface ModelResult {
  readonly model: ValidModel;
  readonly replications: number;
  readonly comparisons: readonly KpiComparison[];
}

export interface RunReport {
  readonly date: string;
  readonly oracle: OracleVersions;
  readonly engineVersion: string;
  readonly results: readonly ModelResult[];
}

export function modelVerdict(r: ModelResult): Verdict["kind"] {
  const kinds = r.comparisons.map((c) => c.verdict.kind);
  if (kinds.includes("FAIL")) return "FAIL";
  if (kinds.includes("INCONCLUSIVE")) return "INCONCLUSIVE";
  return "PASS";
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
const num = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(1) : x.toPrecision(4));
const p = (x: number) => (x < 1e-4 ? "<1e-4" : x.toFixed(4));

function verdictText(v: Verdict): string {
  switch (v.kind) {
    case "PASS":
      return "PASS";
    case "FAIL":
      return `**FAIL** (${v.because.join(", ")})`;
    case "INCONCLUSIVE":
      return v.replicationsNeeded === null
        ? "INCONCLUSIVE (gap at or past margin)"
        : `INCONCLUSIVE (need ~${v.replicationsNeeded} reps)`;
  }
}

/** Markdown report. Numbers come only from `report`; prose is fixed. */
export function renderMarkdown(report: RunReport): string {
  const lines: string[] = [
    "# Tier 2 validation: Torvel vs Ciw",
    "",
    `- **Date**: ${report.date}`,
    `- **Oracle**: Ciw ${report.oracle.ciw} (MIT), numpy ${report.oracle.numpy}, networkx ${report.oracle.networkx}, Python ${report.oracle.python}`,
    `- **Engine**: Torvel engine ${report.engineVersion}`,
    "- **Regenerate**: `CIW_VENV=<venv with ciw==3.2.7> pnpm validate:ciw` (not part of `pnpm check`). Generated projects and Ciw scripts land in `tools/validation/ciw/out/`, raw results in `tools/validation/ciw/out/results.json`.",
    "",
    "Each model is one typed spec (`tools/validation/ciw/src/models.ts`) that emits both an Torvel project (parsed by the contracts schema) and a Ciw script. Both run the same horizon and warm-up with independent seeds; one value per replication per KPI is compared.",
    "",
    "## Method",
    "",
    `- **Equivalence of means**: Welch two one-sided tests (TOST). Margins relative to the Ciw mean: throughput and utilization ±2%, time in system, number in system and queue length ±5% (validation-data.md §6.2).`,
    "- **Real difference**: one-sided Welch test that |difference| exceeds the margin.",
    "- **Distribution**: two-sample Kolmogorov–Smirnov on per-replication values.",
    `- Each family is Holm-corrected within a model at α = ${ALPHA}; the tables show adjusted p-values.`,
    "- **PASS**: TOST rejects and neither KS nor the beyond-margin test rejects. **FAIL**: KS or beyond-margin rejects. **INCONCLUSIVE**: otherwise; the replications per simulator for 80% TOST power at the observed gap and spread is given.",
    "",
    "## Summary",
    "",
    "| Model | Replications | Verdict | KPIs PASS / FAIL / INCONCLUSIVE |",
    "| ----- | -----------: | ------- | ------------------------------- |",
  ];
  for (const r of report.results) {
    const count = (k: Verdict["kind"]) => r.comparisons.filter((c) => c.verdict.kind === k).length;
    lines.push(
      `| ${r.model.title} (\`${r.model.id}\`) | ${r.replications} | ${modelVerdict(r)} | ${count("PASS")} / ${count("FAIL")} / ${count("INCONCLUSIVE")} |`,
    );
  }
  lines.push("");
  for (const r of report.results) {
    const m = r.model;
    lines.push(
      `## ${m.title} (\`${m.id}\`)`,
      "",
      `${m.purpose} Horizon ${m.horizon} min, warm-up ${m.warmup} min, ${r.replications} replications each.`,
      "",
      "| KPI | Ciw mean (sd) | Torvel mean (sd) | Diff | 95% CI of diff | TOST p | Beyond p | KS D (p) | Verdict |",
      "| --- | ------------: | ----------------: | ---: | -------------- | -----: | -------: | -------- | ------- |",
    );
    for (const c of r.comparisons) {
      const unit = c.kpi.unit === "" ? "" : ` (${c.kpi.unit})`;
      lines.push(
        `| ${c.kpi.label}${unit} | ${num(c.ciw.mean)} (${num(c.ciw.sd)}) | ${num(c.torvel.mean)} (${num(c.torvel.sd)}) | ${pct(c.relDiff)} | ${pct(c.relCi95[0])} to ${pct(c.relCi95[1])} | ${p(c.tostP)} | ${p(c.beyondP)} | ${c.ks.d.toFixed(3)} (${p(c.ks.p)}) | ${verdictText(c.verdict)} |`,
      );
    }
    lines.push("");
  }
  lines.push("## Semantic mappings", "");
  for (const s of SEMANTIC_MAPPINGS) lines.push(`- **${s.topic}**: ${s.mapping}`);
  lines.push("");
  return lines.join("\n");
}
