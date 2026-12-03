import type { Trace, TraceEntry } from "@unbuilt/contracts";

/** Keeps the first `maxEntries` trace entries and counts the rest as dropped. */
export class TraceRecorder {
  private readonly entries: TraceEntry[] = [];
  private dropped = 0;

  private readonly maxEntries: number;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  record(entry: TraceEntry): void {
    if (this.entries.length < this.maxEntries) this.entries.push(entry);
    else this.dropped++;
  }

  toTrace(): Trace {
    return { entries: [...this.entries], complete: this.dropped === 0, dropped: this.dropped };
  }
}
