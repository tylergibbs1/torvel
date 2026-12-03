import type { SceneTheme } from "@unbuilt/ui";
import { useEffect, useMemo } from "react";
import { Color, DoubleSide, ShaderMaterial, Vector2 } from "three";

/**
 * The floor grid shared by the plan (orthographic, top-down) and the 3D scene: 1 m and 5 m
 * lines anti-aliased with fwidth, fading with distance from the view centre, and brighter
 * near the cursor. One material instance per canvas; uniforms are written imperatively so
 * moving the cursor or the camera never re-renders React.
 */
const vertex = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const fragment = /* glsl */ `
uniform vec3 minorColor;
uniform vec3 majorColor;
uniform vec3 cursorColor;
uniform vec2 cursor;
uniform vec2 center;
uniform float fadeDistance;
uniform float cursorRadius;
uniform vec4 floorRect;
varying vec2 vWorld;

float lineMask(vec2 p, float size, float width) {
  vec2 r = p / size;
  vec2 g = abs(fract(r - 0.5) - 0.5) / fwidth(r);
  return 1.0 - min(min(g.x, g.y) / width, 1.0);
}

void main() {
  float minor = lineMask(vWorld, 1.0, 1.0);
  float major = lineMask(vWorld, 5.0, 1.25);
  vec3 col = mix(minorColor, majorColor, major);
  float a = max(minor * 0.7, major);

  float d = distance(vWorld, center);
  float fade = 1.0 - smoothstep(fadeDistance * 0.55, fadeDistance, d);
  vec2 inside = step(floorRect.xy, vWorld) * step(vWorld, floorRect.zw);
  float onFloor = inside.x * inside.y;
  float glow = 1.0 - smoothstep(0.0, cursorRadius, distance(vWorld, cursor));
  col = mix(col, cursorColor, glow * 0.65);

  float alpha = a * fade * mix(0.35, 1.0, onFloor) * (0.75 + glow * 0.5);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;

export interface GridHandle {
  readonly material: ShaderMaterial;
  setCursor(x: number, z: number): void;
  setCenter(x: number, z: number, fade: number): void;
}

function gridUniforms() {
  return {
    minorColor: { value: new Color() },
    majorColor: { value: new Color() },
    cursorColor: { value: new Color() },
    cursor: { value: new Vector2(1e5, 1e5) },
    center: { value: new Vector2() },
    fadeDistance: { value: 120 },
    cursorRadius: { value: 4 },
    floorRect: { value: [0, 0, 0, 0] },
  };
}

export function useGridMaterial(
  theme: SceneTheme,
  floor: { width: number; depth: number },
): GridHandle {
  const uniforms = useMemo(gridUniforms, []);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        uniforms,
      }),
    [uniforms],
  );
  useEffect(() => {
    uniforms.minorColor.value.set(theme.grid.minor);
    uniforms.majorColor.value.set(theme.grid.major);
    uniforms.cursorColor.value.set(theme.grid.cursor);
  }, [uniforms, theme]);
  useEffect(() => {
    uniforms.floorRect.value = [
      -floor.width / 2,
      -floor.depth / 2,
      floor.width / 2,
      floor.depth / 2,
    ];
  }, [uniforms, floor.width, floor.depth]);
  useEffect(() => () => material.dispose(), [material]);
  return useMemo(
    () => ({
      material,
      setCursor(x, z) {
        uniforms.cursor.value.set(x, z);
      },
      setCenter(x, z, fade) {
        uniforms.center.value.set(x, z);
        uniforms.fadeDistance.value = fade;
      },
    }),
    [material, uniforms],
  );
}

/** A large grid plane at floor height; pass the handle from `useGridMaterial`. */
export function ShaderGrid({ grid, size = 600 }: { grid: GridHandle; size?: number }) {
  return (
    <mesh
      rotation-x={-Math.PI / 2}
      position={[0, 0.002, 0]}
      material={grid.material}
      renderOrder={1}
      raycast={noRaycast}
    >
      <planeGeometry args={[size, size]} />
    </mesh>
  );
}

const noRaycast = () => null;
