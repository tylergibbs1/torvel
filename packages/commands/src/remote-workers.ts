import type { ReplicationExecutor } from "@torvel/experiments";
import { type ConnectedWorker, createRemoteExecutor } from "@torvel/experiments/remote";

/**
 * The remote workers a session's experiments and studies run on (workers.connect). With none
 * connected they run on the session's own executor; with some, only on them, so where an
 * experiment ran is always one answer.
 */
export class RemoteWorkers {
  private connected: readonly ConnectedWorker[] = [];
  private executor: ReplicationExecutor | null = null;

  list(): readonly ConnectedWorker[] {
    return this.connected;
  }

  /** Adds a worker, replacing one at the same URL. */
  add(worker: ConnectedWorker): void {
    this.connected = [...this.connected.filter((w) => w.url !== worker.url), worker];
    this.rebuild();
  }

  /** False when no worker has that URL. */
  remove(url: string): boolean {
    const before = this.connected.length;
    this.connected = this.connected.filter((w) => w.url !== url);
    this.rebuild();
    return this.connected.length < before;
  }

  /** The executor for the next experiment: remote when any worker is connected. */
  executorOr(local: ReplicationExecutor): ReplicationExecutor {
    return this.executor ?? local;
  }

  private rebuild(): void {
    // Running jobs keep the executor they started with; a remote one holds nothing to close.
    this.executor = this.connected.length === 0 ? null : createRemoteExecutor(this.connected);
  }
}
