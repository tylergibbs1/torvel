import type { SurfaceRole } from "@unbuilt/ui";
import type { Block } from "../../data/types.ts";

/**
 * Each machine kind as a list of primitive parts in footprint-local metres (x across the
 * footprint width, z across its depth, y up). Unit geometries (box 1 m, cylinder and sphere
 * of 1 m diameter) are scaled per part, so every part of every machine of a shape and role
 * can share one instanced mesh.
 */
export type Shape = "box" | "cylinder" | "sphere";

export interface Part {
  readonly shape: Shape;
  readonly role: SurfaceRole;
  readonly pos: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  /** Rotation about x (radians), for tilted panels and lying rollers. */
  readonly rotX?: number;
}

const box = (role: SurfaceRole, pos: Part["pos"], scale: Part["scale"], rotX?: number): Part => ({
  shape: "box",
  role,
  pos,
  scale,
  ...(rotX ? { rotX } : {}),
});
const cyl = (role: SurfaceRole, pos: Part["pos"], scale: Part["scale"], rotX?: number): Part => ({
  shape: "cylinder",
  role,
  pos,
  scale,
  ...(rotX ? { rotX } : {}),
});

export function machineParts(block: Block, w: number, d: number): Part[] {
  switch (block.kind) {
    case "processor":
      return [
        box("machine", [0, 0.5, 0], [w * 0.82, 1, d * 0.72]),
        box("machine", [-w * 0.12, 1.25, -d * 0.08], [w * 0.42, 0.5, d * 0.46]),
        box("machineShade", [w * 0.3, 1.1, d * 0.3], [0.5, 0.36, 0.08], -0.5),
        box("machineShade", [0, 0.9, d * 0.38], [w * 0.9, 0.06, d * 0.22]),
      ];
    case "source":
      return [
        box("machine", [0, 0.15, 0], [w, 0.3, d]),
        box("machine", [-w / 2 + 0.1, 1.3, 0], [0.2, 2.3, d]),
        box("machineShade", [-w / 2 + 0.22, 1.3, 0], [0.04, 1.8, d * 0.7]),
      ];
    case "queue":
    case "storage": {
      const legs = [-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) =>
          box("machineShade", [(sx * w) / 2.2, 0.35, (sz * d) / 2.4], [0.08, 0.7, 0.08]),
        ),
      );
      const rollers = Array.from({ length: Math.max(1, Math.floor(w / 0.35)) }, (_, k) =>
        cyl(
          "machineShade",
          [-w / 2 + 0.2 + k * 0.35, 0.73, 0],
          [0.08, d * 0.86, 0.08],
          Math.PI / 2,
        ),
      );
      return [...legs, box("machine", [0, 0.68, 0], [w, 0.06, d * 0.9]), ...rollers];
    }
    case "router":
      return [
        cyl("machine", [0, 0.35, 0], [w * 0.9, 0.7, w * 0.9]),
        box("machineShade", [0, 0.74, 0], [w * 0.8, 0.06, 0.12]),
      ];
    case "sink":
      return [
        box("machine", [0, 0.45, d / 2 - 0.05], [w, 0.9, 0.1]),
        box("machine", [0, 0.45, -d / 2 + 0.05], [w, 0.9, 0.1]),
        box("machine", [w / 2 - 0.05, 0.45, 0], [0.1, 0.9, d]),
        box("machine", [-w / 2 + 0.05, 0.45, 0], [0.1, 0.9, d]),
        box("machineShade", [0, 0.05, 0], [w, 0.1, d]),
      ];
    case "resourcePool": {
      const n = Math.min(6, Math.max(1, block.capacity));
      return [
        box("area", [0, 0.01, 0], [w, 0.02, Math.min(d, 1.6)]),
        ...Array.from({ length: n }, (_, i): Part[] => {
          const x = -w / 2 + (w / (n + 1)) * (i + 1);
          return [
            cyl("operator", [x, 0.55, 0], [0.36, 1.05, 0.36]),
            { shape: "sphere", role: "operator", pos: [x, 1.2, 0], scale: [0.28, 0.28, 0.28] },
          ];
        }).flat(),
      ];
    }
    default:
      return [box("machine", [0, 0.4, 0], [w * 0.8, 0.8, d * 0.8])];
  }
}

/** Height of the machine's top, metres: where the state light and the callout sit. */
export function machineHeight(block: Block): number {
  switch (block.kind) {
    case "processor":
      return 1.5;
    case "source":
      return 2.4;
    case "sink":
      return 0.9;
    case "router":
      return 0.75;
    case "resourcePool":
      return 1.35;
    default:
      return 0.8;
  }
}

/** Where the state light sits (footprint-local); resource pools have none. */
export function lightPosition(block: Block, w: number, d: number): [number, number, number] | null {
  if (block.kind === "resourcePool") return null;
  return [w * 0.38, machineHeight(block) + 0.66, -d * 0.32];
}

/** The pole under the state light. */
export function lightPole(block: Block, w: number, d: number): Part | null {
  if (block.kind === "resourcePool") return null;
  const h = machineHeight(block) + 0.6;
  return cyl("machineShade", [w * 0.38, h / 2, -d * 0.32], [0.05, h, 0.05]);
}
