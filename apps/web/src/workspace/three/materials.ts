import type { SceneTheme, SurfaceRole } from "@torvel/ui";
import { Color, MeshBasicMaterial, MeshStandardMaterial } from "three";

/**
 * Matte clay, one material per surface role and theme, shared by every mesh in the scene and
 * the plan. Rough (0.9), never metallic; colour that means something (state, selection) lives
 * on indicator lights, entity tokens and outlines instead.
 */
const cache = new Map<string, MeshStandardMaterial>();

export function clay(theme: SceneTheme, role: SurfaceRole): MeshStandardMaterial {
  const key = `${theme.appearance}:${role}`;
  let m = cache.get(key);
  if (!m) {
    m = new MeshStandardMaterial({
      color: new Color(theme.clay[role]),
      roughness: role === "conveyor" ? 0.75 : 0.9,
      metalness: 0,
    });
    cache.set(key, m);
  }
  return m;
}

const paints = new Map<string, MeshBasicMaterial>();

/**
 * Lines painted on the floor (aisle edges): unlit, so a bright key light cannot wash a light
 * line into a light floor, in the edge colour scene-themes.test.ts holds apart from the ground.
 */
export function floorPaint(theme: SceneTheme): MeshBasicMaterial {
  let m = paints.get(theme.appearance);
  if (!m) {
    m = new MeshBasicMaterial({ color: new Color(theme.movement.roadEdge) });
    paints.set(theme.appearance, m);
  }
  return m;
}

/** Unlit, per-instance coloured material for state lights and entity tokens. */
export function signalMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({ toneMapped: false });
}

/** A clay material whose emissive can glow (agent-edit highlight), one per animated object. */
export function glowingClay(theme: SceneTheme, role: SurfaceRole): MeshStandardMaterial {
  const m = clay(theme, role).clone();
  m.emissive = new Color(theme.outline.hover);
  m.emissiveIntensity = 0;
  return m;
}

/**
 * Clay that takes a colour per instance ("Colour by"): white base, so the instance colour is
 * the surface colour. Painters set clay's own colour where nothing is encoded.
 */
export function tintableClay(theme: SceneTheme, role: SurfaceRole): MeshStandardMaterial {
  const key = `${theme.appearance}:${role}:tint`;
  let m = cache.get(key);
  if (!m) {
    m = withTintGlow(clay(theme, role).clone());
    m.color.set(0xffffff);
    cache.set(key, m);
  }
  return m;
}

/** Roles that "Colour by" tints; parts in other roles keep their clay. */
export const TINTED_ROLES: ReadonlySet<SurfaceRole> = new Set([
  "machine",
  "machineShade",
  "operator",
]);

/** How much of a role takes the encoded colour: bodies fully, trim and frames partly. */
export const TINT_STRENGTH: Readonly<Partial<Record<SurfaceRole, number>>> = {
  machine: 1,
  operator: 1,
  machineShade: 0.55,
};

/** Self-light added to saturated (encoded) surfaces so a dark ramp colour still reads lit. */
const TINT_GLOW = 0.4;

/**
 * Lets an analysis colour read at its legend value under matte lighting: a surface whose colour
 * is saturated (a ramp colour, never clay's greys or the diverging ramp's neutral) also emits a
 * share of it. Ink edges come from the post pass and are unaffected.
 */
export function withTintGlow(m: MeshStandardMaterial): MeshStandardMaterial {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      {
        vec3 tintC = diffuseColor.rgb;
        float chroma = max(tintC.r, max(tintC.g, tintC.b)) - min(tintC.r, min(tintC.g, tintC.b));
        totalEmissiveRadiance += tintC * ${TINT_GLOW.toFixed(2)} * smoothstep(0.03, 0.12, chroma);
      }`,
    );
  };
  m.customProgramCacheKey = () => "tint-glow";
  return m;
}
