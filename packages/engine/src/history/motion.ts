import { type MotionLog, type ObjectId, TorvelError } from "@torvel/contracts";

export interface MotionOptions {
  /** Most stays kept; later ones are counted as dropped. About 40 bytes per stay. */
  readonly capacity: number;
}

const MIN_MOTION_CAPACITY = 16;
const MAX_MOTION_CAPACITY = 1 << 24;
/** About 10 MB: an 8-hour line with a few thousand parts fits many times over. */
export const DEFAULT_MOTION: MotionOptions = { capacity: 1 << 18 };

export interface MotionRequest {
  readonly fromMs: number;
  /** Default and maximum: now. */
  readonly toMs?: number | undefined;
}

export function checkMotionOptions(o: MotionOptions): void {
  const c = o.capacity;
  if (!Number.isInteger(c) || c < MIN_MOTION_CAPACITY || c > MAX_MOTION_CAPACITY)
    throw new TorvelError(
      "invalid_input",
      `motion capacity must be an integer in [${MIN_MOTION_CAPACITY}, ${MAX_MOTION_CAPACITY}]`,
    );
}

const OPEN = -1;
const INITIAL = 1024;

/**
 * Records every entity's stays in objects (see `MotionLog`), columnar and
 * append-only. A stay opens when an object takes the entity, gets its done time
 * when the object's timed activity finishes, and closes when the next object
 * takes it or it leaves the system. Stays begin in time order, so `inMs` is
 * ascending. Only reads the simulation.
 */
export class MotionRecorder {
  private readonly objects: readonly ObjectId[];
  private readonly index: ReadonlyMap<string, number>;
  private readonly capacity: number;
  private length = 0;
  private dropped = 0;
  private entity = new Float64Array(INITIAL);
  private object = new Uint32Array(INITIAL);
  private inMs = new Float64Array(INITIAL);
  private doneMs = new Float64Array(INITIAL);
  private outMs = new Float64Array(INITIAL);
  /** Entity id → its open stay. */
  private readonly open = new Map<number, number>();

  constructor(objects: readonly ObjectId[], options: MotionOptions) {
    checkMotionOptions(options);
    this.objects = objects;
    this.index = new Map(objects.map((id, i) => [id, i]));
    this.capacity = options.capacity;
  }

  /** `entity` is now inside `objectId` (it left wherever it was). */
  entered(objectId: ObjectId, entity: number, now: number): void {
    this.close(entity, now);
    if (this.length === this.capacity) {
      this.dropped++;
      return;
    }
    if (this.length === this.entity.length) this.grow();
    const s = this.length++;
    this.entity[s] = entity;
    this.object[s] = this.index.get(objectId) ?? 0;
    this.inMs[s] = now;
    this.doneMs[s] = OPEN;
    this.outMs[s] = OPEN;
    this.open.set(entity, s);
  }

  /** The timed activity of `entity` where it is now has finished. */
  done(entity: number, now: number): void {
    const s = this.open.get(entity);
    if (s !== undefined) this.doneMs[s] = now;
  }

  /** `entity` left the system (sink, scrap, drop, consumed by a batch or split). */
  close(entity: number, now: number): void {
    const s = this.open.get(entity);
    if (s === undefined) return;
    this.outMs[s] = now;
    this.open.delete(entity);
  }

  /** Stays overlapping `[fromMs, toMs]` as of `now`; zero-length stays are left out. */
  read(request: MotionRequest, now: number): MotionLog {
    const from = request.fromMs;
    const to = Math.min(request.toMs ?? now, now);
    if (request.toMs !== undefined && request.toMs < from) {
      throw new TorvelError("invalid_input", `toMs ${request.toMs} is before fromMs ${from}`);
    }
    const log: MotionLog = {
      fromMs: from,
      toMs: to,
      nowMs: now,
      complete: this.dropped === 0,
      objects: [...this.objects],
      id: [],
      entity: [],
      object: [],
      inMs: [],
      doneMs: [],
      outMs: [],
    };
    const end = this.firstStartingAtOrAfter(to + 1);
    for (let s = 0; s < end; s++) {
      const a = this.inMs[s] as number;
      const b = this.outMs[s] as number;
      if (b === a || (b !== OPEN && b <= from)) continue;
      log.id.push(s);
      log.entity.push(this.entity[s] as number);
      log.object.push(this.object[s] as number);
      log.inMs.push(a);
      log.doneMs.push(this.doneMs[s] as number);
      log.outMs.push(b);
    }
    return log;
  }

  private firstStartingAtOrAfter(t: number): number {
    let lo = 0;
    let hi = this.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.inMs[mid] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private grow(): void {
    const size = Math.min(this.capacity, this.entity.length * 2);
    const f64 = (old: Float64Array) => {
      const next = new Float64Array(size);
      next.set(old);
      return next;
    };
    this.entity = f64(this.entity);
    this.inMs = f64(this.inMs);
    this.doneMs = f64(this.doneMs);
    this.outMs = f64(this.outMs);
    const obj = new Uint32Array(size);
    obj.set(this.object);
    this.object = obj;
  }
}
