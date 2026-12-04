/**
 * What the agent asks for and the exact command calls it makes in the feature tour. Every
 * call is a real registry command with input that its schema accepts
 * (test/tour-calls.test.ts parses each one), so the page cannot show a command Torvel lacks.
 */
export interface TourCall {
  readonly command: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export interface TourStep {
  readonly id: "blocks" | "shifts" | "conveyor" | "scenario" | "experiment" | "report";
  /** The tab label. */
  readonly label: string;
  /** What the person typed to their agent. */
  readonly ask: string;
  readonly call: TourCall;
  /** The agent's one-line report once the call returns. */
  readonly done: string;
}

export const TOUR: readonly TourStep[] = [
  {
    id: "blocks",
    label: "Flowchart blocks",
    ask: "Add a second assembly cell after the buffer. Same operators.",
    call: {
      command: "model.apply",
      input: {
        expectedRevision: 14,
        ops: [
          {
            op: "add_object",
            object: {
              id: "proc_assembly_2",
              name: "Assembly 2",
              kind: "processor",
              capacity: 1,
              processTime: { kind: "triangular", min: 4, mode: 5, max: 7, unit: "min" },
              resources: [{ pool: "pool_operators", quantity: 1 }],
            },
          },
          { op: "connect", from: "q_buffer", to: "proc_assembly_2" },
          { op: "connect", from: "proc_assembly_2", to: "proc_inspection" },
        ],
      },
    },
    done: "Added Assembly 2 and wired it between the buffer and Inspection.",
  },
  {
    id: "shifts",
    label: "Resources and shifts",
    ask: "The operators only work two shifts. Put them on that schedule.",
    call: {
      command: "model.apply",
      input: {
        expectedRevision: 15,
        ops: [{ op: "update_object", id: "pool_operators", changes: { schedule: "two_shift" } }],
      },
    },
    done: "Assembly operators now follow Two shifts, 06:00–22:00.",
  },
  {
    id: "conveyor",
    label: "Conveyors and layout",
    ask: "Cutting feeds assembly over a 3 m conveyor at 0.1 m/s. Put it on the plan.",
    call: {
      command: "model.apply",
      input: {
        expectedRevision: 16,
        ops: [
          {
            op: "add_object",
            object: {
              id: "conv_to_assembly",
              name: "Conveyor to assembly",
              kind: "transportLink",
              travel: {
                kind: "distance",
                distance: { value: 3, unit: "m" },
                speed: { value: 0.1, unit: "m/s" },
              },
              capacity: { kind: "finite", value: 6 },
            },
            placement: { x: 17.5, y: 10, size: { width: 3, depth: 1, height: 0.8 } },
          },
          { op: "connect", from: "proc_cutting", to: "conv_to_assembly" },
          { op: "connect", from: "conv_to_assembly", to: "q_buffer" },
        ],
      },
    },
    done: "The conveyor holds six parts and sits between Cutting and the buffer.",
  },
  {
    id: "scenario",
    label: "Scenarios",
    ask: "At peak demand, try a third assembly station and a third operator.",
    call: {
      command: "scenario.create",
      input: {
        expectedRevision: 17,
        copyFrom: "peak_variant_b",
        scenario: {
          id: "peak_three_stations",
          name: "Peak demand, third assembly station",
          patches: [
            { objectId: "proc_assembly", path: ["capacity"], value: 3 },
            { objectId: "pool_operators", path: ["capacity"], value: 3 },
          ],
        },
      },
    },
    done: "You accepted it. Peak demand, Variant B is unchanged.",
  },
  {
    id: "experiment",
    label: "Experiments",
    ask: "Run 50 replications of it against peak demand.",
    call: {
      command: "experiment.run",
      input: {
        definition: {
          name: "Third assembly station at peak demand",
          baseline: "peak_variant_b",
          candidates: [{ id: "peak_three_stations", scenario: "peak_three_stations" }],
          horizon: { value: 16, unit: "h" },
          warmup: { value: 1, unit: "h" },
          replications: 50,
          objectives: [
            { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
          ],
        },
        wait: true,
      },
    },
    done: "Throughput +3.6 ± 0.2 /h at peak demand, better after Holm's adjustment.",
  },
  {
    id: "report",
    label: "Reports",
    ask: "Export that as a report I can send to the plant manager.",
    call: {
      command: "results.export",
      input: {
        experimentId: "exp_20261203093012345_3f9a1c",
        format: "html",
        path: "reports/third-station.html",
      },
    },
    done: "Wrote reports/third-station.html with inputs, uncertainty and limitations.",
  },
];
