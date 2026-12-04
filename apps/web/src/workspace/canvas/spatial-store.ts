import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { XY } from "../../data/types.ts";
import {
  COLOUR_CANVASES,
  type ColourCanvas,
  type ColourChoice,
  isColourChoice,
} from "../colour-by/modes.ts";
import type { QualityTier } from "../three/frame-policy.ts";
import {
  IDLE,
  type Interaction,
  type InteractionEvent,
  nextInteraction,
} from "./interaction-state.ts";
import { DEFAULT_SNAP, nextSnapStep, type SnapStep } from "./snapping.ts";

/** The two spatial canvases. Each has its own interaction state; selection is shared (ui store). */
export type CanvasId = "plan" | "scene";
/** Every canvas with its own interaction state: the two spatial ones and the flowchart. */
export type InteractionCanvas = CanvasId | "process";
export type Projection = "perspective" | "orthographic";

interface SpatialState {
  readonly interaction: Readonly<Record<InteractionCanvas, Interaction>>;
  /**
   * Live drag positions (floor metres) by object id. The scene and the plan draw these over the
   * document while a move or placement is in progress; release commits them in one model edit.
   */
  readonly overrides: Readonly<Record<string, XY>>;
  readonly snap: SnapStep;
  /** Alt is held: snapping is bypassed. */
  readonly snapBypass: boolean;
  readonly hudOpen: boolean;
  readonly labels: boolean;
  /** The flowchart minimap may show (it still only appears while the diagram overflows). */
  readonly minimap: boolean;
  readonly projection: Projection;
  /** User override of the detected tier; null follows detection. */
  readonly quality: QualityTier | null;
  readonly detectedTier: QualityTier;
  readonly followAgent: boolean;
  /** "Colour by", per canvas. */
  readonly colourBy: Readonly<Record<ColourCanvas, ColourChoice>>;
  dispatch(canvas: InteractionCanvas, event: InteractionEvent): void;
  setOverrides(overrides: Readonly<Record<string, XY>>): void;
  clearOverrides(): void;
  cycleSnap(): void;
  setSnapBypass(on: boolean): void;
  toggleHud(): void;
  toggleLabels(): void;
  toggleMinimap(): void;
  toggleProjection(): void;
  setQuality(q: QualityTier | null): void;
  setDetectedTier(q: QualityTier): void;
  toggleFollowAgent(): void;
  setColourBy(canvas: ColourCanvas, choice: ColourChoice): void;
}

const EMPTY: Readonly<Record<string, XY>> = {};

export const useSpatial = create<SpatialState>()(
  persist(
    (set, get) => ({
      interaction: { plan: IDLE, scene: IDLE, process: IDLE },
      overrides: EMPTY,
      snap: DEFAULT_SNAP,
      snapBypass: false,
      hudOpen: false,
      labels: true,
      minimap: true,
      projection: "perspective",
      quality: null,
      detectedTier: "high",
      followAgent: false,
      colourBy: { plan: "auto", scene: "auto", process: "auto" },
      dispatch: (canvas, event) => {
        const cur = get().interaction[canvas];
        const next = nextInteraction(cur, event);
        if (next !== cur) set({ interaction: { ...get().interaction, [canvas]: next } });
      },
      setOverrides: (overrides) => set({ overrides }),
      clearOverrides: () => {
        if (get().overrides !== EMPTY) set({ overrides: EMPTY });
      },
      cycleSnap: () => set({ snap: nextSnapStep(get().snap) }),
      setSnapBypass: (snapBypass) => {
        if (snapBypass !== get().snapBypass) set({ snapBypass });
      },
      toggleHud: () => set({ hudOpen: !get().hudOpen }),
      toggleLabels: () => set({ labels: !get().labels }),
      toggleMinimap: () => set({ minimap: !get().minimap }),
      toggleProjection: () =>
        set({ projection: get().projection === "perspective" ? "orthographic" : "perspective" }),
      setQuality: (quality) => set({ quality }),
      setDetectedTier: (detectedTier) => set({ detectedTier }),
      toggleFollowAgent: () => set({ followAgent: !get().followAgent }),
      setColourBy: (canvas, choice) => set({ colourBy: { ...get().colourBy, [canvas]: choice } }),
    }),
    {
      name: "torvel.spatial",
      version: 1,
      partialize: (s) => ({
        snap: s.snap,
        labels: s.labels,
        minimap: s.minimap,
        projection: s.projection,
        quality: s.quality,
        followAgent: s.followAgent,
        colourBy: s.colourBy,
      }),
      // Stored choices are parsed, not trusted: an unknown value falls back to "auto".
      merge: (stored, current) => {
        const raw = (stored ?? {}) as Partial<Record<string, unknown>>;
        const by = (raw.colourBy ?? {}) as Partial<Record<ColourCanvas, unknown>>;
        const pick = (v: unknown): ColourChoice => (isColourChoice(v) ? v : "auto");
        return {
          ...current,
          ...(raw as Partial<SpatialState>),
          colourBy: Object.fromEntries(COLOUR_CANVASES.map((c) => [c, pick(by[c])])) as Record<
            ColourCanvas,
            ColourChoice
          >,
        };
      },
    },
  ),
);

export const effectiveTier = (s: Pick<SpatialState, "quality" | "detectedTier">): QualityTier =>
  s.quality ?? s.detectedTier;
