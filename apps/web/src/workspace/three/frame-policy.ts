/**
 * When a canvas renders. Pure policy, driven by `FrameDriver`:
 *  - hidden (tab in the background, canvas off screen or zero-sized): no frames at all;
 *  - a run is playing or something animates (agent-edit glide, hover pulse): a capped rate;
 *  - otherwise: on demand, only when something in the scene changed.
 */
export type QualityTier = "high" | "low";

export type FrameMode =
  | { readonly kind: "paused" }
  | { readonly kind: "demand" }
  | { readonly kind: "capped"; readonly fps: number };

export interface FrameInputs {
  /** Document visible and the canvas on screen with a non-zero size. */
  readonly visible: boolean;
  /** A run is playing (not paused or finished). */
  readonly running: boolean;
  /** A scene animation is in flight (agent-edit glide, hover pulse, theme fade). */
  readonly animating: boolean;
  readonly tier: QualityTier;
}

export const RUN_FPS: Readonly<Record<QualityTier, number>> = { high: 60, low: 30 };
export const ANIMATION_FPS = 30;

export function frameMode(i: FrameInputs): FrameMode {
  if (!i.visible) return { kind: "paused" };
  if (i.running) return { kind: "capped", fps: RUN_FPS[i.tier] };
  if (i.animating) return { kind: "capped", fps: Math.min(ANIMATION_FPS, RUN_FPS[i.tier]) };
  return { kind: "demand" };
}

/** Device pixel ratio per tier: crisp on high, 1× on low. */
export function pixelRatio(tier: QualityTier, device: number): number {
  return tier === "high" ? Math.min(2, Math.max(1, device)) : 1;
}

/**
 * Whether a capped loop should render at `now`, given the last render time. A small slack
 * keeps a 60 fps cap on a 60 Hz display from dropping every other frame to jitter.
 */
export function dueFrame(now: number, last: number, fps: number): boolean {
  return now - last >= 1000 / fps - 2;
}

/** Software rasterisers and very small GPUs start on the low tier. */
export function detectTier(renderer: string, cores: number): QualityTier {
  if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) return "low";
  return cores > 0 && cores < 4 ? "low" : "high";
}
