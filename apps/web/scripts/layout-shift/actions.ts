/**
 * What the layout-shift scan replays: every user action that changes what the workspace shows
 * (the GUI command registry, plus UI-only actions and things that arrive on their own), and
 * every loading state with the view it stands in for. docs/audits/layout-stability.md maps
 * each command of the registry to the action that covers it.
 */
import { h, type Step as UiStep } from "../conformance/scenarios.ts";

export type Step =
  | UiStep
  /** An agent calls `model.apply` with an approval-gated token (an approval arrives). */
  | { readonly do: "agentChange" }
  | { readonly do: "agentHistory" }
  /** Holds or releases server commands (a slow server). */
  | { readonly do: "hold"; readonly commands: readonly string[] }
  | { readonly do: "release"; readonly commands: readonly string[] }
  /** Drops the server link, or lets it reconnect. */
  | { readonly do: "offline"; readonly on: boolean }
  | { readonly do: "resize"; readonly width: number; readonly height: number };

export type Backend = "sample" | "server";

export interface Action {
  readonly id: string;
  readonly backend?: Backend;
  /** Puts the page in the state the action starts from; not measured. */
  readonly setup?: readonly Step[];
  /** The action itself: measured from just before its first step. */
  readonly act: readonly Step[];
  /**
   * Tracked elements (regexes over their names) the user's action moves on purpose: a panel the
   * user opened pushes its neighbours. Anything else that moves is a finding, and so is an
   * expected move that lands later than LATE_MS after the last input.
   */
  readonly moves?: readonly string[];
  /**
   * Layout-shift sources (regexes over the node descriptions) that are live data drawing itself:
   * a chart's segments, a counter at the end of its line. They may change; nothing around them may.
   */
  readonly live?: readonly string[];
  /** How long to watch after the last step (default 1500 ms). */
  readonly settle?: number;
}

/** The chrome the scan watches every frame; each element is named by its handle or panel id. */
export const TRACK = [
  'header[data-handle="toolbar"] [data-handle]',
  '[data-slot="resizable-panel"]',
  '[data-handle^="tab:"]',
  '[data-handle="dock:strip"] [data-handle]',
  '[data-slot="tabs-list"] [data-slot="tabs-trigger"]',
  '[data-handle="properties:open"]',
].join(",");

const RUN = h("toolbar:run.toggle");
const node = (id: string) => h(`canvas:node:${id}`);
const key = (k: string, mods?: readonly ("Mod" | "Shift" | "Alt")[]): Step =>
  mods ? { do: "key", key: k, mods } : { do: "key", key: k };
const click = (target: string): Step => ({ do: "click", target });
const wait = (ms: number): Step => ({ do: "wait", ms });
const waitFor = (target: string): Step => ({ do: "waitFor", target });

const DOCK_TABS = ["run", "timeline", "problems", "console", "agent"] as const;
const dockTab = (tab: (typeof DOCK_TABS)[number]) =>
  `#dock [data-slot="tabs-list"] [data-slot="tabs-trigger"]:nth-child(${DOCK_TABS.indexOf(tab) + 1})`;

/** Panels and their neighbours move when the user opens, closes or resizes one. */
const PANELS = ["^panel:", "^tab:", "^dock:", "^properties", "^palette"];

export const ACTIONS: readonly Action[] = [
  // Run controls: Run, Pause, Resume, Step, Stop, finish. Nothing may move.
  { id: "run.start", act: [click(RUN)], settle: 2500 },
  { id: "run.pause", setup: [click(RUN), wait(1200)], act: [click(RUN)] },
  {
    id: "run.resume",
    setup: [click(RUN), wait(1200), click(RUN), wait(300)],
    act: [click(RUN)],
  },
  {
    id: "run.step",
    setup: [click(RUN), wait(800), click(RUN), wait(300)],
    act: [click(h("toolbar:run.step"))],
  },
  { id: "run.stop", setup: [click(RUN), wait(1200)], act: [click(h("toolbar:run.stop"))] },
  { id: "run.keyboard", act: [key("F5"), wait(1500), key("F5"), wait(300), key("F5", ["Shift"])] },
  {
    id: "run.speed",
    setup: [click(RUN), wait(800)],
    act: [click(h("toolbar:speed")), wait(300), key("Escape")],
  },
  // Selection and Properties (opening Properties for a selection is the user's own move).
  { id: "select.node", act: [click(node("proc_cutting"))], moves: PANELS },
  {
    id: "select.other",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [click(node("queue_buffer"))],
  },
  {
    id: "select.multi",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [{ do: "click", target: node("proc_assembly"), mods: ["Shift"] }],
  },
  {
    id: "deselect",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [key("Escape")],
    moves: PANELS,
  },
  { id: "edit.selectAll", act: [key("a", ["Mod"])], moves: PANELS },
  {
    id: "edit.rename",
    setup: [click(node("src_arrivals")), waitFor(h("props:source.name"))],
    act: [
      click(h("props:source.name")),
      key("a", ["Mod"]),
      { do: "type", text: "Inbound parts from the north dock, mixed pallets" },
      key("Enter"),
    ],
  },
  {
    id: "edit.delete+undo",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [key("Delete"), wait(500), key("z", ["Mod"]), wait(300), key("z", ["Mod", "Shift"])],
    moves: PANELS,
  },
  {
    id: "edit.duplicate",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [key("d", ["Mod"])],
  },
  {
    id: "edit.copy+paste",
    setup: [click(node("proc_cutting")), wait(300)],
    act: [key("c", ["Mod"]), key("v", ["Mod"])],
  },
  { id: "edit.insert", act: [key("a", ["Mod", "Shift"]), wait(300), key("Escape")] },
  { id: "project.save", act: [key("s", ["Mod"])] },
  // Views and tabs.
  { id: "view.layout", act: [click(h("tab:layout"))], settle: 2000 },
  { id: "view.3d", act: [click(h("tab:3d"))], settle: 2500 },
  { id: "view.experiments", act: [click(h("tab:experiments"))] },
  { id: "view.results", act: [click(h("tab:results"))] },
  {
    id: "view.process",
    setup: [click(h("tab:layout")), wait(1500)],
    act: [click(h("tab:process"))],
  },
  { id: "view.split", act: [key("\\", ["Mod"])], settle: 2500 },
  { id: "view.labels", act: [key("l")] },
  { id: "view.minimap", act: [key("m")] },
  { id: "view.zoom", act: [key("="), key("-"), key("0", ["Mod"])] },
  { id: "view.theme", act: [click(h("toolbar:more")), wait(300), key("Escape")] },
  // Panels: open, close, resize. Their neighbours move on purpose.
  { id: "view.toggleDock", act: [key("j", ["Mod"])], moves: PANELS },
  { id: "view.toggleProjects", act: [key("b", ["Mod"])], moves: PANELS },
  { id: "view.togglePalette", act: [click(h("palette:toggle"))], moves: PANELS },
  { id: "view.toggleProperties", act: [click(h("properties:open"))], moves: PANELS },
  {
    id: "properties.close",
    setup: [click(h("properties:open")), wait(300)],
    act: [click(h("properties:close"))],
    moves: PANELS,
  },
  { id: "view.timeline", act: [key("j", ["Mod", "Shift"])], moves: PANELS },
  // Dock tabs, expanded.
  ...DOCK_TABS.map(
    (tab): Action => ({
      id: `dock.tab.${tab}`,
      setup: [key("j", ["Mod"]), wait(300)],
      act: [click(dockTab(tab))],
    }),
  ),
  {
    id: "dock.run.kpis",
    setup: [key("j", ["Mod"]), wait(300)],
    act: [click(RUN)],
    settle: 2500,
    live: ["\\[dock:state-bar\\]", "simulation events", "^#text$"],
  },
  // Overlays: palette, shortcuts, settings, popovers.
  {
    id: "view.commandPalette",
    act: [key("k", ["Mod"]), wait(300), { do: "type", text: "run" }, wait(300), key("Escape")],
  },
  { id: "view.shortcuts", act: [key("?", ["Shift"]), wait(300), key("Escape")] },
  { id: "view.settings", act: [key(",", ["Mod"]), wait(300), key("Escape")] },
  {
    id: "scenario.menu",
    act: [click('header [data-slot="select-trigger"]'), wait(300), key("Escape")],
  },
  // Experiments.
  {
    id: "experiment.run",
    setup: [click(h("tab:experiments")), waitFor(h("experiments:run"))],
    act: [click(h("experiments:run"))],
    settle: 4000,
  },
  {
    id: "experiment.results",
    setup: [
      click(h("tab:experiments")),
      waitFor(h("experiments:run")),
      click(h("experiments:run")),
      waitFor(h("experiments:open-results")),
    ],
    act: [click(h("experiments:open-results"))],
  },
  // Window size.
  { id: "window.grow", act: [{ do: "resize", width: 1440, height: 900 }], moves: [".*"] },
  {
    id: "window.shrink",
    setup: [{ do: "resize", width: 1440, height: 900 }, wait(500)],
    act: [{ do: "resize", width: 1280, height: 720 }],
    moves: [".*"],
  },
  // Things that arrive without the user: approvals, agent changes, the server link.
  { id: "approval.arrive", backend: "server", act: [{ do: "agentChange" }], settle: 2500 },
  {
    id: "approval.accept",
    backend: "server",
    setup: [{ do: "agentChange" }, waitFor(h("approval:accept:layout-scan"))],
    act: [click(h("approval:accept:layout-scan"))],
    settle: 2000,
  },
  {
    id: "approval.feed",
    backend: "server",
    setup: [key("j", ["Mod"]), wait(300), click(dockTab("agent"))],
    act: [{ do: "agentChange" }],
    settle: 2500,
    // The feed is newest first: a new request lands on top (docs/audits/layout-stability.md).
    live: ["^ol ", "^li in \\[agent:row:"],
  },
  {
    id: "server.reconnect",
    backend: "server",
    act: [{ do: "offline", on: true }, wait(2500), { do: "offline", on: false }],
    settle: 4000,
  },
];

/**
 * A loading state: `hold` keeps it on screen (a lazy module's request paused, or server commands
 * held), `trigger` brings it up, then the scan compares the skeleton's boxes with the loaded
 * view's, child by child, and watches the swap for moves.
 */
export interface LoadingState {
  readonly id: string;
  readonly backend?: Backend;
  readonly setup?: readonly Step[];
  /** URL substrings of lazy modules to hold, and server commands to hold. */
  readonly hold: {
    readonly modules?: readonly string[];
    readonly commands?: readonly string[];
  };
  /** Live data that may move once loaded, as in Action. */
  readonly live?: readonly string[];
  readonly trigger: readonly Step[];
  readonly skeleton: string;
  readonly loaded: string;
  /** Boxes compared by name (selector while loading, selector once loaded) instead of children. */
  readonly pairs?: Readonly<Record<string, readonly [string, string]>>;
}

const BOOT = '[data-handle="boot"]';
const SHELL = `${BOOT} [aria-busy]`;
const VIEW = '#center [data-slot="tabs-content"]:not([hidden]) > :first-child';
const BUSY = '#center [role="status"][aria-busy="true"]';

export const LOADING: readonly LoadingState[] = [
  {
    id: "boot",
    backend: "server",
    hold: { commands: ["project.get"] },
    trigger: [],
    skeleton: BOOT,
    loaded: h("toolbar"),
    pairs: {
      toolbar: [`${BOOT} > :first-child`, h("toolbar")],
      run: [`${BOOT} > :first-child > :nth-child(2) > :first-child`, RUN],
      projects: [`${SHELL} > :first-child`, "#projects"],
      main: [`${SHELL} > :nth-last-child(3)`, "#main"],
      dock: [`${SHELL} > :nth-last-child(3) > :last-child`, "#dock"],
      properties: [`${SHELL} > :last-child`, "#properties"],
    },
  },
  {
    id: "experiments",
    hold: { modules: ["ExperimentsView.tsx"] },
    trigger: [click(h("tab:experiments"))],
    skeleton: BUSY,
    loaded: VIEW,
  },
  {
    id: "results",
    hold: { modules: ["ResultsView.tsx"] },
    trigger: [click(h("tab:results"))],
    skeleton: BUSY,
    loaded: VIEW,
  },
  ...(["layout", "3d"] as const).map(
    (view): LoadingState => ({
      id: view,
      hold: { modules: [view === "layout" ? "LayoutView.tsx" : "ThreeView.tsx"] },
      trigger: [click(h(`tab:${view}`))],
      skeleton: BUSY,
      loaded: h(`view:${view}`),
      pairs: {
        stage: [BUSY, h(`view:${view}`)],
        dock: [`${BUSY} [role="toolbar"]`, `${h(`view:${view}`)} [role="toolbar"]`],
      },
    }),
  ),
  {
    id: "timeline",
    backend: "server",
    setup: [key("m"), click(h("dock:toggle")), wait(300), click(dockTab("timeline")), wait(300)],
    hold: { commands: ["simulation.start"] },
    trigger: [click(RUN)],
    skeleton: h("timeline:loading"),
    loaded: h("timeline"),
    // The axis follows model time: its tick labels slide as the run goes on.
    live: ["in \\[timeline:axis\\]"],
  },
  {
    id: "agent-feed",
    backend: "server",
    setup: [{ do: "agentHistory" }],
    hold: { commands: ["audit.list", "approval.list"] },
    trigger: [key("j", ["Mod"]), wait(300), click(dockTab("agent"))],
    skeleton: '#dock [role="status"][aria-busy="true"]',
    loaded: '#dock [data-slot="tabs-content"]:not([hidden]) > *',
  },
];
