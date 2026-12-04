/**
 * The state catalogue for the design conformance scan: one entry per (surface, state) cell of
 * docs/audits/states.md that can be reached deterministically. Kit scenarios render a fixture
 * in kit-states.html; app scenarios open the workspace (the built-in sample, a scratch server,
 * or an unreachable server) and drive it by `data-handle`. The runner renders each in both
 * themes at 1280×720, and `layout` scenarios again at 1024×640.
 */
import type { KitFixtureId } from "../../src/kit/states/fixtures.tsx";
import type { DockTab, WorkspaceTab } from "../../src/state/ui-store.ts";
import type { Modifier } from "./cdp.ts";

/** Rows of the states.md matrix, plus the kit gallery. */
export const SURFACES = [
  "Kit component",
  "Toolbar",
  "Run controls",
  "Projects tree",
  "Palette panel",
  "Insert popover",
  "Command palette",
  "Properties: model",
  "Properties: Source",
  "Properties: Queue",
  "Properties: Service",
  "Properties: Select Output",
  "Properties: Sink",
  "Properties: ResourcePool",
  "Field: number",
  "Field: expression + unit",
  "Process canvas: nodes",
  "Layout",
  "3D",
  "Run strip",
  "Timeline",
  "Dock: Run tab KPI cells",
  "Problems",
  "Console",
  "Agent activity feed",
  "Agent access popover",
  "Experiments: setup",
  "Experiments: progress",
  "Results",
  "Dynamics: stock and flow",
  "Dynamics: statecharts",
  "Dialogs",
  "Table editor",
  "Empty project",
  "Boot / connecting / offline",
] as const;
export type Surface = (typeof SURFACES)[number];

/** Columns of the states.md matrix. `narrow` is not listed: layout scenarios also run at 1024×640. */
export const STATES = [
  "empty",
  "idle",
  "run",
  "pause",
  "finish",
  "error",
  "disabled",
  "ro-in-run",
  "hover",
  "focus",
  "pressed",
  "selected",
  "multi",
  "long",
  "agent",
  "offline",
  "open",
] as const;
export type State = (typeof STATES)[number];

/** `Mod` is the platform command key (⌘ on macOS, Ctrl elsewhere), as in the keymaps. */
export type StepModifier = Modifier | "Mod";

export type Step =
  | { readonly do: "click"; readonly target: string; readonly mods?: readonly StepModifier[] }
  | { readonly do: "hover"; readonly target: string }
  | { readonly do: "press"; readonly target: string }
  | { readonly do: "focus"; readonly target: string }
  | { readonly do: "key"; readonly key: string; readonly mods?: readonly StepModifier[] }
  | { readonly do: "type"; readonly text: string }
  | { readonly do: "wait"; readonly ms: number }
  | { readonly do: "waitFor"; readonly target: string };

export type Backend = "sample" | "server" | "dynamics" | "offline";

export type Source =
  | { readonly kind: "kit"; readonly fixture: KitFixtureId }
  | {
      readonly kind: "app";
      /** `dynamics`: a scratch server whose project has a statechart and a stock-and-flow model. */
      readonly backend: Backend;
      readonly tab?: WorkspaceTab;
      readonly dockTab?: DockTab;
    };

/**
 * Geometry the scan asserts after the steps, besides the token rules:
 *  - `fitsViewport`: the element lies inside the window and nothing in it is clipped without a
 *    scroller (a dialog taller than a 1024×640 window failed both).
 *  - `sameLeft`: the element's left edge is the same in every scenario of the `group`, per theme
 *    and window size (Run moved 60 px when a run started).
 */
export type LayoutCheck =
  | { readonly kind: "fitsViewport"; readonly target: string }
  | { readonly kind: "sameLeft"; readonly target: string; readonly group: string };

export interface Scenario {
  readonly id: string;
  readonly surface: Surface;
  readonly state: State;
  readonly source: Source;
  readonly steps?: readonly Step[];
  /** Also render at 1024×640. */
  readonly layout?: true;
  readonly checks?: readonly LayoutCheck[];
}

export const VIEWPORTS = {
  default: { width: 1280, height: 720 },
  narrow: { width: 1024, height: 640 },
} as const;

/** `[data-handle="…"]`, so steps read as the handles the components register. */
export const h = (handle: string) => `[data-handle="${handle}"]`;

/** Every kit fixture, idle. The type makes a fixture id that does not exist an error. */
export const KIT_FIXTURES_SCANNED = [
  "button",
  "iconButton",
  "fileButton",
  "pressable",
  "input",
  "numberInput",
  "select",
  "segmented",
  "switch",
  "badge",
  "statusDot",
  "kbd",
  "tooltip",
  "tabs",
  "meter",
  "stat",
  "sparkline",
  "section",
  "tree",
  "menu",
  "dialog",
  "slider",
  "elevation",
  "colorRoles",
  "popover",
  "logo",
  "icon",
  "brandLogo",
  "runStatus",
  "bounded",
  "fieldStates",
  "disabled",
  "numberInvalid",
  "longText",
  "meterTones",
  "alert",
  "card",
  "collapsible",
  "colourRamps",
  "command",
  "contextMenu",
  "fieldParts",
  "floatingDock",
  "panel",
  "resizable",
  "scrollArea",
  "separator",
  "table",
  "toast",
  "stepGroup",
  "askCard",
  "changeDiff",
  "taskNotice",
  "working",
  "swapLabel",
  "askBusy",
  "askSettled",
  "stepsLong",
] as const satisfies readonly KitFixtureId[];

/** Kit fixtures that stand for an app surface in the states.md matrix. */
const FIXTURE_SURFACE: Partial<Record<KitFixtureId, Surface>> = {
  numberInput: "Field: number",
  numberInvalid: "Field: number",
  fieldStates: "Field: expression + unit",
  stepGroup: "Agent activity feed",
  stepsLong: "Agent activity feed",
  askCard: "Agent activity feed",
  askBusy: "Agent activity feed",
  askSettled: "Agent activity feed",
  changeDiff: "Agent activity feed",
};

const kit = (
  fixture: KitFixtureId,
  state: State,
  steps?: readonly Step[],
  options: { id?: string; surface?: Surface; layout?: true; checks?: readonly LayoutCheck[] } = {},
): Scenario => ({
  id: options.id ?? `kit.${fixture}.${state}`,
  surface: options.surface ?? FIXTURE_SURFACE[fixture] ?? "Kit component",
  state,
  source: { kind: "kit", fixture },
  ...(steps ? { steps } : {}),
  ...(options.layout ? { layout: true } : {}),
  ...(options.checks ? { checks: options.checks } : {}),
});

/** The open dialog popup (kit Dialog, shadcn `dialog-content`). */
export const DIALOG = '[data-slot="dialog-content"]';
const fits = (target = DIALOG): readonly LayoutCheck[] => [{ kind: "fitsViewport", target }];

const KIT_STATES: readonly Scenario[] = [
  ...KIT_FIXTURES_SCANNED.map((f) =>
    kit(
      f,
      f === "disabled" || f === "askBusy"
        ? "disabled"
        : f === "longText" || f === "stepsLong"
          ? "long"
          : "idle",
    ),
  ),
  kit("button", "hover", [{ do: "hover", target: h("kit:secondary") }]),
  kit("button", "focus", [{ do: "focus", target: h("kit:secondary") }]),
  kit("button", "pressed", [{ do: "press", target: h("kit:primary") }]),
  kit("button", "focus", [{ do: "focus", target: h("kit:run") }], { id: "kit.button.focus-run" }),
  kit("iconButton", "hover", [
    { do: "hover", target: "main button" },
    { do: "wait", ms: 700 },
  ]),
  kit("pressable", "hover", [{ do: "hover", target: "main button" }]),
  kit("input", "focus", [{ do: "focus", target: "main input" }]),
  kit("numberInput", "focus", [{ do: "focus", target: "main input" }]),
  kit("numberInvalid", "error", [
    { do: "click", target: "main input" },
    { do: "key", key: "a", mods: ["Mod"] },
    { do: "type", text: "0" },
  ]),
  kit("select", "open", [{ do: "click", target: "main [role=combobox]" }]),
  kit("segmented", "hover", [{ do: "hover", target: h("segment:fast") }]),
  kit("segmented", "focus", [{ do: "focus", target: h("segment:slow") }]),
  kit("switch", "focus", [{ do: "focus", target: "main [role=switch]" }]),
  kit("tooltip", "open", [
    { do: "hover", target: "main button" },
    { do: "wait", ms: 700 },
  ]),
  kit("tabs", "focus", [{ do: "focus", target: h("tab:process") }]),
  kit("tree", "hover", [{ do: "hover", target: "main [role=treeitem]:not([aria-selected=true])" }]),
  kit("tree", "focus", [{ do: "focus", target: "main [role=treeitem][aria-selected=true]" }]),
  kit("menu", "open", [{ do: "click", target: "main button" }]),
  kit("dialog", "open", [{ do: "click", target: "main button" }], {
    layout: true,
    checks: fits(),
  }),
  kit("popover", "open", [{ do: "click", target: "main button" }]),
  kit("slider", "focus", [{ do: "focus", target: "main [role=slider], main input[type=range]" }]),
  kit("stepGroup", "hover", [{ do: "hover", target: h("kit:steps") }]),
  kit("stepGroup", "focus", [{ do: "focus", target: h("kit:steps") }]),
  kit("askCard", "agent", [{ do: "focus", target: h("kit:ask:accept") }]),
  kit("askCard", "pressed", [{ do: "press", target: h("kit:ask:reject") }]),
  kit("stepsLong", "open", [{ do: "click", target: h("kit:steps-long") }]),
  kit("taskNotice", "hover", [{ do: "hover", target: h("kit:notice") }]),
  kit("taskNotice", "finish", [
    { do: "click", target: h("kit:show-notice") },
    { do: "waitFor", target: '[data-slot="task-notice"][data-outcome="finished"]' },
  ]),
  kit("disabled", "hover", [
    { do: "hover", target: h("kit:secondary") },
    { do: "wait", ms: 700 },
  ]),
];

const node = (id: string) => h(`canvas:node:${id}`);
/** Selects the inspection router, routes it by condition and focuses the empty condition. */
const ROUTE_BY_CONDITION: readonly Step[] = [
  { do: "click", target: h("tree:route_inspect") },
  { do: "waitFor", target: h("segment:condition") },
  { do: "click", target: h("segment:condition") },
  { do: "waitFor", target: h("props:router.condition") },
  { do: "click", target: h("props:router.condition") },
];

/** Opens the Data group in the project tree and makes a new, empty table in the editor. */
const NEW_TABLE: readonly Step[] = [
  { do: "click", target: h("tree:group:data") },
  { do: "click", target: h("tree:data:new") },
  { do: "waitFor", target: h("table:addRow") },
];

const app = (
  id: string,
  surface: Surface,
  state: State,
  extra: {
    tab?: WorkspaceTab;
    dockTab?: DockTab;
    backend?: Backend;
    steps?: readonly Step[];
    layout?: true;
    checks?: readonly LayoutCheck[];
  } = {},
): Scenario => ({
  id: `app.${id}`,
  surface,
  state,
  source: {
    kind: "app",
    backend: extra.backend ?? "sample",
    ...(extra.tab ? { tab: extra.tab } : {}),
    ...(extra.dockTab ? { dockTab: extra.dockTab } : {}),
  },
  ...(extra.steps ? { steps: extra.steps } : {}),
  ...(extra.layout ? { layout: true } : {}),
  ...(extra.checks ? { checks: extra.checks } : {}),
});

const RUN = h("toolbar:run.toggle");

/** The segregation statechart's first transition, whose condition is stored in the old form. */
const GUARD: readonly Step[] = [
  { do: "waitFor", target: h("segment:statechart") },
  { do: "click", target: h("segment:statechart") },
  { do: "waitFor", target: '[data-testid="rf__edge-tr:resident:0"]' },
  // The diagram fits itself to the pane once it has measured its nodes; a click before then misses.
  { do: "wait", ms: 1200 },
  { do: "click", target: '[data-testid="rf__edge-tr:resident:0"] .react-flow__edge-interaction' },
  { do: "waitFor", target: h("dynamics:condition") },
];

/** The Bass model's adoption flow, its equation field focused. */
const EQUATION: readonly Step[] = [
  { do: "waitFor", target: h("dynamics:node:adoption") },
  { do: "click", target: h("dynamics:node:adoption") },
  { do: "waitFor", target: h("dynamics:equation") },
  { do: "click", target: h("dynamics:equation") },
];
/** Run stays under the pointer whatever the run is doing. */
const RUN_STAYS: readonly LayoutCheck[] = [{ kind: "sameLeft", target: RUN, group: "run-button" }];
const run = (ms = 1500): Step[] => [
  { do: "click", target: RUN },
  { do: "wait", ms },
];

const LANES = h("timeline:lanes");
/**
 * Opens the dock on the Timeline tab. The minimap is switched off first (M): the shorter stage
 * brings it up, and these scenarios scan the timeline, not the canvas overlays.
 */
const TIMELINE: Step[] = [
  { do: "key", key: "m" },
  { do: "click", target: h("dock:toggle") },
  { do: "waitFor", target: h("timeline:empty") },
];
/** A run recorded for two seconds, then paused. */
const RECORDED: Step[] = [
  ...TIMELINE,
  ...run(2000),
  { do: "click", target: RUN },
  { do: "waitFor", target: LANES },
];
/** The Timeline dock tab: every run phase, plus hover, selection and keyboard focus. */
const TIMELINE_STATES: readonly Scenario[] = [
  app("timeline-empty", "Timeline", "empty", {
    dockTab: "timeline",
    steps: TIMELINE,
    layout: true,
  }),
  app("timeline-running", "Timeline", "run", {
    dockTab: "timeline",
    steps: [...TIMELINE, ...run(2000), { do: "waitFor", target: LANES }],
    layout: true,
  }),
  app("timeline-paused", "Timeline", "pause", { dockTab: "timeline", steps: RECORDED }),
  app("timeline-stopped", "Timeline", "finish", {
    dockTab: "timeline",
    steps: [...RECORDED, { do: "click", target: h("toolbar:run.stop") }, { do: "wait", ms: 300 }],
  }),
  app("timeline-hover", "Timeline", "hover", {
    dockTab: "timeline",
    steps: [...RECORDED, { do: "hover", target: LANES }, { do: "wait", ms: 200 }],
  }),
  app("timeline-selected", "Timeline", "selected", {
    dockTab: "timeline",
    steps: [...RECORDED, { do: "click", target: h("timeline:label:proc_cutting") }],
  }),
  app("timeline-focus", "Timeline", "focus", {
    dockTab: "timeline",
    steps: [...RECORDED, { do: "focus", target: h("timeline:axis") }],
  }),
];

const APP_STATES: readonly Scenario[] = [
  app("idle", "Toolbar", "idle", { layout: true, checks: RUN_STAYS }),
  app("running", "Run controls", "run", { steps: run(), layout: true, checks: RUN_STAYS }),
  app("paused", "Run strip", "pause", {
    steps: [...run(1200), { do: "click", target: RUN }, { do: "wait", ms: 300 }],
    layout: true,
    checks: RUN_STAYS,
  }),
  app("stopped", "Run controls", "finish", {
    steps: [...run(1200), { do: "click", target: h("toolbar:run.stop") }, { do: "wait", ms: 300 }],
    layout: true,
    checks: RUN_STAYS,
  }),
  app("focus-run", "Run controls", "focus", { steps: [{ do: "focus", target: RUN }] }),
  app("hover-node", "Process canvas: nodes", "hover", {
    steps: [{ do: "hover", target: node("proc_cutting") }],
  }),
  app("selected-source", "Properties: Source", "selected", {
    steps: [{ do: "click", target: node("src_arrivals") }],
    layout: true,
  }),
  app("selected-service", "Properties: Service", "selected", {
    steps: [{ do: "click", target: node("proc_cutting") }],
  }),
  app("selected-queue", "Properties: Queue", "selected", {
    steps: [{ do: "click", target: node("queue_buffer") }],
  }),
  app("selected-router", "Properties: Select Output", "selected", {
    steps: [{ do: "click", target: node("route_inspect") }],
  }),
  app("expr-suggest", "Properties: Select Output", "focus", {
    steps: [
      ...ROUTE_BY_CONDITION,
      { do: "type", text: "r" },
      { do: "waitFor", target: '[role="listbox"]' },
    ],
  }),
  app("expr-error", "Properties: Select Output", "error", {
    steps: [...ROUTE_BY_CONDITION, { do: "type", text: "size > 1" }, { do: "key", key: "Enter" }],
  }),
  app("expr-timing", "Properties: Service", "focus", {
    steps: [
      { do: "click", target: node("proc_cutting") },
      { do: "click", target: h("props:processor.duration") },
      { do: "key", key: "End" },
      { do: "type", text: " * r" },
      { do: "waitFor", target: '[role="listbox"]' },
    ],
  }),
  app("selected-sink", "Properties: Sink", "selected", {
    steps: [{ do: "click", target: node("sink_exit") }],
  }),
  app("selected-pool", "Properties: ResourcePool", "selected", {
    steps: [{ do: "click", target: node("pool_operators") }],
  }),
  app("multi-select", "Process canvas: nodes", "multi", {
    steps: [
      { do: "click", target: node("proc_cutting") },
      { do: "click", target: node("proc_assembly"), mods: ["Shift"] },
    ],
  }),
  app("properties-in-run", "Properties: Service", "ro-in-run", {
    steps: [{ do: "click", target: node("proc_cutting") }, ...run()],
  }),
  app("long-name", "Process canvas: nodes", "long", {
    steps: [
      { do: "click", target: node("src_arrivals") },
      { do: "waitFor", target: h("props:source.name") },
      { do: "click", target: h("props:source.name") },
      { do: "key", key: "a", mods: ["Mod"] },
      { do: "type", text: "Inbound parts from the north dock, mixed pallets, second shift" },
      { do: "key", key: "Enter" },
    ],
  }),
  app("command-palette", "Command palette", "open", {
    steps: [{ do: "key", key: "k", mods: ["Mod"] }],
    layout: true,
    checks: fits(),
  }),
  app("command-palette-empty", "Command palette", "empty", {
    steps: [
      { do: "key", key: "k", mods: ["Mod"] },
      { do: "type", text: "zzqqxx" },
    ],
  }),
  app("insert", "Insert popover", "open", {
    steps: [{ do: "key", key: "a", mods: ["Mod", "Shift"] }],
  }),
  app("palette", "Palette panel", "idle", {
    steps: [{ do: "click", target: h("palette:toggle") }],
  }),
  app("properties-model", "Properties: model", "idle", {
    steps: [{ do: "click", target: h("properties:open") }],
  }),
  app("properties-schedule", "Properties: model", "open", {
    steps: [
      { do: "click", target: h("properties:open") },
      { do: "click", target: h("props:schedules:add") },
      { do: "waitFor", target: h("props:schedule:schedule_1:shifts") },
    ],
  }),
  app("properties-setup", "Properties: Service", "open", {
    steps: [
      { do: "click", target: node("proc_cutting") },
      { do: "click", target: h("props:processor.setup.enabled") },
      { do: "waitFor", target: h("props:processor.setup.changeovers") },
    ],
  }),
  app("tree-hover", "Projects tree", "hover", {
    steps: [{ do: "hover", target: h("tree:proc_cutting") }],
  }),
  app("tree-focus", "Projects tree", "focus", {
    steps: [{ do: "focus", target: h("tree:proc_cutting") }],
  }),
  app("problems", "Problems", "idle", {
    steps: [{ do: "click", target: h("dock:strip:problems") }],
  }),
  app("console", "Console", "idle", { steps: [{ do: "click", target: h("dock:strip:console") }] }),
  app("console-running", "Console", "run", {
    steps: [{ do: "click", target: h("dock:strip:console") }, ...run()],
  }),
  app("agent-feed", "Agent activity feed", "idle", {
    steps: [{ do: "click", target: h("dock:strip:agent") }],
  }),
  app("strip-ruler", "Run strip", "run", { steps: run(), layout: true }),
  app("strip-ruler-hover", "Run strip", "hover", {
    steps: [...run(), { do: "hover", target: h("dock:strip:ruler") }],
  }),
  ...TIMELINE_STATES,
  app("kpis-running", "Dock: Run tab KPI cells", "run", {
    steps: [{ do: "click", target: h("dock:toggle") }, ...run()],
  }),
  app("layout", "Layout", "idle", {
    tab: "layout",
    steps: [{ do: "wait", ms: 1500 }],
    layout: true,
  }),
  app("layout-draw-menu", "Layout", "open", {
    tab: "layout",
    steps: [
      { do: "wait", ms: 1000 },
      { do: "click", target: h("plan:draw") },
      { do: "wait", ms: 300 },
    ],
  }),
  app("layout-run-movement-disabled", "Layout", "disabled", {
    tab: "layout",
    steps: [
      { do: "wait", ms: 1000 },
      { do: "hover", target: h("dock:movement.run") },
      { do: "wait", ms: 600 },
    ],
  }),
  app("3d", "3D", "idle", { tab: "3d", steps: [{ do: "wait", ms: 2500 }] }),
  app("experiments", "Experiments: setup", "idle", { tab: "experiments", layout: true }),
  app("experiments-running", "Experiments: progress", "run", {
    tab: "experiments",
    steps: [
      { do: "click", target: h("experiments:run") },
      { do: "wait", ms: 1000 },
    ],
  }),
  app("results-filled", "Results", "finish", {
    tab: "experiments",
    steps: [
      { do: "click", target: h("experiments:run") },
      { do: "waitFor", target: h("experiments:open-results") },
      { do: "click", target: h("experiments:open-results") },
      { do: "wait", ms: 1000 },
    ],
  }),
  app("results", "Results", "empty", {
    tab: "results",
    steps: [{ do: "wait", ms: 1000 }],
    layout: true,
  }),
  app("shortcuts", "Dialogs", "open", {
    steps: [{ do: "key", key: "?", mods: ["Shift"] }],
    layout: true,
    checks: fits(),
  }),
  app("settings", "Dialogs", "open", {
    steps: [{ do: "key", key: ",", mods: ["Mod"] }],
    layout: true,
    checks: fits(),
  }),
  app("table-empty", "Table editor", "empty", {
    steps: NEW_TABLE,
    layout: true,
    checks: fits(),
  }),
  app("table-rows", "Table editor", "idle", {
    steps: [
      ...NEW_TABLE,
      { do: "click", target: h("table:addRow") },
      { do: "click", target: h("table:addRow") },
      { do: "click", target: h("table:cell:1:0") },
      { do: "type", text: "42" },
      { do: "key", key: "Enter" },
    ],
    layout: true,
    checks: fits(),
  }),
  app("table-refused", "Table editor", "error", {
    steps: [
      ...NEW_TABLE,
      { do: "click", target: h("table:addRow") },
      { do: "click", target: h("table:cell:0:0") },
      { do: "type", text: "soon" },
      { do: "key", key: "Enter" },
    ],
  }),
  app("table-column", "Table editor", "open", {
    steps: [...NEW_TABLE, { do: "click", target: h("table:column:value") }],
  }),
  app("table-import", "Table editor", "focus", {
    steps: [...NEW_TABLE, { do: "click", target: h("table:import") }],
    layout: true,
    checks: fits(),
  }),
  app("empty", "Empty project", "empty", {
    steps: [
      { do: "click", target: node("src_arrivals") },
      { do: "key", key: "a", mods: ["Mod"] },
      { do: "key", key: "Delete" },
    ],
  }),
  app("server-idle", "Toolbar", "idle", { backend: "server" }),
  app("server-agent-access", "Agent access popover", "agent", {
    backend: "server",
    steps: [{ do: "click", target: h("toolbar:agent") }],
  }),
  app("offline-boot", "Boot / connecting / offline", "offline", { backend: "offline" }),
  // Dynamics live on the server. The scan shares one server across renders and themes, so these
  // only look: an edit here would change what every other render of the tab starts from.
  app("dynamics-empty", "Dynamics: stock and flow", "empty", {
    tab: "dynamics",
    backend: "server",
    steps: [{ do: "waitFor", target: h("dynamics:start") }],
    layout: true,
  }),
  app("dynamics-statechart", "Dynamics: statecharts", "empty", {
    tab: "dynamics",
    backend: "server",
    steps: [
      { do: "waitFor", target: h("segment:statechart") },
      { do: "click", target: h("segment:statechart") },
      { do: "waitFor", target: h("dynamics:start") },
    ],
  }),
  app("dynamics-plots", "Dynamics: stock and flow", "idle", {
    tab: "dynamics",
    backend: "server",
    steps: [
      { do: "waitFor", target: h("segment:plots") },
      { do: "click", target: h("segment:plots") },
      { do: "waitFor", target: h("dynamics:plots") },
    ],
  }),
  // The expression fields of the dynamics editors, on a project with a statechart and a
  // stock-and-flow model. They type but never commit (Enter on an invalid draft only moves the
  // caret), so the shared server is unchanged.
  app("dynamics-guard", "Dynamics: statecharts", "selected", {
    tab: "dynamics",
    backend: "dynamics",
    steps: GUARD,
  }),
  app("dynamics-guard-suggest", "Dynamics: statecharts", "focus", {
    tab: "dynamics",
    backend: "dynamics",
    steps: [
      ...GUARD,
      { do: "click", target: h("dynamics:condition") },
      { do: "key", key: "End" },
      { do: "type", text: " and gr" },
      { do: "waitFor", target: '[role="listbox"]' },
    ],
  }),
  app("dynamics-guard-error", "Dynamics: statecharts", "error", {
    tab: "dynamics",
    backend: "dynamics",
    steps: [
      ...GUARD,
      { do: "click", target: h("dynamics:condition") },
      { do: "key", key: "End" },
      { do: "type", text: " and size > 1" },
      { do: "key", key: "Enter" },
    ],
  }),
  app("dynamics-equation-suggest", "Dynamics: stock and flow", "focus", {
    tab: "dynamics",
    backend: "dynamics",
    steps: [
      ...EQUATION,
      { do: "key", key: "End" },
      { do: "type", text: " * im" },
      { do: "waitFor", target: '[role="listbox"]' },
    ],
  }),
  app("dynamics-equation-error", "Dynamics: stock and flow", "error", {
    tab: "dynamics",
    backend: "dynamics",
    steps: [
      ...EQUATION,
      { do: "key", key: "End" },
      { do: "type", text: " * (" },
      { do: "key", key: "Enter" },
    ],
  }),
];

export const SCENARIOS: readonly Scenario[] = [...KIT_STATES, ...APP_STATES];
