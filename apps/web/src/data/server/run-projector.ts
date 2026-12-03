import type { ObjectState, SimSnapshot } from "@unbuilt/contracts";
import { BLOCK_STATES } from "@unbuilt/ui";
import {
  type BlockLive,
  type BlockState,
  type EntityLive,
  type LogEntry,
  type ModelDocument,
  objectId,
  type RunFrame,
  type RunSpeed,
  type RunStatus,
} from "../types.ts";
import { keyed } from "./mapping/shared.ts";

const BLOCK_STATE: Readonly<Record<ObjectState, BlockState>> = {
  busy: "busy",
  blocked: "blocked",
  starved: "starved",
  waitingResource: "starved",
  down: "down",
  offShift: "offShift",
  idle: "idle",
};
const STATES = BLOCK_STATES;
const LOG_LIMIT = 200;
const EMPTY: SimSnapshot = {
  timeMs: 0,
  horizonMs: 1,
  eventCount: 0,
  finished: false,
  objects: {},
  entities: [],
};

const zeroStates = (): Record<BlockState, number> =>
  Object.fromEntries(BLOCK_STATES.map((s) => [s, 0])) as Record<BlockState, number>;

/**
 * Turns the engine's snapshots of one playback into the workspace's run
 * frames: folds queues drawn inside processors into them, accumulates time per
 * state and entries per block, estimates the live KPIs from entity ids and
 * lifetimes, and logs state changes worth noticing. Snapshots older than the
 * newest one seen are ignored (responses and pushed events can interleave).
 */
export class RunProjector {
  private readonly doc: ModelDocument;
  /** model object id → editor block id */
  private readonly blockOf: ReadonlyMap<string, string>;
  private readonly stateTime = new Map<string, Record<BlockState, number>>();
  private readonly entered = new Map<string, number>();
  private readonly lastState = new Map<string, BlockState>();
  private readonly whereIs = new Map<number, string>();
  private readonly bornAt = new Map<number, number>();
  private lastTimeMs = -1;
  private lastEvents = -1;
  private maxEntityId = -1;
  private cycleSum = 0;
  private cycleCount = 0;
  private seq = 0;
  private logEntries: LogEntry[] = [];
  private last: SimSnapshot | null = null;

  constructor(doc: ModelDocument, embeddedQueues: ReadonlyMap<string, string>) {
    this.doc = doc;
    const blockOf = new Map<string, string>(doc.order.map((id) => [id, id]));
    for (const [queue, proc] of embeddedQueues) blockOf.set(queue, proc);
    this.blockOf = blockOf;
  }

  get log(): readonly LogEntry[] {
    return this.logEntries;
  }

  /** Feeds one snapshot; returns false when it is older than what was already seen. */
  accept(snapshot: SimSnapshot): boolean {
    if (snapshot.timeMs < this.lastTimeMs || snapshot.eventCount < this.lastEvents) return false;
    if (snapshot.eventCount === this.lastEvents && snapshot.timeMs === this.lastTimeMs)
      return false;
    const dt = this.lastTimeMs < 0 ? 0 : (snapshot.timeMs - this.lastTimeMs) / 1000;
    const prev = this.last;
    if (prev) {
      for (const [id, o] of Object.entries(prev.objects)) {
        const block = this.blockOf.get(id);
        if (block !== id) continue;
        const acc = this.stateTime.get(id) ?? zeroStates();
        acc[BLOCK_STATE[o.state]] += dt;
        this.stateTime.set(id, acc);
      }
    }
    this.track(snapshot);
    this.logChanges(snapshot);
    this.lastTimeMs = snapshot.timeMs;
    this.lastEvents = snapshot.eventCount;
    this.last = snapshot;
    return true;
  }

  frame(status: RunStatus, speed: RunSpeed): RunFrame {
    const s = this.last ?? EMPTY;
    const perBlock = new Map<string, SimSnapshot["entities"]>();
    for (const e of s.entities) {
      const block = this.blockOf.get(e.objectId);
      if (block === undefined) continue;
      const list = perBlock.get(block) ?? [];
      list.push(e);
      perBlock.set(block, list);
    }
    const blocks: Record<string, BlockLive> = {};
    const utilizations: number[] = [];
    for (const id of this.doc.order) {
      const o = keyed(s.objects)[id];
      if (!o) continue;
      const inside = perBlock.get(id) ?? [];
      const time = this.stateTime.get(id) ?? zeroStates();
      const total = STATES.reduce((sum, k) => sum + time[k], 0);
      const stateTime = zeroStates();
      for (const k of STATES) stateTime[k] = total > 0 ? time[k] / total : 0;
      const kind = this.doc.blocks[id]?.kind;
      if (kind === "processor" && total > 0) utilizations.push(stateTime.busy);
      blocks[id] = {
        state: BLOCK_STATE[o.state],
        contents: kind === "resourcePool" ? o.occupancy : inside.length,
        queued: inside.filter((e) => e.activity === "waiting" || (e.objectId as string) !== id)
          .length,
        inUse: o.occupancy,
        capacity: o.capacity,
        stateTime,
        entered: this.entered.get(id) ?? 0,
      };
    }
    const entities: EntityLive[] = [];
    for (const [block, list] of perBlock) {
      list.forEach((e, slot) => {
        entities.push({
          id: e.id,
          placement: { at: "block", block: objectId(block), slot },
          rework: false,
        });
      });
    }
    const arrived = this.maxEntityId + 1;
    const completed = Math.max(0, arrived - s.entities.length);
    const hours = s.timeMs / 3_600_000;
    return {
      status,
      time: s.timeMs / 1000,
      speed,
      events: s.eventCount,
      blocks,
      entities,
      kpis: {
        throughputPerHour: hours > 0 ? completed / hours : 0,
        wip: s.entities.length,
        meanCycleTimeMin: this.cycleCount > 0 ? this.cycleSum / this.cycleCount / 60_000 : null,
        utilization:
          utilizations.length > 0
            ? utilizations.reduce((a, b) => a + b, 0) / utilizations.length
            : 0,
        completed,
        arrived,
      },
    };
  }

  /** Adds a line to the run log (errors from the server, for instance). */
  note(level: LogEntry["level"], message: string, object: string | null = null): void {
    this.push({
      seq: this.seq++,
      time: Math.max(0, this.lastTimeMs) / 1000,
      level,
      object: object === null ? null : objectId(object),
      message,
    });
  }

  private track(s: SimSnapshot): void {
    const present = new Set<number>();
    for (const e of s.entities) {
      present.add(e.id);
      this.maxEntityId = Math.max(this.maxEntityId, e.id);
      if (!this.bornAt.has(e.id)) this.bornAt.set(e.id, s.timeMs);
      const block = this.blockOf.get(e.objectId) ?? e.objectId;
      if (this.whereIs.get(e.id) !== block) {
        this.entered.set(block, (this.entered.get(block) ?? 0) + 1);
        this.whereIs.set(e.id, block);
      }
    }
    for (const [id, born] of this.bornAt) {
      if (present.has(id)) continue;
      this.cycleSum += s.timeMs - born;
      this.cycleCount += 1;
      this.bornAt.delete(id);
      this.whereIs.delete(id);
    }
  }

  private logChanges(s: SimSnapshot): void {
    for (const id of this.doc.order) {
      const o = keyed(s.objects)[id];
      if (!o) continue;
      const now = BLOCK_STATE[o.state];
      const before = this.lastState.get(id);
      this.lastState.set(id, now);
      if (before === undefined || before === now) continue;
      const name = this.doc.blocks[id]?.name ?? id;
      const at = { seq: 0, time: s.timeMs / 1000, object: objectId(id) };
      if (now === "down")
        this.push({ ...at, seq: this.seq++, level: "warn", message: `${name} broke down` });
      else if (before === "down")
        this.push({ ...at, seq: this.seq++, level: "info", message: `${name} repaired` });
      else if (o.state === "offShift")
        this.push({ ...at, seq: this.seq++, level: "info", message: `${name} off shift` });
      else if (now === "blocked")
        this.push({ ...at, seq: this.seq++, level: "info", message: `${name} blocked` });
    }
    if (s.finished) this.note("info", "Run reached the horizon");
  }

  private push(entry: LogEntry): void {
    this.logEntries = [...this.logEntries.slice(-(LOG_LIMIT - 1)), entry];
  }
}
