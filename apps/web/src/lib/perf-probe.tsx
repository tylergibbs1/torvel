import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from "react";

/**
 * React commit counter for profiling sessions. Off unless the page URL has `?perf`; then
 * every probed subtree counts its commits and render time, readable from the console:
 *
 *   __unbuiltPerf.reset(); // …wait 5 s…  __unbuiltPerf.read()
 *
 * `read()` returns commits per second and milliseconds per second for each probe id.
 */
interface Tally {
  commits: number;
  ms: number;
}

const enabled = typeof window !== "undefined" && new URLSearchParams(location.search).has("perf");
const tallies = new Map<string, Tally>();
let since = 0;

const onRender: ProfilerOnRenderCallback = (id, _phase, actualDuration) => {
  const tally = tallies.get(id) ?? { commits: 0, ms: 0 };
  tally.commits += 1;
  tally.ms += actualDuration;
  tallies.set(id, tally);
};

if (enabled) {
  since = performance.now();
  Object.assign(window, {
    __unbuiltPerf: {
      reset() {
        tallies.clear();
        since = performance.now();
      },
      read() {
        const seconds = (performance.now() - since) / 1000;
        return Object.fromEntries(
          [...tallies].map(([id, t]) => [
            id,
            {
              commitsPerSec: +(t.commits / seconds).toFixed(1),
              msPerSec: +(t.ms / seconds).toFixed(1),
            },
          ]),
        );
      },
    },
  });
}

export function PerfProbe({ id, children }: { id: string; children: ReactNode }) {
  if (!enabled) return children;
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  );
}
