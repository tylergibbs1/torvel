import {
  AbmModel,
  type AbmModelInput,
  type AbmResult,
  simulateAbm,
  validateAbm,
} from "../src/index.ts";

/** Parses, checks and runs; a model with issues fails the test that built it. */
export function run(input: AbmModelInput, seed = 1, agents = false): AbmResult {
  const model = AbmModel.parse(input);
  const issues = validateAbm(model);
  if (issues.length > 0) throw new Error(JSON.stringify(issues));
  return simulateAbm(model, { seed, agents });
}

export function issuesOf(input: AbmModelInput) {
  return validateAbm(AbmModel.parse(input));
}

/**
 * SIR among n fully mixed people: an infected person contacts a random other person at
 * rate β and infects them if susceptible; recovery at rate γ. Its mean-field limit is
 * dS/dt = −β·S·I/(n − 1), dI/dt = β·S·I/(n − 1) − γ·I (Kurtz 1970).
 */
export function sirAgents(
  n: number,
  infected: number,
  beta: number,
  gamma: number,
  stop: number,
): AbmModelInput {
  return {
    time: { units: "day", stop, sampleEvery: 1 },
    agentTypes: [
      {
        name: "person",
        states: ["S", "I", "R"],
        initial: "S",
        transitions: [
          { from: "S", to: "I", trigger: { kind: "message", message: "infect" } },
          {
            from: "I",
            trigger: { kind: "rate", rate: beta },
            actions: [{ kind: "send", message: "infect", to: "randomAgent" }],
          },
          { from: "I", to: "R", trigger: { kind: "rate", rate: gamma } },
        ],
      },
    ],
    populations: [
      { type: "person", count: n - infected },
      { type: "person", count: infected, state: "I" },
    ],
  };
}

/**
 * Schelling (1971): two groups on a wrapped grid; a resident whose share of like
 * neighbours falls below `threshold` becomes unhappy and moves to a random empty cell
 * once per time unit until it is happy.
 */
export function schelling(
  side: number,
  perGroup: number,
  threshold: number,
  stop: number,
): AbmModelInput {
  const like = (op: "<" | ">=") => [
    { quantity: { kind: "similarNeighbors" as const, variable: "group" }, op, value: threshold },
  ];
  return {
    time: { units: "day", stop, sampleEvery: 1 },
    environment: { kind: "grid", columns: side, rows: side, neighborhood: "moore", wrap: true },
    agentTypes: [
      {
        name: "resident",
        variables: { group: 0 },
        states: ["happy", "unhappy"],
        initial: "happy",
        transitions: [
          { from: "happy", to: "unhappy", trigger: { kind: "condition", when: like("<") } },
          { from: "unhappy", to: "happy", trigger: { kind: "condition", when: like(">=") } },
          { from: "unhappy", trigger: { kind: "timeout", after: 1 }, actions: [{ kind: "move" }] },
        ],
      },
    ],
    populations: [
      { type: "resident", count: perGroup, variables: { group: 0 } },
      { type: "resident", count: perGroup, variables: { group: 1 } },
    ],
  };
}

/** Mean share of like neighbours over agents with at least one neighbour. */
export function segregation(result: AbmResult, side: number): number {
  const agents = result.agents ?? [];
  const at = new Map(agents.map((a) => [`${a.position?.[0]},${a.position?.[1]}`, a]));
  let sum = 0;
  let counted = 0;
  for (const a of agents) {
    const [x, y] = a.position as [number, number];
    let same = 0;
    let all = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const n = at.get(`${(x + dx + side) % side},${(y + dy + side) % side}`);
        if (n === undefined) continue;
        all++;
        if (n.variables.group === a.variables.group) same++;
      }
    }
    if (all > 0) {
      sum += same / all;
      counted++;
    }
  }
  return sum / counted;
}
