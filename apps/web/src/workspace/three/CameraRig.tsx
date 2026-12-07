import {
  CameraControls,
  CameraControlsImpl,
  OrthographicCamera,
  PerspectiveCamera,
} from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import type { Movement } from "@torvel/contracts";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { FloorLayout } from "../../data/types.ts";
import { cameraCommands, lastSyncedView, navSync } from "../canvas/camera-bus.ts";
import { watchHeldKey } from "../canvas/held-key.ts";
import type { Projection } from "../canvas/spatial-store.ts";
import {
  type Bounds,
  distanceForViewWidth,
  floorBounds,
  floorResizeShift,
  floorToWorld,
  footprintBounds,
  orbitQuarter,
  perspectiveViewWidth,
  SCENE_VIEW,
  sceneBounds,
  sceneFit,
  topViewPolar,
  worldToFloor,
} from "./framing.ts";

const { ACTION } = CameraControlsImpl;
const FOV = SCENE_VIEW.fovDeg;
/** Orbit and pan feel (Pascal editor's mapping). */
const ROTATE_SPEED = 0.6;
const ORTHO_DISTANCE = 120;
const MAX_POLAR = Math.PI / 2 - 0.08;
const START = SCENE_VIEW.start;

/** The camera pose kept across a perspective ⇄ orthographic switch. */
interface Pose {
  target: THREE.Vector3;
  azimuth: number;
  polar: number;
  /** Floor width visible at the target, metres. */
  viewWidth: number;
}

/**
 * The 3D camera: drei CameraControls with Pascal's mapping (left selects, right orbits,
 * middle or Space+left pans, wheel dollies to the cursor), perspective ⇄ orthographic with the
 * same framing, animated commands from the command list, and navigation sync with the plan
 * in split view. Raycasting is switched off while the camera is dragged.
 */
export function CameraRig({
  layout,
  footprints,
  movement,
  projection,
  sync,
  onDrag,
}: {
  layout: FloorLayout;
  footprints: FloorLayout["footprints"];
  movement: Movement;
  projection: Projection;
  sync: boolean;
  onDrag(dragging: boolean): void;
}) {
  const controls = useRef<CameraControlsImpl | null>(null);
  // The controls instance changes whenever the default camera does (mount, projection switch,
  // drei's camera taking over); the pose is restored on each new instance, not once per mount.
  const [instance, setInstance] = useState<CameraControlsImpl | null>(null);
  const controlsRef = useCallback((c: CameraControlsImpl | null) => {
    controls.current = c;
    setInstance(c);
  }, []);
  const pose = useRef<Pose | null>(null);
  const size = useThree((s) => s.size);
  const setEvents = useThree((s) => s.setEvents);
  const applyingUntil = useRef(0);
  const publishRaf = useRef(0);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const layoutRef = useRef({ layout, footprints, movement });
  layoutRef.current = { layout, footprints, movement };
  const syncRef = useRef(sync);
  syncRef.current = sync;

  const viewWidthOf = useCallback((c: CameraControlsImpl): number => {
    const cam = c.camera;
    const { width, height } = sizeRef.current;
    if ((cam as THREE.OrthographicCamera).isOrthographicCamera)
      return width / Math.max(0.001, (cam as THREE.OrthographicCamera).zoom);
    return perspectiveViewWidth(c.distance, FOV, width / Math.max(1, height));
  }, []);

  // Whether the camera keeps the whole scene framed as the canvas resizes: true after the
  // opening fit and "Fit scene", false once the user moves the camera or frames a selection.
  const followsScene = useRef(false);

  const frame = useCallback((bounds: Bounds | null, minRadius: number, transition: boolean) => {
    const c = controls.current;
    if (!c) return;
    followsScene.current = bounds === null;
    const { layout: l, footprints: f, movement: m } = layoutRef.current;
    const b = bounds ?? sceneBounds(f, m) ?? floorBounds(l);
    const { width, height } = sizeRef.current;
    const { center, fit } = sceneFit(l, b, {
      azimuth: c.azimuthAngle,
      polar: c.polarAngle,
      canvas: { width, height },
    });
    void c.moveTo(...center, transition);
    if ((c.camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const half = Math.max(
        fit.halfWidth,
        fit.halfHeight * (width / Math.max(1, height)),
        minRadius,
      );
      void c.zoomTo(width / (2 * half), transition);
    } else void c.dollyTo(Math.max(fit.distance, minRadius * 2.5), transition);
  }, []);

  // A new controls instance: restore the pose, or frame the floor. An effect event reads the
  // current projection and sync without re-running when only they change.
  const restore = useEffectEvent((c: CameraControlsImpl) => {
    const { width, height } = sizeRef.current;
    const p = pose.current;
    const synced = sync ? lastSyncedView() : null;
    if (p) {
      const dist =
        projection === "perspective"
          ? distanceForViewWidth(p.viewWidth, FOV, width / Math.max(1, height))
          : ORTHO_DISTANCE;
      const offset = new THREE.Vector3().setFromSphericalCoords(dist, p.polar, p.azimuth);
      void c.setLookAt(
        p.target.x + offset.x,
        p.target.y + offset.y,
        p.target.z + offset.z,
        p.target.x,
        p.target.y,
        p.target.z,
        false,
      );
      if (projection === "orthographic") void c.zoomTo(width / p.viewWidth, false);
    } else {
      void c.rotateTo(START.azimuth, START.polar, false);
      if (projection === "orthographic") void c.dollyTo(ORTHO_DISTANCE, false);
      frame(null, 3, false);
    }
    if (synced && synced.from === "plan") applySynced(synced);
  });
  useEffect(() => {
    if (instance) restore(instance);
  }, [instance]);

  const applySynced = useCallback((v: { target: { x: number; y: number }; viewWidth: number }) => {
    const c = controls.current;
    if (!c) return;
    applyingUntil.current = performance.now() + 80;
    followsScene.current = false;
    const [x, , z] = floorToWorld(layoutRef.current.layout, v.target);
    void c.moveTo(x, 0, z, false);
    const { width, height } = sizeRef.current;
    if ((c.camera as THREE.OrthographicCamera).isOrthographicCamera)
      void c.zoomTo(width / v.viewWidth, false);
    else void c.dollyTo(distanceForViewWidth(v.viewWidth, FOV, width / Math.max(1, height)), false);
  }, []);

  // Commands from the command list.
  useEffect(
    () =>
      cameraCommands.on((cmd) => {
        const c = controls.current;
        if (!c) return;
        switch (cmd.type) {
          case "top-view":
            void c.rotatePolarTo(topViewPolar(c.polarAngle), true);
            break;
          case "orbit":
            void c.rotateTo(orbitQuarter(c.azimuthAngle, cmd.direction), c.polarAngle, true);
            break;
          case "fit-scene":
            frame(null, 3, true);
            break;
          case "frame-selection":
          case "frame-ids": {
            const b = footprintBounds(layoutRef.current.footprints, cmd.ids);
            if (b) frame(b, 1.6, true);
            break;
          }
        }
      }),
    [frame],
  );

  // The plan's navigation, applied without echoing it back.
  useEffect(
    () =>
      navSync.on((v) => {
        if (v.from === "plan" && syncRef.current) applySynced(v);
      }),
    [applySynced],
  );

  // Space + left drag pans, like the middle button.
  useEffect(
    () =>
      watchHeldKey("Space", (held) => {
        const c = controls.current;
        if (c) c.mouseButtons.left = held ? ACTION.TRUCK : ACTION.NONE;
      }),
    [],
  );

  /** Tells the plan where the scene looks (split view). */
  const publishPose = useCallback(() => {
    const p = pose.current;
    if (!p) return;
    navSync.emit({
      from: "scene",
      target: worldToFloor(layoutRef.current.layout, p.target.x, p.target.z),
      viewWidth: p.viewWidth,
      azimuth: p.azimuth,
    });
  }, []);

  const onUpdate = useCallback(() => {
    const c = controls.current;
    if (!c) return;
    const target = c.getTarget(new THREE.Vector3());
    pose.current = {
      target,
      azimuth: c.azimuthAngle,
      polar: c.polarAngle,
      viewWidth: viewWidthOf(c),
    };
    if (!syncRef.current || performance.now() < applyingUntil.current) return;
    if (publishRaf.current) return;
    publishRaf.current = requestAnimationFrame(() => {
      publishRaf.current = 0;
      publishPose();
    });
  }, [viewWidthOf, publishPose]);

  // The floor growing under a drawing moves the world origin (it centres the floor); the camera
  // moves with it, so the floor point under the view centre, and all on screen, stays put.
  const floorSize = useRef({ width: layout.width, depth: layout.depth });
  useLayoutEffect(() => {
    const prev = floorSize.current;
    const next = { width: layout.width, depth: layout.depth };
    floorSize.current = next;
    const c = controls.current;
    if (!c || (prev.width === next.width && prev.depth === next.depth)) return;
    const d = floorResizeShift(prev, next);
    const at = c.getPosition(new THREE.Vector3());
    const to = c.getTarget(new THREE.Vector3());
    void c.setLookAt(at.x + d.x, at.y, at.z + d.z, to.x + d.x, to.y, to.z + d.z, false);
  }, [layout.width, layout.depth]);

  // A resize (window, side panel, split view) keeps a fitted scene fitted.
  useEffect(() => {
    if (followsScene.current && size.width > 0) frame(null, 3, false);
  }, [size, frame]);

  const onStart = useCallback(() => {
    const c = controls.current;
    if (!c || c.currentAction === ACTION.NONE) return;
    followsScene.current = false;
    setEvents({ enabled: false });
    onDrag(true);
  }, [setEvents, onDrag]);
  const onEnd = useCallback(() => {
    setEvents({ enabled: true });
    onDrag(false);
  }, [setEvents, onDrag]);

  const ortho = projection === "orthographic";
  return (
    <>
      {ortho ? (
        <OrthographicCamera
          key="ortho"
          makeDefault
          near={0.1}
          far={1000}
          position={[-30, 60, 40]}
        />
      ) : (
        <PerspectiveCamera
          key="persp"
          makeDefault
          fov={FOV}
          near={0.1}
          far={1000}
          position={[-12, 24, 30]}
        />
      )}
      <CameraControls
        ref={controlsRef}
        makeDefault
        mouseButtons={{
          left: ACTION.NONE,
          middle: ACTION.TRUCK,
          right: ACTION.ROTATE,
          wheel: ortho ? ACTION.ZOOM : ACTION.DOLLY,
        }}
        touches={{
          one: ACTION.TOUCH_ROTATE,
          two: ACTION.TOUCH_DOLLY_TRUCK,
          three: ACTION.TOUCH_TRUCK,
        }}
        dollyToCursor
        azimuthRotateSpeed={ROTATE_SPEED}
        polarRotateSpeed={ROTATE_SPEED}
        minDistance={2}
        maxDistance={180}
        minZoom={2}
        maxZoom={240}
        minPolarAngle={0}
        maxPolarAngle={MAX_POLAR}
        smoothTime={0.22}
        draggingSmoothTime={0.08}
        restThreshold={0.01}
        onControlStart={onStart}
        onControlEnd={onEnd}
        onUpdate={onUpdate}
      />
    </>
  );
}
