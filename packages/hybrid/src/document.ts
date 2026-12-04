import { z } from "zod";
import { HybridModel } from "./schema.ts";

/** Where a node sits on its diagram, in diagram units. */
const Point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

/**
 * A project's system dynamics and agent-based parts as stored in `dynamics.json`:
 * the hybrid model plus where each node sits on its diagram. Node keys are SD
 * variable names (stock-and-flow) and `type.state` (statecharts). Positions only
 * draw the diagrams; they never change results.
 */
export const DynamicsDocument = z
  .object({
    schemaVersion: z.literal(1),
    model: HybridModel,
    diagram: z
      .object({
        stockFlow: z.record(z.string(), Point).default({}),
        statechart: z.record(z.string(), Point).default({}),
      })
      .strict()
      .default({ stockFlow: {}, statechart: {} }),
  })
  .strict();
export type DynamicsDocument = z.infer<typeof DynamicsDocument>;

export function emptyDynamics(): DynamicsDocument {
  return {
    schemaVersion: 1,
    model: { couplings: [] },
    diagram: { stockFlow: {}, statechart: {} },
  };
}

/** True when the document holds nothing worth a file. */
export function isEmptyDynamics(d: DynamicsDocument): boolean {
  return (
    d.model.sd === undefined &&
    d.model.abm === undefined &&
    d.model.couplings.length === 0 &&
    Object.keys(d.diagram.stockFlow).length === 0 &&
    Object.keys(d.diagram.statechart).length === 0
  );
}
