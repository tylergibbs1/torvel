/**
 * The keys every canvas gesture (move, place, resize, rotate) answers to, in Process, Layout and
 * 3D alike: a tap of `cycleStep` cycles the snap step, holding `bypass` frees the gesture from
 * snapping, and `cancel` puts everything back. Hints and the shortcut card name these keys from
 * here, so a gesture cannot quietly use a different one.
 */
export const GESTURE_KEYS = { cycleStep: "Shift", bypass: "Alt", cancel: "Escape" } as const;

/** The key as printed on a keycap. */
export const keyCap = (key: string): string => KEYCAPS[key] ?? key;

const KEYCAPS: Readonly<Record<string, string>> = {
  Escape: "Esc",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
};

/** Key names for hint placeholders: `{cycle}`, `{bypass}`, `{cancel}`. */
export const GESTURE_KEY_VARS = {
  cycle: keyCap(GESTURE_KEYS.cycleStep),
  bypass: keyCap(GESTURE_KEYS.bypass),
  cancel: keyCap(GESTURE_KEYS.cancel),
} as const;

/**
 * Calls `onCancel` once when the cancel key goes down during a gesture. It listens in the capture
 * phase and stops the key there, so the same Esc does not also clear the selection. Every gesture
 * that writes live positions starts one of these; the returned function stops listening.
 */
export function listenForCancel(onCancel: () => void): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== GESTURE_KEYS.cancel) return;
    e.stopPropagation();
    stop();
    onCancel();
  };
  const stop = () => window.removeEventListener("keydown", onKey, { capture: true });
  window.addEventListener("keydown", onKey, { capture: true });
  return stop;
}
