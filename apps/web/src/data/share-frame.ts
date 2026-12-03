import type { BlockLive, EntityLive, RunFrame } from "./types.ts";

/**
 * Structural sharing for run frames. Every frame a source produces is a fresh object (a new
 * projection, or freshly parsed JSON), so without this nothing is ever `===` its counterpart
 * in the previous frame and every live selector re-renders on every frame. `shareFrame`
 * returns `next` with every part equal to `prev`'s replaced by `prev`'s object, down to the
 * whole frame when nothing changed.
 */
export function shareFrame(prev: RunFrame | null, next: RunFrame): RunFrame {
  if (prev === null) return next;
  const blocks = shareRecord(prev.blocks, next.blocks, shareBlock);
  const entities = shareList(prev.entities, next.entities, shareEntity);
  const kpis = shallowEqual(prev.kpis, next.kpis) ? prev.kpis : next.kpis;
  if (
    blocks === prev.blocks &&
    entities === prev.entities &&
    kpis === prev.kpis &&
    prev.status === next.status &&
    prev.time === next.time &&
    prev.speed === next.speed &&
    prev.events === next.events
  )
    return prev;
  return { ...next, blocks, entities, kpis };
}

function shareBlock(prev: BlockLive, next: BlockLive): BlockLive {
  const stateTime = shallowEqual(prev.stateTime, next.stateTime) ? prev.stateTime : next.stateTime;
  if (
    stateTime === prev.stateTime &&
    prev.state === next.state &&
    prev.contents === next.contents &&
    prev.queued === next.queued &&
    prev.inUse === next.inUse &&
    prev.capacity === next.capacity &&
    prev.entered === next.entered
  )
    return prev;
  return stateTime === next.stateTime ? next : { ...next, stateTime };
}

function shareEntity(prev: EntityLive, next: EntityLive): EntityLive {
  return prev.id === next.id &&
    prev.rework === next.rework &&
    shallowEqual(prev.placement, next.placement)
    ? prev
    : next;
}

function shareRecord<T>(
  prev: Readonly<Record<string, T>>,
  next: Readonly<Record<string, T>>,
  share: (a: T, b: T) => T,
): Readonly<Record<string, T>> {
  let same = Object.keys(prev).length === Object.keys(next).length;
  const out: Record<string, T> = {};
  for (const [id, value] of Object.entries(next)) {
    const old = prev[id];
    const kept = old === undefined ? value : share(old, value);
    if (kept !== old) same = false;
    out[id] = kept;
  }
  return same ? prev : out;
}

function shareList<T>(prev: readonly T[], next: readonly T[], share: (a: T, b: T) => T) {
  let same = prev.length === next.length;
  const out = next.map((value, i) => {
    const old = prev[i];
    const kept = old === undefined ? value : share(old, value);
    if (kept !== old) same = false;
    return kept;
  });
  return same ? prev : out;
}

function shallowEqual<T extends object>(a: T, b: T): boolean {
  const ka = Object.keys(a) as (keyof T)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/**
 * The run-frame channel every source publishes through: it shares structure with the last
 * frame and stays silent when a frame changes nothing, so consumers can rely on identity.
 */
export class RunFrameStream {
  private readonly listeners = new Set<(frame: RunFrame | null) => void>();
  private last: RunFrame | null = null;

  get current(): RunFrame | null {
    return this.last;
  }

  subscribe(listener: (frame: RunFrame | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.last);
    return () => this.listeners.delete(listener);
  }

  emit(frame: RunFrame | null): void {
    const next = frame === null ? null : shareFrame(this.last, frame);
    if (next === this.last) return;
    this.last = next;
    for (const l of this.listeners) l(next);
  }
}
