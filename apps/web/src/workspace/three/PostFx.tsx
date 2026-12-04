import {
  EffectComposer,
  EffectComposerContext,
  FXAA,
  N8AO,
  Outline,
  ToneMapping,
} from "@react-three/postprocessing";
import { inkColorFor, inkOpacityFor, type SceneTheme } from "@torvel/ui";
import { BlendFunction, KernelSize, ToneMappingMode } from "postprocessing";
import { useContext, useEffect, useMemo } from "react";
import type { Object3D } from "three";
import { create } from "zustand";
import type { QualityTier } from "./frame-policy.ts";
import { InkEdgesEffect } from "./ink-edges.ts";
import { outlineStyles } from "./outline-style.ts";

/** The meshes one drawer (machines, one level's belts) asks the outline passes to draw. */
export interface OutlineTargets {
  readonly selected: readonly Object3D[];
  readonly hovered: readonly Object3D[];
}

/**
 * Meshes the outline passes draw, by drawer: the selection and the hover. Only these meshes
 * enter the outline masks, so the pass costs the same with 11k entities on the floor as with
 * none.
 */
const useOutlineTargets = create<{ sources: Readonly<Record<string, OutlineTargets>> }>(() => ({
  sources: {},
}));

/** Sets what drawer `key` outlines; null takes its meshes out. */
export function setOutlineTargets(key: string, targets: OutlineTargets | null): void {
  useOutlineTargets.setState(({ sources }) => {
    const { [key]: _gone, ...rest } = sources;
    return { sources: targets ? { ...rest, [key]: targets } : rest };
  });
}

const EMPTY: readonly Object3D[] = [];

/**
 * The 3D post stack: SSAO (N8AO) and MSAA on the high tier, FXAA on the low tier; ink edges,
 * selection and hover outlines, and ACES tone mapping at the theme's exposure on both.
 */
export function PostFx({
  theme,
  tier,
  edges,
}: {
  theme: SceneTheme;
  tier: QualityTier;
  edges: boolean;
}) {
  const sources = useOutlineTargets((s) => s.sources);
  const { selected, hovered } = useMemo(() => {
    const all = Object.values(sources);
    return {
      selected: all.length ? all.flatMap((s) => s.selected) : EMPTY,
      hovered: all.length ? all.flatMap((s) => s.hovered) : EMPTY,
    };
  }, [sources]);
  const high = tier === "high";
  const outline = outlineStyles(theme);
  return (
    <EffectComposer autoClear={false} multisampling={high ? 4 : 0} enableNormalPass={edges}>
      {/* Effects that read the scene come first; tone mapping and AA run last. */}
      {high && <N8AO halfRes quality="medium" aoRadius={1.6} distanceFalloff={1} intensity={2.2} />}
      {edges && <InkEdges theme={theme} />}
      <Outline
        selection={selected as Object3D[]}
        visibleEdgeColor={outline.selected.visible}
        hiddenEdgeColor={outline.selected.hidden}
        edgeStrength={outline.selected.strength}
        pulseSpeed={outline.selected.pulse}
        xRay={outline.selected.xRay}
        blendFunction={BlendFunction.ALPHA}
        kernelSize={KernelSize.VERY_SMALL}
      />
      <Outline
        selection={hovered as Object3D[]}
        visibleEdgeColor={outline.hovered.visible}
        hiddenEdgeColor={outline.hovered.hidden}
        edgeStrength={outline.hovered.strength}
        pulseSpeed={outline.hovered.pulse}
        xRay={outline.hovered.xRay}
        blendFunction={BlendFunction.ALPHA}
        kernelSize={KernelSize.VERY_SMALL}
      />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      {!high && <FXAA />}
    </EffectComposer>
  );
}

function InkEdges({ theme }: { theme: SceneTheme }) {
  const { normalPass } = useContext(EffectComposerContext);
  const effect = useMemo(() => new InkEdgesEffect(), []);
  useEffect(() => {
    effect.setInk(
      inkColorFor(theme.background),
      inkOpacityFor(theme.background),
      normalPass?.texture ?? null,
    );
  }, [effect, theme.background, normalPass]);
  useEffect(() => () => effect.dispose(), [effect]);
  return <primitive object={effect} />;
}
