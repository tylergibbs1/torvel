/**
 * The runtime the demos share: scale a fixed-size design to its column, pick the design that is
 * showing, play a script only while it is on screen, and move the pointer between named targets.
 * With reduced motion nothing plays and the server-rendered poster frame stays.
 */

class Stopped extends Error {}

export interface Act {
  readonly stage: HTMLElement;
  wait(ms: number): Promise<void>;
  /** Sets (true), removes (false) or assigns a data attribute on the stage. */
  set(name: string, value: boolean | string): void;
  has(target: string): boolean;
  move(target: string, opts?: { dx?: number; dy?: number }): Promise<void>;
  click(target: string): Promise<void>;
  /** Hides the pointer at its current place. */
  rest(): void;
  /** Rolls a number in an element from `from` to `to`. */
  count(name: string, from: number, to: number, ms: number, digits?: number): Promise<void>;
  signal: AbortSignal;
}

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scales every `.fx-stage` in `root` to its container's width. */
export function fitStages(root: HTMLElement) {
  const stages = [...root.querySelectorAll<HTMLElement>(".fx-stage")];
  const refit = () => {
    for (const s of stages) {
      const w = Number(s.dataset.w);
      const box = s.parentElement?.clientWidth ?? w;
      s.style.setProperty("--fx-scale", String(Math.min(1, box / w)));
    }
  };
  refit();
  new ResizeObserver(refit).observe(root);
}

/** The design currently showing (the other is display: none at this width). */
function visibleStage(root: HTMLElement): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>(".fx-stage")].find(
    (s) => s.offsetParent !== null,
  ) as HTMLElement | null;
}

function scaleOf(stage: HTMLElement) {
  return Number(getComputedStyle(stage).getPropertyValue("--fx-scale")) || 1;
}

/** A target's centre in design pixels, relative to the stage. */
function centre(stage: HTMLElement, el: Element) {
  const s = stage.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const k = scaleOf(stage);
  return { x: (r.left + r.width / 2 - s.left) / k, y: (r.top + r.height / 2 - s.top) / k };
}

function makeAct(stage: HTMLElement, signal: AbortSignal): Act {
  const cursor = stage.querySelector<SVGElement>(".fx-cursor");
  let at = { x: Number(stage.dataset.w) * 0.72, y: Number(stage.dataset.h) * 0.82 };
  const wait = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new Stopped());
      const t = setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(new Stopped());
        },
        { once: true },
      );
    });
  const find = (target: string) => stage.querySelector(`[data-t="${target}"]`);
  const place = (ms: number) => {
    // The pointer and anything it carries (a dragged block) read these.
    stage.style.setProperty("--fx-cms", `${ms}ms`);
    stage.style.setProperty("--fx-cx", `${at.x}px`);
    stage.style.setProperty("--fx-cy", `${at.y}px`);
    if (cursor) cursor.dataset.on = "";
  };
  place(0);
  return {
    stage,
    signal,
    wait,
    set(name, value) {
      if (value === false) stage.removeAttribute(`data-${name}`);
      else stage.setAttribute(`data-${name}`, value === true ? "" : value);
    },
    has: (target) => find(target) !== null,
    async move(target, opts = {}) {
      const el = find(target);
      if (!el) return;
      const c = centre(stage, el);
      const next = { x: c.x + (opts.dx ?? 0), y: c.y + (opts.dy ?? 0) };
      const ms = Math.round(Math.min(900, Math.max(380, Math.hypot(next.x - at.x, next.y - at.y))));
      at = next;
      place(ms);
      await wait(ms + 60);
    },
    async click(target) {
      await this.move(target);
      const el = find(target);
      cursor?.setAttribute("data-press", "");
      el?.setAttribute("data-press", "");
      await wait(140);
      cursor?.removeAttribute("data-press");
      el?.removeAttribute("data-press");
      await wait(120);
    },
    rest() {
      if (cursor) delete cursor.dataset.on;
    },
    async count(name, from, to, ms, digits = 1) {
      const el = stage.querySelector<HTMLElement>(`[data-v="${name}"]`);
      if (!el) return;
      const start = performance.now();
      for (;;) {
        const t = Math.min(1, (performance.now() - start) / ms);
        const eased = 1 - (1 - t) ** 3;
        el.textContent = (from + (to - from) * eased).toFixed(digits);
        if (t === 1) return;
        await wait(50);
      }
    },
  };
}

/**
 * A demo: the script that plays, and the poster frame it shows whenever it is not playing.
 * The poster is required so a demo that scrolls away mid-beat never freezes on a half-built
 * frame (an empty pane, a missing block).
 */
export interface Demo {
  script(act: Act): Promise<void>;
  poster(stage: HTMLElement): void;
}

/**
 * Plays `demo` on the visible design of `root` in a loop while it is at least partly on screen
 * and the tab is visible; on a pause it shows the poster, and it restarts from the top after.
 */
export function playWhenVisible(root: HTMLElement, demo: Demo): { restart: () => void } {
  let controller: AbortController | null = null;
  let playing: HTMLElement | null = null;
  let onScreen = false;
  const stop = () => {
    controller?.abort();
    controller = null;
    if (!playing) return;
    const cursor = playing.querySelector<SVGElement>(".fx-cursor");
    cursor?.removeAttribute("data-on");
    cursor?.removeAttribute("data-press");
    demo.poster(playing);
    playing = null;
  };
  const start = () => {
    if (controller || !onScreen || document.hidden || reducedMotion()) return;
    const stage = visibleStage(root);
    if (!stage) return;
    const current = new AbortController();
    controller = current;
    playing = stage;
    const act = makeAct(stage, current.signal);
    const loop = async () => {
      for (;;) await demo.script(act);
    };
    loop().catch((e: unknown) => {
      if (!(e instanceof Stopped)) throw e;
    });
  };
  new IntersectionObserver(
    ([entry]) => {
      onScreen = entry?.isIntersecting ?? false;
      if (onScreen) start();
      else stop();
    },
    { threshold: 0.25 },
  ).observe(root);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  let width = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === width) return;
    width = innerWidth;
    stop();
    start();
  });
  return {
    restart() {
      stop();
      start();
    },
  };
}
