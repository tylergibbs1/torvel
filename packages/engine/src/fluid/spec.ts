import type { ObjectId } from "@torvel/contracts";
import type { FieldExpr } from "../expr/index.ts";

// The fluid family's compiled specs (packages/contracts/src/objects/fluid.ts). Amounts are base
// units (litres or kilograms), rates base units per millisecond, and references node indices.

/** The base unit of a network: litres for volume, kilograms for mass. */
export type BaseUnit = "L" | "kg";

interface FluidBase {
  readonly id: ObjectId;
  readonly unit: BaseUnit;
  /** Objects this one sends fluid to, by node index, in connection order. */
  readonly fluidOut: readonly number[];
}

export interface EngineThreshold {
  readonly kind: "high" | "low" | "full" | "empty";
  /** Base units; the capacity for `full`, 0 for `empty`. */
  readonly level: number;
  readonly actions: readonly { readonly valve: number; readonly opening: number }[];
}

export type EngineValveControl =
  | { readonly kind: "fixed"; readonly opening: number }
  | { readonly kind: "expression"; readonly field: FieldExpr };

export type EngineFluidSpec =
  | (FluidBase & { readonly kind: "bulkSupply"; readonly product: string; readonly rate: number })
  | (FluidBase & { readonly kind: "bulkDrain"; readonly rate: number })
  | (FluidBase & {
      readonly kind: "tank";
      readonly capacity: number;
      readonly initial: number;
      /** What it holds at the start; null when it starts empty. */
      readonly product: string | null;
      readonly thresholds: readonly EngineThreshold[];
    })
  | (FluidBase & {
      readonly kind: "pipe";
      readonly maxRate: number;
      readonly priority: number;
      readonly line: { readonly volume: number; readonly product: string } | null;
    })
  | (FluidBase & {
      readonly kind: "valve";
      readonly maxRate: number;
      readonly priority: number;
      readonly control: EngineValveControl;
    })
  | (FluidBase & {
      readonly kind: "blender";
      readonly product: string;
      /** Each input (node index) and its share of the output; shares add up to 1. */
      readonly recipe: readonly { readonly input: number; readonly share: number }[];
      readonly maxRate: number;
    })
  | (FluidBase & {
      readonly kind: "filler";
      readonly next: number;
      readonly amount: number;
      readonly rate: number;
      /** Attribute index per entity type set to `value` (the amount in its own unit). */
      readonly amountAttribute: {
        readonly indexByType: readonly (number | null)[];
        readonly value: number;
      } | null;
      /** Attribute index per entity type set to the product filled. */
      readonly productAttribute: readonly (number | null)[] | null;
    })
  | (FluidBase & {
      readonly kind: "discharger";
      readonly next: number;
      readonly amount:
        | { readonly kind: "fixed"; readonly base: number }
        /** A number attribute (index per type) times `factor` gives base units. */
        | {
            readonly kind: "attribute";
            readonly indexByType: readonly (number | null)[];
            readonly factor: number;
          };
      readonly rate: number;
      readonly product: string;
    });

export type EngineFluidKind = EngineFluidSpec["kind"];
