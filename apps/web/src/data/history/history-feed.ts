import type { RunHistory } from "@torvel/contracts";
import { Latest, type Unsubscribe } from "../server/emitter.ts";
import { RunHistoryBuffer } from "./run-history.ts";

/** The run's history as a source holds it; a new view (and version) after every change. */
export interface HistoryView {
  readonly history: Readonly<RunHistory> | null;
  readonly version: number;
}

/** A window of the recorded history to fetch (the `simulation.history` command's input). */
export interface HistoryWindow {
  readonly fromMs: number;
  readonly toMs?: number;
  /** At most this many segments per lane; shorter segments are merged with exact totals. */
  readonly maxSegments?: number;
}

/** Collects a run's history chunks and hands each new state to subscribers. */
export class HistoryFeed {
  private readonly buffer = new RunHistoryBuffer();
  private readonly views = new Latest<HistoryView>({ history: null, version: 0 });

  apply(chunk: RunHistory): void {
    this.buffer.apply(chunk);
    this.announce();
  }

  clear(): void {
    if (this.buffer.current === null) return;
    this.buffer.clear();
    this.announce();
  }

  /** A copy of everything recorded so far. */
  snapshot(): RunHistory | null {
    const h = this.buffer.current;
    return h === null ? null : structuredClone(h);
  }

  subscribe(listener: (view: HistoryView) => void): Unsubscribe {
    return this.views.subscribe(listener);
  }

  private announce(): void {
    this.views.emit({ history: this.buffer.current, version: this.buffer.version });
  }
}
