/**
 * Columnar, bounded record of one piecewise-constant signal: a state code and
 * a level (occupancy, WIP) that change only at event instants, plus counters
 * incremented at instants.
 *
 * Row i is the segment `[t[i], t[i+1])`; the last row is open and runs to an
 * end the reader supplies ("now"). An exact row held one code and one level
 * throughout, so it stores just those. A merged row stands for several and
 * stores exact totals: time per state code, the integral and maximum of the
 * level. Counter increments are stored for every row. Merging neighbouring
 * rows adds totals, so durations, means and counts over any span between
 * retained row starts stay exact however coarse the rows get.
 *
 * Memory bound: at most `capacity` rows. Rows are merged by one rule: a row
 * start is kept only while one of the two segments it touches is at least
 * `minSpan` long. `minSpan` starts at 0 (every change kept). When the track
 * fills, `minSpan` becomes ⌈4·horizon / capacity⌉ and the rule is applied to
 * every row; at most horizon/minSpan segments can be that long and each kept
 * row start touches one, so at most capacity/2 + 2 rows remain, and rows
 * added later follow the same rule: the track never fills again.
 */
const INITIAL_ROWS = 256;
/** Four 8-byte columns and two 1-byte ones, plus 8 bytes per total. */
const rowBytes = (totals: number) => 8 * 4 + 2 + 8 * totals;
const NONE = new Float64Array(0);

const EXACT = 0;
const MERGED = 1;

export class Track {
  /** State codes with time accounting (0: the code carries no time totals). */
  readonly stateCount: number;
  readonly counterCount: number;
  readonly capacity: number;
  private readonly horizon: number;
  /** Shortest segment a row start must touch to be kept; 0 while every change is kept. */
  minSpan = 0;
  length = 0;
  /** Rows allocated so far: grows by doubling up to `capacity`. */
  private allocated: number;

  t: Float64Array;
  code: Uint8Array;
  level: Float64Array;
  kind: Uint8Array;
  /** rows × counterCount: counter increments. */
  private counters: Float64Array;
  /**
   * Merged rows only, allocated at the first merge: peak and integral of the
   * level, and rows × stateCount time per state code.
   */
  private peak = NONE;
  private area = NONE;
  private stateTotals = NONE;

  constructor(
    capacity: number,
    stateCount: number,
    counterCount: number,
    horizon: number,
    initial = Math.min(capacity, INITIAL_ROWS),
  ) {
    this.capacity = capacity;
    this.stateCount = stateCount;
    this.counterCount = counterCount;
    this.horizon = horizon;
    this.allocated = initial;
    this.t = new Float64Array(initial);
    this.code = new Uint8Array(initial);
    this.level = new Float64Array(initial);
    this.kind = new Uint8Array(initial);
    this.counters = new Float64Array(initial * counterCount);
  }

  /** Most bytes a track of this shape can hold (its memory bound). */
  static maxBytes(capacity: number, stateCount: number, counterCount: number): number {
    return capacity * rowBytes(stateCount + counterCount);
  }

  /** Bytes the columns hold now. */
  get bytes(): number {
    return this.allocated * rowBytes(this.stateCount + this.counterCount);
  }

  get lastCode(): number {
    return this.length === 0 ? -1 : (this.code[this.length - 1] as number);
  }

  get lastLevel(): number {
    return this.length === 0 ? -1 : (this.level[this.length - 1] as number);
  }

  /**
   * Starts a new segment at `time` (after the previous start) with `code` and
   * `level`; `increments` (one per counter, or null) are the counter changes
   * at that instant.
   */
  append(time: number, code: number, level: number, increments: ArrayLike<number> | null): void {
    if (this.length === this.capacity) this.compact();
    else if (this.length === this.allocated) this.grow();
    if (this.mergesLast(time)) {
      this.merge(this.length - 2, this.length - 1, time);
      this.length--;
    }
    const r = this.length++;
    this.t[r] = time;
    this.code[r] = code;
    this.level[r] = level;
    this.kind[r] = EXACT;
    const m = this.counterCount;
    for (let k = 0; k < m; k++) this.counters[r * m + k] = increments?.[k] ?? 0;
  }

  isMerged(r: number): boolean {
    return this.kind[r] === MERGED;
  }

  /** Time in state code `k` during row `r`, which ends at `end` if it is the last row. */
  stateMs(r: number, k: number, end: number): number {
    if (this.kind[r] === MERGED) return this.stateTotals[r * this.stateCount + k] as number;
    return this.code[r] === k ? this.rowEnd(r, end) - (this.t[r] as number) : 0;
  }

  /** Integral of the level over row `r`. */
  levelArea(r: number, end: number): number {
    if (this.kind[r] === MERGED) return this.area[r] as number;
    return (this.level[r] as number) * (this.rowEnd(r, end) - (this.t[r] as number));
  }

  levelMax(r: number): number {
    return (this.kind[r] === MERGED ? this.peak[r] : this.level[r]) as number;
  }

  counter(r: number, k: number): number {
    return this.counters[r * this.counterCount + k] as number;
  }

  rowEnd(r: number, end: number): number {
    return r + 1 < this.length ? (this.t[r + 1] as number) : end;
  }

  /** Largest row index whose start is at or before `time` (0 when `time` precedes every row). */
  rowAt(time: number): number {
    let lo = 0;
    let hi = this.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.t[mid] as number) <= time) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Copy of the rows overlapping `[from, to)`, the last one ending at `end`
   * (the next row's start, or `now`), coarsened (if `maxRows` is given) to at
   * most `maxRows` rows by the same merge rule.
   */
  window(
    from: number,
    to: number,
    now: number,
    maxRows: number | null,
  ): { readonly rows: Track; readonly end: number } {
    if (this.length === 0) {
      return { rows: new Track(1, this.stateCount, this.counterCount, 1, 1), end: now };
    }
    const first = this.rowAt(from);
    const last = Math.max(first, to > from ? this.rowAt(to - 1) : first);
    const count = last - first + 1;
    const end = this.rowEnd(last, now);
    const out = new Track(count, this.stateCount, this.counterCount, this.horizon, count);
    const m = this.counterCount;
    const sc = this.stateCount;
    out.t.set(this.t.subarray(first, last + 1));
    out.code.set(this.code.subarray(first, last + 1));
    out.level.set(this.level.subarray(first, last + 1));
    out.kind.set(this.kind.subarray(first, last + 1));
    out.counters.set(this.counters.subarray(first * m, (last + 1) * m));
    if (this.peak !== NONE) {
      out.allocateMergeColumns();
      out.peak.set(this.peak.subarray(first, last + 1));
      out.area.set(this.area.subarray(first, last + 1));
      out.stateTotals.set(this.stateTotals.subarray(first * sc, (last + 1) * sc));
    }
    out.length = count;
    out.minSpan = this.minSpan;
    if (maxRows !== null && count > maxRows) {
      const span = end - (out.t[0] as number);
      out.minSpan = Math.max(out.minSpan, Math.ceil((2 * span) / (maxRows - 2)));
      out.applyRule();
    }
    return { rows: out, end };
  }

  /** Whether a row starting at `time` makes the current last row start redundant. */
  private mergesLast(time: number): boolean {
    const n = this.length;
    if (n < 2 || this.minSpan === 0) return false;
    const p = this.t[n - 1] as number;
    return p - (this.t[n - 2] as number) < this.minSpan && time - p < this.minSpan;
  }

  /** Folds row `from` (ending at `end`) into row `into`, the row before it. */
  private merge(into: number, from: number, end: number): void {
    this.materialize(into, this.t[from] as number);
    this.materialize(from, end);
    const sc = this.stateCount;
    for (let k = 0; k < sc; k++) {
      this.stateTotals[into * sc + k] =
        (this.stateTotals[into * sc + k] as number) + (this.stateTotals[from * sc + k] as number);
    }
    const m = this.counterCount;
    for (let k = 0; k < m; k++) {
      this.counters[into * m + k] =
        (this.counters[into * m + k] as number) + (this.counters[from * m + k] as number);
    }
    this.area[into] = (this.area[into] as number) + (this.area[from] as number);
    this.peak[into] = Math.max(this.peak[into] as number, this.peak[from] as number);
  }

  /** Writes an exact row `r` (ending at `end`) out as totals, so it can be merged. */
  private materialize(r: number, end: number): void {
    if (this.kind[r] === MERGED) return;
    if (this.peak === NONE) this.allocateMergeColumns();
    const len = end - (this.t[r] as number);
    const level = this.level[r] as number;
    this.area[r] = level * len;
    this.peak[r] = level;
    const sc = this.stateCount;
    for (let k = 0; k < sc; k++) this.stateTotals[r * sc + k] = 0;
    if (sc > 0) this.stateTotals[r * sc + (this.code[r] as number)] = len;
    this.kind[r] = MERGED;
  }

  private copyRow(from: number, to: number): void {
    this.t[to] = this.t[from] as number;
    this.code[to] = this.code[from] as number;
    this.level[to] = this.level[from] as number;
    this.kind[to] = this.kind[from] as number;
    this.peak[to] = this.peak[from] as number;
    this.area[to] = this.area[from] as number;
    const sc = this.stateCount;
    this.stateTotals.copyWithin(to * sc, from * sc, (from + 1) * sc);
    const m = this.counterCount;
    this.counters.copyWithin(to * m, from * m, (from + 1) * m);
  }

  private allocateMergeColumns(): void {
    this.peak = new Float64Array(this.allocated);
    this.area = new Float64Array(this.allocated);
    this.stateTotals = new Float64Array(this.allocated * this.stateCount);
  }

  private grow(): void {
    const size = Math.min(this.capacity, this.allocated * 2);
    const f64 = (old: Float64Array, per = 1) => {
      const next = new Float64Array(size * per);
      next.set(old);
      return next;
    };
    const u8 = (old: Uint8Array) => {
      const next = new Uint8Array(size);
      next.set(old);
      return next;
    };
    this.t = f64(this.t);
    this.code = u8(this.code);
    this.level = f64(this.level);
    this.kind = u8(this.kind);
    this.counters = f64(this.counters, this.counterCount);
    if (this.peak !== NONE) {
      this.peak = f64(this.peak);
      this.area = f64(this.area);
      this.stateTotals = f64(this.stateTotals, this.stateCount);
    }
    this.allocated = size;
  }

  private compact(): void {
    this.minSpan = Math.max(1, this.minSpan * 2, Math.ceil((4 * this.horizon) / this.capacity));
    this.applyRule();
  }

  /** Re-applies the merge rule to every row in order (only rows followed by another merge). */
  private applyRule(): void {
    const n = this.length;
    this.length = 0;
    for (let r = 0; r < n; r++) {
      const time = this.t[r] as number;
      if (this.mergesLast(time)) {
        this.merge(this.length - 2, this.length - 1, time);
        this.copyRow(r, this.length - 1);
      } else {
        this.copyRow(r, this.length);
        this.length++;
      }
    }
  }
}
