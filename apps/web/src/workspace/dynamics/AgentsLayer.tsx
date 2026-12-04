import { useFrame, useThree } from "@react-three/fiber";
import { placeTracksAt } from "@torvel/contracts";
import { colors, type SceneTheme } from "@torvel/ui";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { FloorLayout } from "../../data/types.ts";
import { widest } from "../movement/agents.ts";
import { SERIES } from "../results/series.ts";
import { floorToWorld } from "../three/framing.ts";
import { type AgentTrack, readyAgents, useAgentPlayback } from "./agent-playback.ts";

type Floor = Pick<FloorLayout, "width" | "depth">;

const FLAT_Y = 0.05;

/**
 * An agent's marker for a space drawn `scale` metres per unit: at most a person (0.4 m radius,
 * 1.2 m tall), never touching its neighbours and never taller than four radii, so a dense crowd
 * reads as a carpet the equipment shows above. On Layout every marker is a sliver.
 */
export function agentMarker(scale: number, flat: boolean) {
  const radius = Math.min(0.4, Math.max(0.05, scale * 0.35));
  return { radius, height: flat ? 0.02 : Math.min(1.2, 4 * radius) };
}

/**
 * Where the agents' space sits on the floor: scaled to fit 90 % of it, centred, keeping its
 * shape. The space is the model's own (grid cells, continuous units); the floor only shows it.
 */
export function fitSpace(floor: Floor, extent: AgentTrack["extent"]) {
  const scale = 0.9 * Math.min(floor.width / extent.width, floor.depth / extent.height) || 1;
  const x0 = (floor.width - extent.width * scale) / 2;
  const y0 = (floor.depth - extent.height * scale) / 2;
  return {
    scale,
    at: (xMm: number, yMm: number) => ({
      x: x0 + (xMm / 1000) * scale,
      y: y0 + (yMm / 1000) * scale,
    }),
  };
}

/** The colour of each state lane: the series ramp in order, then one neutral for the rest. */
export function laneColour(theme: SceneTheme, lane: number): string {
  const style = SERIES[lane];
  return style === undefined ? theme.entity.normal : colors[theme.appearance][style.token];
}

const o = new THREE.Object3D();
const c = new THREE.Color();

/**
 * The agents of the last Dynamics run, one instance each, coloured by state and moved between
 * samples as the track says (`placeTracksAt`), on Layout (`flat`) and in 3D.
 */
export function AgentsLayer({
  layout,
  theme,
  flat = false,
}: {
  layout: Floor;
  theme: SceneTheme;
  flat?: boolean;
}) {
  const track = useAgentPlayback((s) => (s.playback.kind === "ready" ? s.playback.track : null));
  const cap = useMemo(() => widest(track?.log), [track]);
  const space = useMemo(() => track && fitSpace(layout, track.extent), [layout, track]);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  // A seek or a new run redraws a canvas that renders on demand.
  useEffect(() => useAgentPlayback.subscribe(() => invalidate()), [invalidate]);
  const marker = agentMarker(space?.scale ?? 1, flat);

  useFrame(() => {
    const run = readyAgents();
    const m = mesh.current;
    if (!run || !m || !space) return;
    const placed = placeTracksAt(run.track.log, run.tMs);
    placed.forEach((a, i) => {
      const p = space.at(a.xMm, a.yMm);
      const [x, , z] = floorToWorld(layout, p);
      o.position.set(x, flat ? FLAT_Y : marker.height / 2, z);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c.set(laneColour(theme, a.lane)));
    });
    m.count = placed.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    // Agents move, so the bounds the renderer culls against are redone here.
    m.computeBoundingSphere();
  });

  if (cap === 0) return null;
  return (
    <instancedMesh key={`a${cap}`} ref={mesh} args={[undefined, undefined, cap]} castShadow={!flat}>
      <cylinderGeometry args={[marker.radius, marker.radius, marker.height, 12]} />
      <meshStandardMaterial roughness={0.8} />
    </instancedMesh>
  );
}
