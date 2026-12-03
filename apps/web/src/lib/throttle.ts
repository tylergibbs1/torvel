/**
 * Delivers at most one value per `ms`: the first of a burst at once, and always the last one
 * when the window closes, so a stream that goes quiet never leaves a stale value behind.
 * An urgent push (a status change, a reset) is delivered at once.
 */
export interface LatestThrottle<T> {
  push(value: T, options?: { urgent?: boolean }): void;
  cancel(): void;
}

export function latestThrottle<T>(ms: number, deliver: (value: T) => void): LatestThrottle<T> {
  let last = Number.NEGATIVE_INFINITY;
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fire = (value: T) => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
    last = performance.now();
    deliver(value);
  };
  const flush = () => {
    timer = null;
    if (pending) fire(pending.value);
  };

  return {
    push(value, options) {
      const now = performance.now();
      if (options?.urgent || now - last >= ms) {
        fire(value);
        return;
      }
      pending = { value };
      timer ??= setTimeout(flush, ms - (now - last));
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}
