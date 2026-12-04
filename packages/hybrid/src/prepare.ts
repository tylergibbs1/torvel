import { validateAbm } from "@torvel/abm";
import type { ObjectId } from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import { type CompiledSd, compileSd } from "@torvel/sd";
import { TICKS_PER_UNIT, timeUnitOf } from "@torvel/stepper";
import type { HybridIssue, HybridModel } from "./schema.ts";

/** A hybrid model checked against its process model and horizon, ready to run. */
export interface PreparedHybrid {
  readonly model: HybridModel;
  readonly engine: EngineModel;
  readonly sd: CompiledSd | null;
  /** Sources whose arrivals the hybrid run creates (arrivals and agent couplings). */
  readonly drivenSources: readonly ObjectId[];
}

export type PrepareResult =
  | { readonly ok: true; readonly prepared: PreparedHybrid }
  | { readonly ok: false; readonly issues: readonly HybridIssue[] };

/** Checks every part and coupling; `horizon` is the process run's horizon in ticks. */
export function prepareHybrid(
  model: HybridModel,
  engine: EngineModel,
  horizon: number,
): PrepareResult {
  const issues: HybridIssue[] = [];
  const issue = (code: HybridIssue["code"], path: string, message: string) =>
    issues.push({ code, path, message });
  const sources = new Set(engine.nodes.filter((n) => n.kind === "source").map((n) => n.id));
  const objects = new Set([...engine.nodes.map((n) => n.id), ...engine.pools.map((p) => p.id)]);
  const sized = new Set([
    ...engine.nodes.filter((n) => n.kind === "processor").map((n) => n.id),
    // Walking units have fixed homes, so a pool with movement keeps its count.
    ...engine.pools.filter((p) => p.movement === null).map((p) => p.id),
  ]);
  const resized: ObjectId[] = [];

  let sd: CompiledSd | null = null;
  if (model.sd !== undefined) {
    const compiled = compileSd(model.sd);
    if (compiled.ok) sd = compiled.compiled;
    else for (const i of compiled.issues) issue("sd", `sd.${i.path}`, i.message);
    const { units, start, stop, dt } = model.sd.time;
    const unit = timeUnitOf(units);
    if (unit === undefined) {
      issue("time", "sd.time.units", `"${units}" is not a clock unit (second to year)`);
    } else {
      const tpu = TICKS_PER_UNIT[unit];
      if (start !== 0) issue("time", "sd.time.start", "a hybrid run starts at time 0");
      if (Math.round(stop * tpu) !== horizon) {
        issue(
          "time",
          "sd.time.stop",
          `stop must equal the run's horizon (${horizon / tpu} ${unit})`,
        );
      }
      if (!Number.isInteger(dt * tpu)) {
        issue("time", "sd.time.dt", "dt must be a whole number of milliseconds");
      }
    }
  }

  const driven: ObjectId[] = [];
  const agentSources: ObjectId[] = [];
  const drive = (source: ObjectId, path: string) => {
    if (!sources.has(source))
      issue("coupling", path, `${source} is not a source of the process model`);
    else if (driven.includes(source))
      issue("coupling", path, `${source} is already driven by another coupling`);
    else driven.push(source);
  };
  const sdVariable = (name: string, path: string, parameter: boolean) => {
    if (model.sd === undefined) {
      issue("coupling", path, "this coupling needs a system dynamics model (sd)");
      return;
    }
    const v = sd?.variable(name);
    if (sd !== null && (v === undefined || (parameter && v.kind !== "parameter"))) {
      issue(
        "coupling",
        path,
        `${name} is not ${parameter ? "a parameter" : "a variable"} of the sd model`,
      );
    }
  };
  model.couplings.forEach((c, i) => {
    const path = `couplings.${i}`;
    switch (c.kind) {
      case "arrivals":
        drive(c.source, `${path}.source`);
        sdVariable(c.rate, `${path}.rate`, false);
        return;
      case "measure":
        sdVariable(c.parameter, `${path}.parameter`, true);
        if (c.measure.kind === "occupancy" && !objects.has(c.measure.object)) {
          issue(
            "coupling",
            `${path}.measure.object`,
            `${c.measure.object} is not an object of the process model`,
          );
        }
        return;
      case "capacity":
        sdVariable(c.units, `${path}.units`, false);
        if (!sized.has(c.object))
          issue(
            "coupling",
            `${path}.object`,
            `${c.object} is not a processor or a resource pool without movement`,
          );
        else if (resized.includes(c.object))
          issue("coupling", `${path}.object`, `${c.object} already has its capacity set`);
        else resized.push(c.object);
        return;
      case "agentSource":
        drive(c.source, `${path}.source`);
        agentSources.push(c.source);
        if (model.abm === undefined)
          issue("coupling", path, "this coupling needs an agent-based model (abm)");
        return;
    }
  });

  if (model.abm !== undefined) {
    for (const i of validateAbm(model.abm, agentSources)) issue("abm", `abm.${i.path}`, i.message);
    const tpu = TICKS_PER_UNIT[model.abm.time.units];
    if (Math.round(model.abm.time.stop * tpu) !== horizon) {
      issue(
        "time",
        "abm.time.stop",
        `stop must equal the run's horizon (${horizon / tpu} ${model.abm.time.units})`,
      );
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, prepared: { model, engine, sd, drivenSources: driven } };
}
