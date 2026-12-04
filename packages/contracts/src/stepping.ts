/**
 * A model that advances on a fixed step (pedestrians, road traffic). This is the
 * local seam until the engine's shared stepper lands: that stepper will call
 * `step()` once per `stepMs` in its stepper phase of the `(time, phase, seq)`
 * order, so a model written against this interface plugs in unchanged.
 */
export interface FixedStepModel {
  /** Step length in integer ms, so step instants are exact ticks. */
  readonly stepMs: number;
  /** Time reached so far: `steps * stepMs`. */
  readonly nowMs: number;
  /** Advances by exactly one step. */
  step(): void;
}

/** Steps `model` until its time reaches `untilMs` (never past it); returns the steps taken. */
export function advanceTo(model: FixedStepModel, untilMs: number): number {
  let steps = 0;
  while (model.nowMs + model.stepMs <= untilMs) {
    model.step();
    steps++;
  }
  return steps;
}
