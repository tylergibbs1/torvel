export interface MovementRunOptions {
  readonly durationSeconds: number;
  readonly seed: number;
  /** Keyframe interval of the returned tracks, ms. */
  readonly sampleMs: number;
}

/** movement.run's input for a playback run: the whole run, keyframed every `sampleMs`. */
export function movementInput(options: MovementRunOptions) {
  return {
    duration: { value: options.durationSeconds, unit: "s" as const },
    seed: options.seed,
    track: { sampleMs: options.sampleMs, fromMs: 0, maxRows: 2_000_000 },
  };
}
