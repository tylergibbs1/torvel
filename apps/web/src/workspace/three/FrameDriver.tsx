import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useState } from "react";
import { onDraw } from "../../state/frame-bus.ts";
import { dueFrame, frameMode, type QualityTier } from "./frame-policy.ts";

/**
 * Owns when a canvas renders (the Canvas mounts with `frameloop="never"`). Applies
 * `frameMode`: on demand when idle (scene edits, camera moves and frame-bus blends invalidate),
 * a capped loop while a run plays or something animates, and nothing while the tab is hidden or
 * the canvas is off screen. Entity motion comes from the frame bus, so the cap only changes how
 * often it is drawn, never simulation timing.
 */
export function FrameDriver({
  running,
  animating,
  tier,
}: {
  running: boolean;
  animating: boolean;
  tier: QualityTier;
}) {
  const gl = useThree((s) => s.gl);
  // setFrameloop, never a plain store write of frameloop: it also starts and stops the clock, without which
  // useFrame deltas stay 0 and damped controls never move.
  const setFrameloop = useThree((s) => s.setFrameloop);
  const advance = useThree((s) => s.advance);
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const visible = useCanvasVisible(gl.domElement) && size.width > 0 && size.height > 0;
  const mode = frameMode({ visible, running, animating, tier });
  const kind = mode.kind;
  const fps = mode.kind === "capped" ? mode.fps : 0;

  useLayoutEffect(() => {
    if (kind === "paused") {
      setFrameloop("never");
      return;
    }
    if (kind === "demand") {
      setFrameloop("demand");
      invalidate();
      // Run frames that arrive while not playing (a step, a pause blend) still redraw.
      return onDraw(() => invalidate());
    }
    setFrameloop("never");
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!dueFrame(now, last, fps)) return;
      last = now;
      // In "never" mode the clock follows the timestamp, in seconds like the clock itself.
      advance(now / 1000);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [kind, fps, setFrameloop, invalidate, advance]);

  return null;
}

/** Document visible and the element intersecting the viewport. */
function useCanvasVisible(el: HTMLElement): boolean {
  const [onScreen, setOnScreen] = useState(true);
  const [docVisible, setDocVisible] = useState(
    typeof document === "undefined" || document.visibilityState === "visible",
  );
  useEffect(() => {
    const onVis = () => setDocVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    const io = new IntersectionObserver(([e]) => setOnScreen(e?.isIntersecting ?? true));
    io.observe(el);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      io.disconnect();
    };
  }, [el]);
  return onScreen && docVisible;
}
