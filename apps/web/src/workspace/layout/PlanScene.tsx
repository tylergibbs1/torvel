import { Line } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { inkColorFor, type SceneTheme } from "@torvel/ui";
import { useLayoutEffect } from "react";
import * as THREE from "three";
import { pathPoints } from "../../data/geometry.ts";
import type { ModelDocument } from "../../data/types.ts";
import { FlowRibbons, FootprintTints } from "../three/FieldOverlays.tsx";
import { floorToWorld, type PlanView } from "../three/framing.ts";
import { clay } from "../three/materials.ts";
import { rackFrame, rackPlan } from "../three/rack-geometry.ts";
import { FloorBase, SceneLights } from "../three/Scene.tsx";
import { type GridHandle, ShaderGrid } from "../three/ShaderGrid.tsx";

/**
 * Points the plan's orthographic camera straight down so that screen = view.tx + x·s: the
 * same transform the SVG overlay uses, so the two layers line up exactly.
 */
export function PlanCamera({
  view,
  size,
  layout,
  grid,
}: {
  view: PlanView;
  size: { w: number; h: number };
  layout: ModelDocument["layout"];
  grid: GridHandle;
}) {
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera;
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const c = { x: (size.w / 2 - view.tx) / view.s, y: (size.h / 2 - view.ty) / view.s };
    const [x, , z] = floorToWorld(layout, c);
    camera.up.set(0, 0, -1);
    camera.position.set(x, 80, z);
    camera.lookAt(x, 0, z);
    camera.zoom = view.s;
    camera.near = 0.1;
    camera.far = 200;
    camera.updateProjectionMatrix();
    grid.setCenter(x, z, Math.max(size.w, size.h) / view.s);
    invalidate();
  }, [camera, view, size, layout, grid, invalidate]);
  return null;
}

/** The plan's WebGL layer: floor, shared shader grid, paths and flat equipment footprints (racks with their faces and bays). */
export function PlanScene({
  doc,
  theme,
  grid,
}: {
  doc: ModelDocument;
  theme: SceneTheme;
  grid: GridHandle;
}) {
  const ink = inkColorFor(theme.background);
  return (
    <>
      <SceneLights theme={theme} shadowMap={512} />
      <FloorBase layout={doc.layout} theme={theme} />
      <ShaderGrid grid={grid} />
      {doc.layout.paths.map((p) => {
        const pts = pathPoints(doc.layout, p).map((q) => {
          const [x, , z] = floorToWorld(doc.layout, q);
          return new THREE.Vector3(x, 0.01, z);
        });
        const conveyor = p.via.length === 0;
        return (
          <group key={p.id}>
            <Line
              points={pts}
              color={conveyor ? theme.clay.conveyor : theme.grid.major}
              lineWidth={conveyor ? 0.7 : 0.12}
              worldUnits
            />
            <Line
              points={pts}
              color={ink}
              lineWidth={1}
              dashed
              dashSize={conveyor ? 0.12 : 0.5}
              gapSize={conveyor ? 0.5 : 0.35}
              transparent
              opacity={0.45}
            />
          </group>
        );
      })}
      {doc.order.map((id) => {
        const fp = doc.layout.footprints[id];
        const b = doc.blocks[id];
        if (!fp || !b) return null;
        const [x, , z] = floorToWorld(doc.layout, fp);
        const hw = fp.w / 2;
        const hd = fp.d / 2;
        return (
          <group key={id} position={[x, 0.02, z]} rotation-y={(-fp.rotation * Math.PI) / 180}>
            <mesh rotation-x={-Math.PI / 2} material={clay(theme, "machine")}>
              <planeGeometry args={[fp.w, fp.d]} />
            </mesh>
            <Line
              points={[
                [-hw, 0.01, -hd],
                [hw, 0.01, -hd],
                [hw, 0.01, hd],
                [-hw, 0.01, hd],
                [-hw, 0.01, -hd],
              ]}
              color={ink}
              lineWidth={1}
              transparent
              opacity={0.55}
            />
            {b.kind === "rack" && (
              <Line
                segments
                points={rackPlan(b.structure, rackFrame(b.structure)).flatMap(
                  ([x0, z0, x1, z1]) => [[x0, 0.015, z0] as const, [x1, 0.015, z1] as const],
                )}
                color={ink}
                lineWidth={1}
                transparent
                opacity={0.45}
              />
            )}
          </group>
        );
      })}
      <FootprintTints doc={doc} theme={theme.appearance} />
      <FlowRibbons canvas="plan" doc={doc} theme={theme.appearance} />
    </>
  );
}
