export type Unsubscribe = () => void;

/** Holds the latest value and hands it to each new subscriber at once. */
export class Latest<T> {
  private readonly listeners = new Set<(value: T) => void>();
  private value: T;
  constructor(initial: T) {
    this.value = initial;
  }
  get current(): T {
    return this.value;
  }
  subscribe(listener: (value: T) => void): Unsubscribe {
    this.listeners.add(listener);
    listener(this.value);
    return () => this.listeners.delete(listener);
  }
  emit(value: T): void {
    this.value = value;
    for (const l of this.listeners) l(value);
  }
}
