import { byKind, type KindTable } from "@torvel/contracts";
import type { EngineNode } from "@torvel/engine";
import type { CompileContext, FlowObject, NodeCompilers } from "./context.ts";
import { CONVEYOR_COMPILERS } from "./conveyor.ts";
import { DATA_COMPILERS } from "./data.ts";
import { FLEET_COMPILERS } from "./fleet.ts";
import { FLUID_COMPILERS } from "./fluid.ts";
import { PROCESS_COMPILERS } from "./process.ts";
import { RAIL_COMPILERS } from "./rail.ts";
import { RESOURCES_COMPILERS } from "./resources.ts";
import { SPACE_COMPILERS } from "./space.ts";
import { STORAGE_COMPILERS } from "./storage.ts";

// One compiler file per object family (packages/contracts/src/objects); a family adds its
// file and its line below. A flow kind without its compiler fails to compile.
const COMPILE_NODE: NodeCompilers<FlowObject> = {
  ...PROCESS_COMPILERS,
  ...RESOURCES_COMPILERS,
  ...SPACE_COMPILERS,
  ...CONVEYOR_COMPILERS,
  ...FLEET_COMPILERS,
  ...STORAGE_COMPILERS,
  ...FLUID_COMPILERS,
  ...RAIL_COMPILERS,
  ...DATA_COMPILERS,
};
const TABLE: KindTable<FlowObject, EngineNode, [CompileContext]> = COMPILE_NODE;

/** The engine node for a flow object, with references resolved through `cx`. */
export const compileNode = (o: FlowObject, cx: CompileContext): EngineNode => byKind(TABLE, o, cx);
