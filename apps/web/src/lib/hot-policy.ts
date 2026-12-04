/**
 * Which edits the dev server may hot-swap. Modules under data/, state/ and boot/ hold the
 * window's one source, its connection and its stores; re-running one makes a second copy beside
 * the one every component still holds, and the window goes blank. An edit that would re-run any
 * of them reloads the page instead.
 */
const WINDOW_STATE = /\/src\/(data|state|boot)\//;

/** Enough of Vite's module graph to walk from a changed module to everything that imports it. */
export interface HotModule {
  readonly file: string | null;
  readonly importers: ReadonlySet<HotModule>;
}

/** True when the edit re-runs a module that holds window state, directly or through imports. */
export function reloadsPage(changed: Iterable<HotModule>): boolean {
  const seen = new Set<HotModule>();
  const queue = [...changed];
  for (let m = queue.pop(); m !== undefined; m = queue.pop()) {
    if (seen.has(m)) continue;
    seen.add(m);
    if (m.file !== null && WINDOW_STATE.test(m.file)) return true;
    queue.push(...m.importers);
  }
  return false;
}
