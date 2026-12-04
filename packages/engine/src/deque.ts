/** Growable ring buffer with O(1) push/pop at both ends. */
export class Deque<T> {
  private buf: (T | undefined)[] = new Array(16);
  private head = 0;
  private len = 0;

  get length(): number {
    return this.len;
  }

  pushBack(item: T): void {
    if (this.len === this.buf.length) this.grow();
    this.buf[(this.head + this.len) & (this.buf.length - 1)] = item;
    this.len++;
  }

  peekFront(): T | undefined {
    return this.len === 0 ? undefined : this.buf[this.head];
  }

  peekBack(): T | undefined {
    return this.len === 0
      ? undefined
      : this.buf[(this.head + this.len - 1) & (this.buf.length - 1)];
  }

  popFront(): T | undefined {
    if (this.len === 0) return undefined;
    const item = this.buf[this.head];
    this.buf[this.head] = undefined;
    this.head = (this.head + 1) & (this.buf.length - 1);
    this.len--;
    return item;
  }

  popBack(): T | undefined {
    if (this.len === 0) return undefined;
    const i = (this.head + this.len - 1) & (this.buf.length - 1);
    const item = this.buf[i];
    this.buf[i] = undefined;
    this.len--;
    return item;
  }

  /** Removes the first occurrence of `item`, keeping the order of the rest. O(n). */
  remove(item: T): boolean {
    const items = [...this];
    const at = items.indexOf(item);
    if (at < 0) return false;
    items.splice(at, 1);
    this.buf = new Array(this.buf.length);
    this.head = 0;
    this.len = 0;
    for (const x of items) this.pushBack(x);
    return true;
  }

  *[Symbol.iterator](): Generator<T> {
    for (let i = 0; i < this.len; i++) {
      yield this.buf[(this.head + i) & (this.buf.length - 1)] as T;
    }
  }

  private grow(): void {
    const next: (T | undefined)[] = new Array(this.buf.length * 2);
    for (let i = 0; i < this.len; i++) next[i] = this.buf[(this.head + i) & (this.buf.length - 1)];
    this.buf = next;
    this.head = 0;
  }
}
