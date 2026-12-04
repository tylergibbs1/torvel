// The smallest Chrome DevTools Protocol client the README media script needs: one page, driven
// with the same input events a person makes (clicks, keys, wheel, drags), and a screencast.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Listener = (method: string, params: Record<string, unknown>) => void;

/** A key as CDP wants it; `modifiers` is the CDP bit mask (4 = Meta). */
interface Key {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers?: number;
}
export const KEYS = {
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  enter: { key: "Enter", code: "Enter", keyCode: 13 },
  commandK: { key: "k", code: "KeyK", keyCode: 75, modifiers: 4 },
} as const satisfies Record<string, Key>;

export class Page {
  private id = 0;
  private readonly pending = new Map<number, (r: Record<string, unknown>) => void>();
  private readonly listeners = new Set<Listener>();
  private readonly ws: WebSocket;
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (m) => {
      const d = JSON.parse(String(m.data));
      if (d.id) this.pending.get(d.id)?.(d.result ?? {});
      else for (const l of this.listeners) l(d.method, d.params);
    });
  }
  static async open(devtoolsPort: number): Promise<Page> {
    const targets = async () => (await fetch(`http://127.0.0.1:${devtoolsPort}/json`)).json();
    let list = null;
    for (const end = Date.now() + 30_000; !list; ) {
      if (Date.now() > end) throw new Error(`Chrome did not open DevTools on ${devtoolsPort}`);
      list = await targets().catch(() => sleep(250).then(() => null));
    }
    const ws = new WebSocket(
      list.find((t: { type: string }) => t.type === "page").webSocketDebuggerUrl,
    );
    await new Promise((r) => ws.addEventListener("open", r));
    return new Page(ws);
  }
  send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      this.pending.set(++this.id, resolve);
      this.ws.send(JSON.stringify({ id: this.id, method, params }));
    });
  }
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return (r.result as { value: T }).value;
  }
  /** Polls until `expression` is truthy. */
  async until(expression: string, what: string, timeoutMs = 30_000) {
    for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(250))
      if (await this.eval<boolean>(expression)) return;
    throw new Error(`Timed out waiting for ${what}`);
  }
  /** The centre of the visible control (button, tab or menu item) whose name matches. */
  private async find(name: string | RegExp, timeoutMs: number): Promise<{ x: number; y: number }> {
    const test = typeof name === "string" ? `n === ${JSON.stringify(name)}` : `${name}.test(n)`;
    const expr = `(() => { const e = [...document.querySelectorAll("button,[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option]")].find((b) => { const n = (b.getAttribute("aria-label") || b.textContent).trim(); const r = b.getBoundingClientRect(); return r.width > 0 && ${test}; }); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
    for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(250)) {
      const at = await this.eval<{ x: number; y: number } | null>(expr);
      if (at) return at;
    }
    throw new Error(`No control named ${name}`);
  }
  async mouse(type: string, x: number, y: number, button = "none", extra: object = {}) {
    const buttons = { none: 0, left: 1, right: 2 }[button] ?? 0;
    await this.send("Input.dispatchMouseEvent", { type, x, y, button, buttons, ...extra });
  }
  /** Moves the pointer onto a control (its hover state shows), then optionally waits. */
  async hover(name: string | RegExp, holdMs = 0, timeoutMs = 30_000) {
    const { x, y } = await this.find(name, timeoutMs);
    await this.mouse("mouseMoved", x, y);
    await sleep(holdMs);
    return { x, y };
  }
  /** A real left click on the control whose accessible name (aria-label, else text) matches. */
  async click(name: string | RegExp, timeoutMs = 30_000) {
    const { x, y } = await this.hover(name, 0, timeoutMs);
    await this.mouse("mousePressed", x, y, "left", { clickCount: 1 });
    await this.mouse("mouseReleased", x, y, "left", { clickCount: 1 });
  }
  /** A wheel turn at a point (no modifiers): zooms the 3D view. */
  async wheel(x: number, y: number, deltaY: number) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
  }
  /** Parks the pointer where it hovers nothing. */
  async park() {
    await this.mouse("mouseMoved", 1, 450);
  }
  async press(k: Key) {
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode };
    const modifiers = "modifiers" in k ? k.modifiers : 0;
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers, ...base });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers, ...base });
  }
  async type(text: string) {
    await this.send("Input.insertText", { text });
  }
  /** A right-button drag in `steps` moves over `ms`: how the 3D view orbits. */
  async rightDrag(from: [number, number], to: [number, number], steps: number, ms: number) {
    await this.mouse("mouseMoved", from[0], from[1]);
    await this.mouse("mousePressed", from[0], from[1], "right", { clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const ease = f * f * (3 - 2 * f);
      const x = from[0] + (to[0] - from[0]) * ease;
      const y = from[1] + (to[1] - from[1]) * ease;
      await this.mouse("mouseMoved", x, y, "right");
      await sleep(ms / steps);
    }
    await this.mouse("mouseReleased", to[0], to[1], "right", { clickCount: 1 });
  }
  async screenshot(file: string) {
    const { data } = (await this.send("Page.captureScreenshot", { format: "png" })) as {
      data: string;
    };
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  /**
   * Records the page in real time while `during` runs (at least `seconds`); returns an ffmpeg
   * concat list with each frame's duration.
   */
  async record(dir: string, seconds: number, during: () => Promise<void>): Promise<string> {
    const frames: { file: string; t: number }[] = [];
    const listener: Listener = (method, p) => {
      if (method !== "Page.screencastFrame") return;
      const file = join(dir, `${String(frames.length).padStart(4, "0")}.png`);
      writeFileSync(file, Buffer.from(p.data as string, "base64"));
      frames.push({ file, t: (p.metadata as { timestamp: number }).timestamp });
      void this.send("Page.screencastFrameAck", { sessionId: p.sessionId });
    };
    this.listeners.add(listener);
    await this.send("Page.startScreencast", { format: "png" });
    await Promise.all([sleep(seconds * 1000), during()]);
    await this.send("Page.stopScreencast");
    this.listeners.delete(listener);
    const first = frames[0];
    const last = frames.at(-1);
    if (first === undefined || last === undefined) throw new Error("The screencast sent no frames");
    const end = Math.max(first.t + seconds, last.t + 0.04);
    const list = join(dir, "list.txt");
    const lines = frames.map(
      (f, i) =>
        `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.t ?? end) - f.t).toFixed(4)}`,
    );
    writeFileSync(list, `${lines.join("\n")}\nfile '${frames.at(-1)?.file}'\n`);
    return list;
  }
}
