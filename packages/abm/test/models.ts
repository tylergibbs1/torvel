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
