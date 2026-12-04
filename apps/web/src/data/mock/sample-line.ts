import { layeredDiagram } from "../../workspace/process/auto-layout.ts";
import type {
  AgentActivity,
  Block,
  Connection,
  ExperimentDefinition,
  FloorLayout,
  ModelDocument,
  ProjectSummary,
} from "../types.ts";
import { objectId } from "../types.ts";

/** The production-line sample (PRD S1): Source → Cutting → Buffer → Assembly → Inspection → Select Output → Sink. */

const id = {
  source: objectId("src_arrivals"),
  cutting: objectId("proc_cutting"),
  buffer: objectId("queue_buffer"),
  assembly: objectId("proc_assembly"),
  inspection: objectId("proc_inspection"),
  router: objectId("route_inspect"),
  sink: objectId("sink_exit"),
  operators: objectId("pool_operators"),
} as const;

export const SAMPLE_IDS = id;

const blocks: Block[] = [
  {
    id: id.source,
    kind: "source",
    name: "Arrivals",
    arrivals: { mode: "interarrival", time: { kind: "exponential", mean: 48, unit: "s" } },
    limit: { kind: "unbounded" },
    assumptions: { arrivals: { status: "measured" } },
  },
  {
    id: id.cutting,
    kind: "processor",
    name: "Cutting",
    duration: { kind: "triangular", min: 30, mode: 40, max: 55, unit: "s" },
    servers: 1,
    queueCapacity: { kind: "finite", value: 6 },
    resources: [],
    downtime: { mtbf: { value: 90, unit: "min" }, mttr: { value: 4, unit: "min" } },
    maintenance: null,
    setup: null,
    schedule: null,
    assumptions: {
      duration: { status: "measured", source: "Time study, November 2026" },
      downtime: { status: "estimated" },
    },
  },
  {
    id: id.buffer,
    kind: "queue",
    name: "Buffer",
    capacity: { kind: "finite", value: 8 },
    discipline: "fifo",
    whenFull: "block",
    timeout: null,
    assumptions: { capacity: { status: "measured" } },
  },
  {
    id: id.assembly,
    kind: "processor",
    name: "Assembly",
    duration: { kind: "triangular", min: 70, mode: 95, max: 130, unit: "s" },
    servers: 2,
    queueCapacity: { kind: "finite", value: 0 },
    resources: [{ pool: id.operators, quantity: 1 }],
    downtime: { mtbf: { value: 4, unit: "h" }, mttr: { value: 8, unit: "min" } },
    maintenance: null,
    setup: null,
    schedule: null,
    assumptions: { duration: { status: "estimated" }, downtime: { status: "unknown" } },
  },
  {
    id: id.inspection,
    kind: "processor",
    name: "Inspection",
    duration: { kind: "uniform", min: 20, max: 32, unit: "s" },
    servers: 1,
    queueCapacity: { kind: "finite", value: 4 },
    resources: [],
    downtime: null,
    maintenance: null,
    setup: null,
    schedule: null,
    assumptions: { duration: { status: "imported" } },
  },
  {
    id: id.router,
    kind: "router",
    name: "Pass?",
    probabilityTrue: 0.88,
    condition: null,
    assumptions: { probabilityTrue: { status: "estimated" } },
  },
  { id: id.sink, kind: "sink", name: "Exit", assumptions: {} },
  {
    id: id.operators,
    kind: "resourcePool",
    name: "Operators",
    schedule: null,
    movement: null,
    capacity: 2,
    assumptions: { capacity: { status: "measured" } },
  },
];

const connections: Connection[] = [
  { id: "c_src_cut", from: id.source, fromPort: "out", to: id.cutting },
  { id: "c_cut_buf", from: id.cutting, fromPort: "out", to: id.buffer, path: "path_conveyor" },
  { id: "c_buf_asm", from: id.buffer, fromPort: "out", to: id.assembly },
  { id: "c_asm_ins", from: id.assembly, fromPort: "out", to: id.inspection },
  { id: "c_ins_rte", from: id.inspection, fromPort: "out", to: id.router },
  { id: "c_rte_snk", from: id.router, fromPort: "outT", to: id.sink },
  { id: "c_rte_asm", from: id.router, fromPort: "outF", to: id.assembly, path: "path_rework" },
];

const layout: FloorLayout = {
  width: 46,
  depth: 22,
  footprints: {
    [id.source]: { x: 3, y: 9, w: 3, d: 4, rotation: 0 },
    [id.cutting]: { x: 10, y: 9, w: 4, d: 3, rotation: 0 },
    [id.buffer]: { x: 19.5, y: 9, w: 3, d: 2.4, rotation: 0 },
    [id.assembly]: { x: 26.5, y: 9, w: 5, d: 4, rotation: 0 },
    [id.inspection]: { x: 34, y: 9, w: 3.5, d: 3, rotation: 0 },
    [id.router]: { x: 38.5, y: 9, w: 1.6, d: 1.6, rotation: 0 },
    [id.sink]: { x: 42.5, y: 9, w: 2.5, d: 3, rotation: 0 },
    [id.operators]: { x: 26.5, y: 15.5, w: 4, d: 2, rotation: 0 },
  },
  paths: [
    {
      id: "path_conveyor",
      name: "Conveyor 1",
      from: id.cutting,
      to: id.buffer,
      via: [],
      speed: 0.5,
    },
    {
      id: "path_rework",
      name: "Rework aisle",
      from: id.router,
      to: id.assembly,
      via: [
        { x: 38.5, y: 4 },
        { x: 26.5, y: 4 },
      ],
      speed: 1,
    },
  ],
  areas: [
    { id: "area_machining", name: "Machining", x: 6.5, y: 5, w: 16, d: 8 },
    { id: "area_assembly", name: "Assembly cell", x: 23, y: 5.5, w: 7, d: 12.5 },
    { id: "area_qa", name: "Quality", x: 31.5, y: 5.5, w: 9, d: 7 },
  ],
};

const diagram: ModelDocument["diagram"] = layeredDiagram({
  order: blocks.map((b) => b.id),
  blocks: Object.fromEntries(blocks.map((b) => [b.id, b])),
  connections,
});

export function sampleDocument(): ModelDocument {
  return {
    blocks: Object.fromEntries(blocks.map((b) => [b.id, b])),
    order: blocks.map((b) => b.id),
    connections,
    diagram,
    layout,
    movement: {},
    space: { levels: [], networks: [], walls: [], areas: [], underlays: [], belts: [] },
    schedules: [],
    tables: [],
    entityTypes: [{ id: "part", name: "Part", attributes: [], numbers: [] }],
  };
}

export const sampleProject: ProjectSummary = {
  name: "Production line",
  revision: 14,
  runSettings: {
    horizon: { value: 8, unit: "h" },
    warmup: { value: 1, unit: "h" },
    replications: 10,
    seed: { kind: "sequential", base: 20261202 },
  },
  scenarios: [
    { id: "baseline", name: "Baseline", overrides: [] },
    {
      id: "asm_plus_operator",
      name: "Assembly +1 operator",
      overrides: [
        { object: id.operators, parameter: "capacity", value: "3" },
        { object: id.assembly, parameter: "servers", value: "3" },
      ],
    },
    {
      id: "bigger_buffer",
      name: "Buffer 16",
      overrides: [{ object: id.buffer, parameter: "capacity", value: "16" }],
    },
  ],
};

export const sampleExperiment: ExperimentDefinition = {
  id: "exp_compare",
  name: "Compare scenarios",
  kind: "compare",
  baseline: "baseline",
  candidates: ["asm_plus_operator", "bigger_buffer"],
  replications: 10,
  horizon: { value: 8, unit: "h" },
  warmup: { value: 1, unit: "h" },
  seedPolicy: "common",
  baseSeed: 20261202,
  objectives: { throughput: "maximize" },
};

export const sampleAgentActivity: AgentActivity[] = [
  {
    id: "act_4",
    time: "14:12:08",
    at: 51128000,
    agent: "claude-code",
    command: "experiment.run",
    scope: "run",
    summary: "Requested 10 replications of Compare scenarios — denied, agent has read-only access",
    diff: [],
    status: "denied",
    revision: null,
    simTime: null,
    approvalId: null,
  },
  {
    id: "act_3",
    time: "14:11:52",
    at: 51112000,
    agent: "claude-code",
    command: "scenario.create",
    scope: "write",
    summary: "Created scenario “Assembly +1 operator” from Baseline",
    diff: [
      {
        objectId: id.operators,
        object: "Operators",
        subject: "block",
        change: "changed",
        field: "capacity",
        before: "2",
        after: "3",
      },
      {
        objectId: id.assembly,
        object: "Assembly",
        subject: "block",
        change: "changed",
        field: "servers",
        before: "2",
        after: "3",
      },
    ],
    status: "applied",
    revision: null,
    simTime: null,
    approvalId: null,
  },
  {
    id: "act_2",
    time: "14:11:40",
    at: 51100000,
    agent: "claude-code",
    command: "model.validate",
    scope: "read",
    summary: "0 errors, 3 warnings (estimated or unknown inputs)",
    diff: [],
    status: "applied",
    revision: null,
    simTime: null,
    approvalId: null,
  },
  {
    id: "act_1",
    time: "14:11:31",
    at: 51091000,
    agent: "claude-code",
    command: "model.inspect",
    scope: "read",
    summary: "Read 8 objects, 7 connections, 3 scenarios",
    diff: [],
    status: "applied",
    revision: null,
    simTime: null,
    approvalId: null,
  },
];
