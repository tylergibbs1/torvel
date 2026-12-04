import type { ProjectInput, TimeUnit } from "@torvel/contracts";

/** Small authoring helpers so fixtures read like the hand calculations they encode. */
export const constant = (value: number, unit: TimeUnit = "s") =>
  ({ kind: "constant", value, unit }) as const;
export const exponential = (mean: number, unit: TimeUnit = "s") =>
  ({ kind: "exponential", mean, unit }) as const;
export const lognormal = (mean: number, sd: number, unit: TimeUnit = "s") =>
  ({ kind: "lognormal", mean, sd, unit }) as const;
export const erlang = (k: number, mean: number, unit: TimeUnit = "s") =>
  ({ kind: "erlang", k, mean, unit }) as const;
export const seconds = (value: number) => ({ value, unit: "s" }) as const;
export const finite = (value: number) => ({ kind: "finite", value }) as const;
export const unbounded = { kind: "unbounded" } as const;

/** Connections for a chain of object ids, ids derived from endpoints. */
export const chain = (...ids: string[]) =>
  ids.slice(1).map((to, i) => ({ id: `c_${ids[i]}_${to}`, from: ids[i] as string, to }));

type ModelInput = NonNullable<ProjectInput["model"]>;

export function project(
  name: string,
  model: ModelInput,
  runSettings: ProjectInput["runSettings"],
): ProjectInput {
  return { schemaVersion: 1, name, model, runSettings };
}

export const PART = [{ id: "part", name: "Part" }];
