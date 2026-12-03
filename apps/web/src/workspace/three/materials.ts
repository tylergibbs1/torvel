import type { SceneTheme, SurfaceRole } from "@unbuilt/ui";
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
    m = clay(theme, role).clone();
    m.color.set(0xffffff);
    cache.set(key, m);
  }
  return m;
}

/** Roles that "Colour by" tints; parts in other roles keep their clay. */
export const TINTED_ROLES: ReadonlySet<SurfaceRole> = new Set(["machine", "operator"]);
