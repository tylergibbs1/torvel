import { z } from "zod";
import type { ObjectMetric } from "../metric-info.ts";
import type { ObjectKindLabel } from "./common.ts";
import { CONVEYOR_FAMILY } from "./conveyor.ts";
import { DATA_FAMILY } from "./data.ts";
import { FLEET_FAMILY } from "./fleet.ts";
import { FLUID_FAMILY, type FluidOnlyKind, isFluidOnly } from "./fluid.ts";
import { PROCESS_FAMILY } from "./process.ts";
import { RAIL_FAMILY } from "./rail.ts";
import { RESOURCES_FAMILY } from "./resources.ts";
import { SPACE_FAMILY } from "./space.ts";
import { STORAGE_FAMILY } from "./storage.ts";

/**
 * Every object family, in palette order. A family is one file in this folder (its schemas,
 * labels and metrics); adding one is a file there and a line here. The model compiler, the
 * validator, the engine and the palette key their family folders by these names
 * (packages/fixtures/test/families.test.ts).
 */
const OBJECT_FAMILIES = {
  process: PROCESS_FAMILY,
  resources: RESOURCES_FAMILY,
  space: SPACE_FAMILY,
  conveyor: CONVEYOR_FAMILY,
  fleet: FLEET_FAMILY,
  storage: STORAGE_FAMILY,
  fluid: FLUID_FAMILY,
  rail: RAIL_FAMILY,
  data: DATA_FAMILY,
} as const;
export type ObjectFamilyName = keyof typeof OBJECT_FAMILIES;
/** The model objects of one family. */
export type ObjectOfFamily<F extends ObjectFamilyName> = z.infer<
  (typeof OBJECT_FAMILIES)[F]["objects"][number]
>;

type Family = (typeof OBJECT_FAMILIES)[ObjectFamilyName];
type ObjectSchema = Family["objects"][number];
type Intersect<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

const families: readonly Family[] = Object.values(OBJECT_FAMILIES);

const [firstSchema, ...otherSchemas] = families.flatMap((f): readonly ObjectSchema[] => f.objects);
if (firstSchema === undefined) throw new Error("OBJECT_FAMILIES declares no object");

export const ModelObject = z.discriminatedUnion("kind", [firstSchema, ...otherSchemas]);
export type ModelObject = z.infer<typeof ModelObject>;
export type ObjectKind = ModelObject["kind"];
export type ObjectOfKind<K extends ObjectKind> = Extract<ModelObject, { kind: K }>;

/** Objects that create entities and take no inputs. */
export type ArrivalObject = ObjectOfKind<"source" | "tableSource">;
/** Ask this instead of `kind === "source"`, so every object that creates entities is counted. */
export const isArrival = (o: { readonly kind: ObjectKind }): o is ArrivalObject =>
  o.kind === "source" || o.kind === "tableSource";

/**
 * Objects that hold units other objects use (a pool's units, a fleet's vehicles, a yard's
 * tracks, a train's cars). They take no connections and are not part of the flow graph; ask
 * this instead of naming the kinds.
 */
export type UnitHolder = ObjectOfKind<"resourcePool" | "fleet" | "railYard" | "train">;
export const isUnitHolder = (o: { readonly kind: ObjectKind }): o is UnitHolder =>
  o.kind === "resourcePool" || o.kind === "fleet" || o.kind === "railYard" || o.kind === "train";

/** Objects that carry only fluid (tanks, pipes, valves...): never entities, not entity flow. */
export type FluidOnlyObject = ObjectOfKind<FluidOnlyKind>;
export const isFluidOnlyObject = (o: { readonly kind: ObjectKind }): o is FluidOnlyObject =>
  isFluidOnly(o);

/** Each family's kinds, in palette order. */
export const OBJECT_FAMILY_KINDS = (Object.keys(OBJECT_FAMILIES) as ObjectFamilyName[]).map(
  (family) => {
    const objects: readonly ObjectSchema[] = OBJECT_FAMILIES[family].objects;
    return { family, kinds: objects.map((o): ObjectKind => o.shape.kind.value) };
  },
);

/** Every object kind, family by family in palette order. */
export const OBJECT_KINDS: readonly ObjectKind[] = OBJECT_FAMILY_KINDS.flatMap((f) => f.kinds);

/** Each family's table covers its own kinds, so their union covers every kind. */
const merged = <F extends "labels" | "metrics">(field: F) =>
  Object.assign({}, ...families.map((f) => f[field])) as Intersect<Family[F]>;

/** Display vocabulary per object kind (each family's `labels`). */
export const OBJECT_KIND_LABELS: Readonly<Record<ObjectKind, ObjectKindLabel>> = merged("labels");

/** Object metrics that mean something for each kind (each family's `metrics`). */
export const OBJECT_METRICS_BY_KIND: Readonly<Record<ObjectKind, readonly ObjectMetric[]>> =
  merged("metrics");
