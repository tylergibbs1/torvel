import { useFrame } from "@react-three/fiber";
import type { TimingName } from "../../lib/timing-budgets.ts";
import { timings } from "../../lib/timings.ts";

/** Ends `ends` (lib/timings.ts) once this canvas draws a frame. Mount inside a `<Canvas>`. */
export function FrameTimings({ ends }: { ends: readonly TimingName[] }) {
  useFrame(() => {
    for (const name of ends) timings.endAfterPaint(name);
  });
  return null;
}
