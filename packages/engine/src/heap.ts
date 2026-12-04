/** Event ordering key: time, then phase (lower first), then insertion sequence. */
export interface HeapEvent {
  readonly time: number;
  readonly phase: number;
  readonly seq: number;
  cancelled: boolean;
}

function before(a: HeapEvent, b: HeapEvent): boolean {
  if (a.time !== b.time) return a.time < b.time;
  if (a.phase !== b.phase) return a.phase < b.phase;
  return a.seq < b.seq;
}

/** Binary min-heap. Cancelled events stay in the heap and are skipped by the caller. */
export class EventHeap<E extends HeapEvent> {
  private readonly items: E[] = [];

  get size(): number {
    return this.items.length;
  }

  peek(): E | undefined {
    return this.items[0];
  }

  /** Whether any event not cancelled matches `test`, in no particular order. */
  some(test: (event: E) => boolean): boolean {
    return this.items.some((e) => !e.cancelled && test(e));
  }

  push(event: E): void {
    const items = this.items;
    let i = items.length;
    items.push(event);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const p = items[parent] as E;
      if (!before(event, p)) break;
      items[i] = p;
      i = parent;
    }
    items[i] = event;
  }

  pop(): E | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined || items.length === 0) return top;
    const n = items.length;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      let c = l;
      if (r < n && before(items[r] as E, items[l] as E)) c = r;
      const child = items[c] as E;
      if (!before(child, last)) break;
      items[i] = child;
      i = c;
    }
    items[i] = last;
    return top;
  }
}
