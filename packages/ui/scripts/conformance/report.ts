/**
 * Turns per-scenario findings into the machine-readable report, the ratchet comparison against
 * the committed baseline and the Markdown summary in docs/audits/conformance.md.
 */
import { type Finding, RULE_IDS, type RuleId } from "./rules.ts";

export interface LocatedFinding extends Finding {
  readonly selector: string;
  readonly text: string | null;
}

export interface ScenarioResult {
  /** `<scenario id>@<theme>@<width>x<height>`. */
  readonly key: string;
  readonly id: string;
  readonly surface: string;
  readonly state: string;
  readonly theme: "dark" | "light";
  readonly viewport: { readonly width: number; readonly height: number };
  readonly screenshot: string | null;
  readonly elements: number;
  readonly findings: readonly LocatedFinding[];
  /** Set when the scenario could not be reached; it then counts nothing. */
  readonly error: string | null;
  readonly ms: number;
}

export type RuleCounts = Readonly<Record<RuleId, number>>;

export interface Offender {
  readonly rule: RuleId;
  readonly selector: string;
  readonly property: string;
  readonly value: string;
  readonly nearest: string;
  /** Findings across all scenarios. */
  readonly count: number;
  readonly scenarios: number;
  readonly example: string | null;
}

export interface Report {
  readonly generatedAt: string;
  readonly scenarios: readonly ScenarioResult[];
  readonly counts: RuleCounts;
  readonly offenders: readonly Offender[];
}

export const zeroCounts = (): Record<RuleId, number> =>
  Object.fromEntries(RULE_IDS.map((r) => [r, 0])) as Record<RuleId, number>;

export function countByRule(results: readonly ScenarioResult[]): RuleCounts {
  const counts = zeroCounts();
  for (const r of results) for (const f of r.findings) counts[f.rule]++;
  return counts;
}

/** Findings grouped by rule, selector, property and value; most frequent first. */
export function offenders(results: readonly ScenarioResult[]): Offender[] {
  const groups = new Map<
    string,
    { o: Omit<Offender, "count" | "scenarios">; count: number; keys: Set<string> }
  >();
  for (const r of results)
    for (const f of r.findings) {
      const k = [f.rule, f.selector, f.property, f.value].join("\u0000");
      const g = groups.get(k) ?? {
        o: {
          rule: f.rule,
          selector: f.selector,
          property: f.property,
          value: f.value,
          nearest: f.nearest,
          example: f.text,
        },
        count: 0,
        keys: new Set<string>(),
      };
      g.count++;
      g.keys.add(r.key);
      groups.set(k, g);
    }
  return [...groups.values()]
    .map((g) => ({ ...g.o, count: g.count, scenarios: g.keys.size }))
    .sort(
      (a, b) =>
        b.count - a.count || b.scenarios - a.scenarios || a.selector.localeCompare(b.selector),
    );
}

export function buildReport(results: readonly ScenarioResult[], now = new Date()): Report {
  return {
    generatedAt: now.toISOString(),
    scenarios: results,
    counts: countByRule(results),
    offenders: offenders(results),
  };
}

export interface Baseline {
  /** Scenario keys the counts were measured over; a changed catalogue needs a new baseline. */
  readonly scenarios: number;
  readonly counts: RuleCounts;
}

export interface RatchetResult {
  readonly ok: boolean;
  readonly increased: readonly { rule: RuleId; was: number; now: number }[];
  readonly decreased: readonly { rule: RuleId; was: number; now: number }[];
}

/** Fails only when a rule's count rises above the baseline (or a rule has no baseline yet). */
export function ratchet(counts: RuleCounts, baseline: Baseline): RatchetResult {
  const increased: { rule: RuleId; was: number; now: number }[] = [];
  const decreased: { rule: RuleId; was: number; now: number }[] = [];
  for (const rule of RULE_IDS) {
    const was = baseline.counts[rule] ?? 0;
    const now = counts[rule];
    if (now > was) increased.push({ rule, was, now });
    else if (now < was) decreased.push({ rule, was, now });
  }
  return { ok: increased.length === 0, increased, decreased };
}

const RULE_MEANING: Readonly<Record<RuleId, string>> = {
  "colour-token":
    "background, text, SVG fill/stroke and outline colours are theme tokens, ramp colours, or a token at an alpha the tokens declare",
  "border-strength":
    "borders (and 1px hairlines drawn as shadows) use `line`, `line-strong` or `line-control`",
  "accent-role": "violet only on selected, focused or primary elements",
  "green-run": "the Run colours only inside the Run control",
  "type-floor": "no text below 11px",
  "type-scale": "font sizes on the 11/12/13/15/20/32/56 scale",
  "type-weight": "font weights the typography tokens declare",
  radius: "radii from the radius scale, or a full pill",
  shadow: "box shadows are elevation tokens (accent focus rings and hairlines aside)",
  "spacing-grid": "padding and gaps on the spacing scale or the 4px grid",
  contrast: "text reaches WCAG AA (4.5:1, 3:1 large) over its composited background",
  eyebrow: "no small uppercase or tracked-capital labels",
  truncation: "clipped text has a title, accessible name or tooltip with the full text",
};

const METHOD: readonly string[] = [
  "## How it works",
  "",
  "- **Catalogue** (`apps/web/scripts/conformance/scenarios.ts`): typed (surface, state) scenarios. Kit scenarios render one fixture full-bleed in the dev-only `apps/web/kit-states.html?fixture=<id>&theme=<t>` (every kit specimen plus disabled, invalid, long-text and meter-tone fixtures in `apps/web/src/kit/states/fixtures.tsx`). App scenarios open the workspace on the built-in sample, a scratch `apps/server` on a copy of the production-line sample, or an unreachable server, and drive it by `data-handle`. Every scenario renders in dark and light at 1280×720; layout scenarios again at 1024×640. A test fails when a kit specimen has no scenario.",
  "- **Scanner** (`packages/ui/scripts/conformance/`): headless Chrome over CDP (no dependencies), motion off and reduced motion emulated. `collect.ts` walks every visible element and records computed styles and role facts (selected, focus-visible, primary, Run, disabled, nearest `data-theme`); `rules.ts` judges them against the token set built from `tokens.ts` plus the DESIGN.md frontmatter recipes (`token-set.ts`). Rules are unit-tested in `packages/ui/test/conformance.test.ts`.",
  "- **Ratchet**: `apps/web/scripts/conformance/baseline.json` holds today's count per rule. `pnpm check:conformance` fails when any count rises, or when a scenario cannot be reached (a renamed handle must update the catalogue, not hide findings). When counts fall, `--update-baseline` locks the gain in.",
  "- **Opting in**: violet on an element that is a real selection or active tool but carries none of the ARIA or data attributes the scanner reads can say so with `data-accent-role`; a Run control outside the toolbar and experiments with `data-run-role`. Both are greppable, so the exceptions stay countable. Three roles are built in rather than opted into: elements inside the `Logo` component's `[data-brand-mark]` root may carry the accent (DESIGN.md \"Logo\": the outlined module is the brand's one use of violet; accent-role only), elements inside a `BrandLogo` (`[data-third-party-logo]`) keep their owner's colours (colour-token only), and an `aria-invalid` control or the frame around one may draw its frame in `danger` (border-strength only).",
  "",
];

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The summary written to docs/audits/conformance.md. */
export function renderMarkdown(
  report: Report,
  options: {
    baseline: Baseline | null;
    reportPath: string;
    shotsDir: string;
    seconds: number;
    top?: number;
  },
): string {
  const ok = report.scenarios.filter((s) => s.error === null);
  const failed = report.scenarios.filter((s) => s.error !== null);
  const lines: string[] = [];
  lines.push("# Design conformance");
  lines.push("");
  lines.push(
    `Generated by \`pnpm check:conformance\` on ${report.generatedAt.slice(0, 10)}. Do not edit by hand: rerun with \`--write-doc\`. ${ok.length} scenario renders (${failed.length} unreachable) in ${options.seconds.toFixed(0)} s. Full report: \`${options.reportPath}\`; screenshots: \`${options.shotsDir}\`.`,
  );
  lines.push("");
  lines.push(...METHOD);
  lines.push("## Violations per rule");
  lines.push("");
  lines.push("| Rule | What it checks | Count | Baseline | Renders hit |");
  lines.push("| ---- | -------------- | ----: | -------: | ----------: |");
  for (const rule of RULE_IDS) {
    const hit = new Set(
      report.scenarios.filter((s) => s.findings.some((f) => f.rule === rule)).map((s) => s.key),
    ).size;
    lines.push(
      `| \`${rule}\` | ${RULE_MEANING[rule]} | ${report.counts[rule]} | ${options.baseline?.counts[rule] ?? "–"} | ${hit} |`,
    );
  }
  const total = RULE_IDS.reduce((n, r) => n + report.counts[r], 0);
  lines.push(`| **Total** | | **${total}** | | |`);
  lines.push("");
  lines.push(`## Worst ${options.top ?? 25} offenders`);
  lines.push("");
  lines.push(
    "Grouped by rule, element path, property and value; count is elements across all scenario renders.",
  );
  lines.push("");
  lines.push("| # | Rule | Element | Property | Value | Nearest token | Count | Renders |");
  lines.push("| -: | ---- | ------- | -------- | ----- | ------------- | ----: | ------: |");
  report.offenders.slice(0, options.top ?? 25).forEach((o, i) => {
    lines.push(
      `| ${i + 1} | \`${o.rule}\` | \`${cell(o.selector)}\` | ${o.property} | \`${cell(o.value)}\` | ${cell(o.nearest)} | ${o.count} | ${o.scenarios} |`,
    );
  });
  lines.push("");
  lines.push("## Coverage of the states.md matrix");
  lines.push("");
  lines.push("States each surface is rendered in (both themes; narrow = also at 1024×640).");
  lines.push("");
  lines.push("| Surface | States |");
  lines.push("| ------- | ------ |");
  const cover = new Map<string, Set<string>>();
  for (const s of report.scenarios) {
    const set = cover.get(s.surface) ?? new Set<string>();
    set.add(s.viewport.width < 1280 ? "narrow" : s.state);
    cover.set(s.surface, set);
  }
  for (const [surface, states] of cover) lines.push(`| ${surface} | ${[...states].join(", ")} |`);
  lines.push("");
  lines.push("## Per scenario");
  lines.push("");
  lines.push("| Scenario | Theme | Viewport | Elements | Findings | Top rules |");
  lines.push("| -------- | ----- | -------- | -------: | -------: | --------- |");
  for (const s of report.scenarios) {
    const byRule = new Map<string, number>();
    for (const f of s.findings) byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);
    const top = [...byRule.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([r, n]) => `${r} ${n}`)
      .join(", ");
    lines.push(
      `| ${s.id} | ${s.theme} | ${s.viewport.width}×${s.viewport.height} | ${s.elements} | ${s.error ? "unreachable" : s.findings.length} | ${s.error ? cell(s.error.slice(0, 80)) : top} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
