import { useFrame } from "@react-three/fiber";
import type { SceneTheme } from "@torvel/ui";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { motionFeed } from "../../data/motion-feed.ts";
import { type RailYardBlock, railYards } from "../../data/rail.ts";
import type { ModelDocument } from "../../data/types.ts";
import { playheadMs } from "../../state/frame-bus.ts";
import { floorToWorld } from "../three/framing.ts";
import {
  bodyBoxes,
  type Pt,
  parseRailRef,
  type SignalAt,
  signalsOf,
  standingBody,
  type TrackLine,
  trackLines,
  type VehicleBox,
} from "./geometry.ts";

/**
 * Rail yards in Layout (flat, from above) and in 3D: ballast and rails along every track, a
 * marker at each switch, a signal lamp at each end of each block showing its state at the
 * playhead, and trains where the motion log puts them (standing at their start before a run).
 * Lamps and trains are placed on every rendered frame, no React renders.
 */

/** Heights above the floor, metres: in 3D, and the stacking order when drawn flat. */
const H = {
  ballast: { solid: 0.15, flat: 0.03 },
  rail: { solid: 0.25, flat: 0.035 },
  switch: { solid: 0.35, flat: 0.04 },
  lamp: { solid: 3, flat: 0.045 },
  body: { solid: 1.9, flat: 0.05 },
} as const;
const GAUGE = 1.435;
const BALLAST = 3;
const RAIL_W = 0.12;
const BODY_W = 2.8;
const LAMP = 0.7;

const o = new THREE.Object3D();
const tint = new THREE.Color();
/** The base each instance colour multiplies: instances carry their own colour. */
const BY_INSTANCE = new THREE.Color(1, 1, 1);

interface Yard {
  readonly yard: RailYardBlock;
  readonly lines: ReadonlyMap<string, TrackLine>;
}

/** A box `length` long and `width` wide centred on `at`, turned to `heading`, on the floor. */
function place(
  doc: ModelDocument,
  at: Pt,
  heading: number,
  size: readonly [number, number, number],
  y: number,
) {
  const [x, , z] = floorToWorld(doc.layout, { x: at[0], y: at[1] });
  o.position.set(x, y, z);
  // Plan y runs along world z, so a plan heading turns the other way about world y.
  o.rotation.set(0, -heading, 0);
  o.scale.set(size[0], size[1], size[2]);
  o.updateMatrix();
}

function Material({ flat, color }: { flat: boolean; color: THREE.ColorRepresentation }) {
  return flat ? (
    <meshBasicMaterial color={color} />
  ) : (
    <meshStandardMaterial color={color} roughness={0.8} />
  );
}

export function RailScene({
  doc,
  theme,
  flat = false,
  selection = [],
}: {
  doc: ModelDocument;
  theme: SceneTheme;
  flat?: boolean;
  /** Selected tracks show their rails in the accent. */
  selection?: readonly string[];
}) {
  const yards: Yard[] = useMemo(
    () => railYards(doc).map((yard) => ({ yard, lines: trackLines(yard) })),
    [doc],
  );
  if (yards.length === 0) return null;
  return (
    <group>
      <Tracks doc={doc} yards={yards} theme={theme} flat={flat} selection={selection} />
      <Lamps doc={doc} yards={yards} theme={theme} flat={flat} />
      <Trains doc={doc} yards={yards} theme={theme} flat={flat} />
    </group>
  );
}

function Tracks({
  doc,
  yards,
  theme,
  flat,
  selection,
}: {
  doc: ModelDocument;
  yards: readonly Yard[];
  theme: SceneTheme;
  flat: boolean;
  selection: readonly string[];
}) {
  const ballast = useRef<THREE.InstancedMesh>(null);
  const rails = useRef<THREE.InstancedMesh>(null);
  const switches = useRef<THREE.InstancedMesh>(null);
  const lines = yards.flatMap((y) => [...y.lines.values()].map((l) => ({ yard: y.yard.id, l })));
  const marks = yards.flatMap((y) =>
    y.yard.switches.flatMap((s) => {
      const n = y.yard.nodes.find((x) => x.id === s.node);
      return n ? [[n.x, n.y] as Pt] : [];
    }),
  );
  const chosen = new Set(
    selection.flatMap((id) => {
      const r = parseRailRef(id);
      return r?.kind === "track" ? [`${r.yard}/${r.id}`] : [];
    }),
  );
  const key = flat ? "flat" : "solid";

  useLayoutEffect(() => {
    lines.forEach(({ yard, l }, i) => {
      const len = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]);
      const mid: Pt = [(l.from[0] + l.to[0]) / 2, (l.from[1] + l.to[1]) / 2];
      const heading = Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]);
      place(doc, mid, heading, [len, H.ballast[key], BALLAST], H.ballast[key] / 2);
      ballast.current?.setMatrixAt(i, o.matrix);
      const across: Pt = [-Math.sin(heading), Math.cos(heading)];
      const on = chosen.has(`${yard}/${l.id}`);
      for (const side of [0, 1]) {
        const off = ((side === 0 ? -1 : 1) * GAUGE) / 2;
        place(
          doc,
          [mid[0] + across[0] * off, mid[1] + across[1] * off],
          heading,
          [len, H.rail[key] - H.ballast[key], RAIL_W * (flat ? 1.6 : 1)],
          (H.rail[key] + H.ballast[key]) / 2,
        );
        rails.current?.setMatrixAt(i * 2 + side, o.matrix);
        rails.current?.setColorAt(
          i * 2 + side,
          tint.set(on ? theme.outline.occluded : theme.rail.rail),
        );
      }
    });
    marks.forEach((at, i) => {
      place(doc, at, 0, [1.2, H.switch[key], 1.2], H.switch[key] / 2);
      switches.current?.setMatrixAt(i, o.matrix);
    });
    for (const m of [ballast.current, rails.current, switches.current]) {
      if (!m) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    }
  });

  return (
    <>
      <instancedMesh
        key={`b${lines.length}`}
        ref={ballast}
        args={[undefined, undefined, lines.length]}
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <Material flat={flat} color={theme.rail.ballast} />
      </instancedMesh>
      <instancedMesh
        key={`r${lines.length}`}
        ref={rails}
        args={[undefined, undefined, lines.length * 2]}
      >
        <boxGeometry args={[1, 1, 1]} />
        <Material flat={flat} color={BY_INSTANCE} />
      </instancedMesh>
      {marks.length > 0 && (
        <instancedMesh
          key={`s${marks.length}`}
          ref={switches}
          args={[undefined, undefined, marks.length]}
        >
          <cylinderGeometry args={[0.5, 0.5, 1, 16]} />
          <Material flat={flat} color={theme.rail.switch} />
        </instancedMesh>
      )}
    </>
  );
}

/** Lamp colour by block state: proceed into a free block, caution while set, stop while held. */
const ASPECT = { free: "green", reserved: "amber", occupied: "red" } as const;

function Lamps({
  doc,
  yards,
  theme,
  flat,
}: {
  doc: ModelDocument;
  yards: readonly Yard[];
  theme: SceneTheme;
  flat: boolean;
}) {
  const lamps = useRef<THREE.InstancedMesh>(null);
  const all: (SignalAt & { yard: string })[] = yards.flatMap((y) =>
    signalsOf(y.lines).map((s) => ({ ...s, yard: y.yard.id })),
  );
  const key = flat ? "flat" : "solid";

  useFrame(() => {
    const m = lamps.current;
    if (!m) return;
    const t = playheadMs(performance.now());
    all.forEach((s, i) => {
      place(doc, s.at, 0, [LAMP, LAMP, LAMP], H.lamp[key]);
      m.setMatrixAt(i, o.matrix);
      const state = t === null ? "free" : motionFeed.store.rail.blockAt(s.yard, s.track, t);
      m.setColorAt(i, tint.set(theme.movement.signal[ASPECT[state]]));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  });

  return (
    <instancedMesh key={`l${all.length}`} ref={lamps} args={[undefined, undefined, all.length]}>
      <sphereGeometry args={[0.5, 16, 12]} />
      {/* A lit lamp: unshaded in 3D too, so its aspect reads in any light. */}
      <meshBasicMaterial color={BY_INSTANCE} />
    </instancedMesh>
  );
}

/** The most vehicles drawn at once; capacity grows to fit the longest list seen. */
const MIN_VEHICLES = 64;

function Trains({
  doc,
  yards,
  theme,
  flat,
}: {
  doc: ModelDocument;
  yards: readonly Yard[];
  theme: SceneTheme;
  flat: boolean;
}) {
  const bodies = useRef<THREE.InstancedMesh>(null);
  const byId = useMemo(() => new Map<string, Yard>(yards.map((y) => [y.yard.id, y])), [yards]);
  const standing = useMemo(
    () =>
      doc.order.flatMap((id): VehicleBox[] => {
        const b = doc.blocks[id];
        const y = b?.kind === "train" && b.yard !== null ? byId.get(b.yard) : undefined;
        const body = b?.kind === "train" && y ? standingBody(y.yard, b) : null;
        return y && body ? bodyBoxes(y.lines, body) : [];
      }),
    [doc, byId],
  );
  const capacity = Math.max(MIN_VEHICLES, standing.length * 2);
  const key = flat ? "flat" : "solid";

  useFrame(() => {
    const m = bodies.current;
    if (!m) return;
    const t = playheadMs(performance.now());
    const store = motionFeed.store.rail;
    const boxes =
      t === null || store.empty
        ? standing
        : store.at(t).flatMap((b) => {
            const y = byId.get(b.yard);
            return y ? bodyBoxes(y.lines, b) : [];
          });
    let n = 0;
    for (const v of boxes) {
      if (n >= capacity) break;
      place(doc, v.at, v.heading, [v.length, H.body[key], BODY_W], H.body[key] / 2 + 0.3);
      m.setMatrixAt(n, o.matrix);
      m.setColorAt(
        n,
        tint.set(v.loco ? theme.rail.loco : v.loaded > 0 ? theme.rail.load : theme.rail.car),
      );
      n++;
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  });

  return (
    <instancedMesh
      key={`v${capacity}`}
      ref={bodies}
      args={[undefined, undefined, capacity]}
      castShadow
    >
      <boxGeometry args={[1, 1, 1]} />
      <Material flat={flat} color={BY_INSTANCE} />
    </instancedMesh>
  );
}
