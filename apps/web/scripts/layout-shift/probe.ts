/**
 * In-page instruments for the layout-shift scan. Each function is serialised with toString() and
 * run in the page, so it may use only its arguments and browser globals.
 */

/** Rounded [x, y, width, height]. */
export type Box = readonly [number, number, number, number];

export interface ShiftEntry {
  readonly t: number;
  readonly value: number;
  readonly hadRecentInput: boolean;
  readonly sources: readonly { node: string; from: Box; to: Box }[];
}

export interface Move {
  readonly t: number;
  readonly name: string;
  readonly from: Box;
  readonly to: Box;
}

export interface Recording {
  readonly shifts: readonly ShiftEntry[];
  readonly moves: readonly Move[];
  readonly inputs: readonly number[];
  /** Every animation frame while armed: a render that blocks the page makes no frames. */
  readonly frames: readonly number[];
  readonly now: number;
}

/**
 * Installed before the app's own scripts. Records Layout Instability entries, and every frame
 * the box of each tracked element (the chrome: toolbar controls, panels, tabs, the dock strip),
 * so moves the CLS API ignores (after input, transforms, width-only changes) are caught too.
 * Also wraps WebSocket so the scan can hold server commands (a slow server) and drop the link.
 */
export function install(track: string) {
  type Rec = {
    shifts: unknown[];
    moves: unknown[];
    inputs: number[];
    frames: number[];
    last: Map<string, number[]>;
    armed: boolean;
    held: Set<string>;
    queue: { socket: WebSocket; data: string }[];
    sockets: Set<WebSocket>;
    offline: boolean;
  };
  const w = window as unknown as { __shift?: Rec };
  if (w.__shift) return;
  const rec: Rec = {
    shifts: [],
    moves: [],
    inputs: [],
    frames: [],
    last: new Map(),
    armed: false,
    held: new Set(),
    queue: [],
    sockets: new Set(),
    offline: false,
  };
  w.__shift = rec;
  const box = (r: DOMRectReadOnly) =>
    [r.x, r.y, r.width, r.height].map((n) => Math.round(n)) as number[];
  const describe = (n: Node | null): string => {
    if (!(n instanceof Element)) return n?.nodeName ?? "?";
    const handle = n.closest("[data-handle]")?.getAttribute("data-handle");
    const text = (n.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 32);
    return `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ""}${handle ? ` in [${handle}]` : ""}${text ? ` "${text}"` : ""}`;
  };
  new PerformanceObserver((list) => {
    if (!rec.armed) return;
    for (const e of list.getEntries() as unknown as {
      startTime: number;
      value: number;
      hadRecentInput: boolean;
      sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[];
    }[])
      rec.shifts.push({
        t: Math.round(e.startTime),
        value: e.value,
        hadRecentInput: e.hadRecentInput,
        sources: e.sources.map((s) => ({
          node: describe(s.node),
          from: box(s.previousRect),
          to: box(s.currentRect),
        })),
      });
  }).observe({ type: "layout-shift", buffered: false });

  const names = (): Map<string, Element> => {
    const out = new Map<string, Element>();
    for (const el of document.querySelectorAll(track)) {
      const name =
        el.getAttribute("data-handle") ??
        (el.getAttribute("data-slot") === "resizable-panel" ? `panel:${el.id}` : null) ??
        el.getAttribute("data-track");
      if (name && !out.has(name)) out.set(name, el);
    }
    return out;
  };
  const frame = () => {
    if (rec.armed) {
      const t = Math.round(performance.now());
      rec.frames.push(t);
      for (const [name, el] of names()) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const b = box(r);
        const prev = rec.last.get(name);
        if (prev?.some((v, i) => Math.abs(v - (b[i] ?? 0)) > 1))
          rec.moves.push({ t, name, from: prev, to: b });
        rec.last.set(name, b);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const Native = window.WebSocket;
  class Held extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(rec.offline ? "ws://127.0.0.1:9/" : url, protocols);
      rec.sockets.add(this);
    }
    override send(data: Parameters<WebSocket["send"]>[0]) {
      if (typeof data === "string") {
        const command = /"command":"([^"]+)"/.exec(data)?.[1];
        if (command && rec.held.has(command)) {
          rec.queue.push({ socket: this, data });
          return;
        }
      }
      super.send(data);
    }
  }
  window.WebSocket = Held;
}

/** Starts recording from a still page: forgets earlier boxes and entries. */
export function arm() {
  const rec = (window as unknown as { __shift: { [k: string]: unknown } }).__shift;
  rec.shifts = [];
  rec.moves = [];
  rec.inputs = [];
  rec.frames = [];
  (rec.last as Map<string, unknown>).clear();
  rec.armed = true;
}

export function markInput() {
  (window as unknown as { __shift: { inputs: number[] } }).__shift.inputs.push(
    Math.round(performance.now()),
  );
}

export function take(): Recording {
  const rec = (window as unknown as { __shift: Recording & { armed: boolean } }).__shift;
  return {
    shifts: rec.shifts,
    moves: rec.moves,
    inputs: rec.inputs,
    frames: rec.frames,
    now: Math.round(performance.now()),
  };
}

/** Holds (or releases and flushes) server commands by name. */
export function hold(commands: string[], on: boolean) {
  const rec = (
    window as unknown as {
      __shift: { held: Set<string>; queue: { socket: WebSocket; data: string }[] };
    }
  ).__shift;
  for (const c of commands) on ? rec.held.add(c) : rec.held.delete(c);
  if (on) return;
  const queue = rec.queue;
  rec.queue = [];
  for (const q of queue)
    if (q.socket.readyState === WebSocket.OPEN) WebSocket.prototype.send.call(q.socket, q.data);
}

/** Drops the server link (new sockets fail) or lets it come back. */
export function offline(on: boolean) {
  const rec = (window as unknown as { __shift: { offline: boolean; sockets: Set<WebSocket> } })
    .__shift;
  rec.offline = on;
  if (on) for (const s of rec.sockets) s.close();
}

/** Boxes of the elements `selectors` name, or null where one is missing. */
export function boxes(selectors: Record<string, string>): Record<string, Box | null> {
  const out: Record<string, Box | null> = {};
  for (const [name, sel] of Object.entries(selectors)) {
    const el = document.querySelector(sel);
    const r = el?.getBoundingClientRect();
    out[name] = r
      ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
      : null;
  }
  return out;
}

/**
 * The boxes a skeleton or a loaded view is made of: the root, then its children and their
 * children (depth 2), each keyed by its path ("0", "0.1") and clipped to what is on screen. Hidden and empty boxes are skipped.
 */
export function structure(root: string): Record<string, Box> {
  const el = document.querySelector(root);
  const out: Record<string, Box> = {};
  if (!el) return out;
  // What is on screen: the root, cut by every ancestor that clips (a scroller hides the rest).
  const r = el.getBoundingClientRect();
  let r0 = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  for (let a = el.parentElement; a; a = a.parentElement) {
    if (getComputedStyle(a).overflow === "visible") continue;
    const c = a.getBoundingClientRect();
    r0 = {
      left: Math.max(r0.left, c.left),
      top: Math.max(r0.top, c.top),
      right: Math.min(r0.right, c.right),
      bottom: Math.min(r0.bottom, c.bottom),
    };
  }
  const put = (key: string, node: Element) => {
    const r = node.getBoundingClientRect();
    const x = Math.max(r.left, r0.left);
    const y = Math.max(r.top, r0.top);
    const w = Math.min(r.right, r0.right) - x;
    const h = Math.min(r.bottom, r0.bottom) - y;
    if (w < 1 || h < 1) return false;
    out[key] = [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
    return true;
  };
  put("root", el);
  let i = 0;
  for (const child of el.children) {
    if (!put(String(i), child)) continue;
    let j = 0;
    for (const grand of child.children) if (put(`${i}.${j}`, grand)) j++;
    i++;
  }
  return out;
}

/** Outlines boxes over the page (skeleton dashed red, loaded green) for the overlay shot. */
export function outline(skeleton: Box[], loaded: Box[]) {
  const layer = document.createElement("div");
  layer.setAttribute("data-scan-overlay", "");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const draw = (b: Box, style: string) => {
    const d = document.createElement("div");
    d.style.cssText = `position:absolute;left:${b[0]}px;top:${b[1]}px;width:${b[2]}px;height:${b[3]}px;${style}`;
    layer.append(d);
  };
  for (const b of loaded) draw(b, "outline:1px solid rgba(0,200,120,.9)");
  for (const b of skeleton) draw(b, "outline:1px dashed rgba(255,60,60,.95)");
  document.body.append(layer);
}
