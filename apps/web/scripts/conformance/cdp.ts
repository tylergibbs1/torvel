/**
 * A minimal Chrome DevTools Protocol client: launches headless Chrome with a throwaway profile
 * and drives one page per scenario in its own browser context. No dependencies: Node's global
 * WebSocket and fetch.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function findChrome(): string {
  const hit = CHROME_PATHS.find((p): p is string => typeof p === "string" && existsSync(p));
  if (!hit) throw new Error("No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.");
  return hit;
}

type Json = Record<string, unknown>;

export class Connection {
  readonly #ws: WebSocket;
  #seq = 0;
  readonly #pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  readonly #listeners = new Set<(method: string, params: Json, sessionId?: string) => void>();

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(String(e.data)) as {
        id?: number;
        error?: unknown;
        result?: Json;
        method?: string;
        params?: Json;
        sessionId?: string;
      };
      if (m.id !== undefined) {
        const p = this.#pending.get(m.id);
        if (!p) return;
        this.#pending.delete(m.id);
        if (m.error) p.reject(new Error(JSON.stringify(m.error)));
        else p.resolve(m.result ?? {});
      } else if (m.method)
        for (const l of this.#listeners) l(m.method, m.params ?? {}, m.sessionId);
    });
  }

  static async open(url: string): Promise<Connection> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error(`CDP connect failed: ${url}`)), {
        once: true,
      });
    });
    return new Connection(ws);
  }

  /** Sends one command; rejects after `timeoutMs` so a wedged page cannot stall the scan. */
  send<T = Json>(
    method: string,
    params: Json = {},
    sessionId?: string,
    timeoutMs = 30_000,
  ): Promise<T> {
    const id = ++this.#seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${method} did not answer in ${timeoutMs / 1000} s`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(listener: (method: string, params: Json, sessionId?: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    this.#ws.close();
  }
}

export interface Browser {
  readonly cdp: Connection;
  close(): Promise<void>;
}

export async function launchChrome(): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "torvel-conformance-chrome-"));
  const child: ChildProcess = spawn(
    findChrome(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--font-render-hinting=none",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const wsUrl = await new Promise<string>((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(
      () => reject(new Error("Chrome did not print its DevTools URL in 15 s")),
      15_000,
    );
    child.stderr?.on("data", (d: Buffer) => {
      buf += d.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on("exit", (code) => reject(new Error(`Chrome exited early (${code})`)));
  });
  const cdp = await Connection.open(wsUrl);
  return {
    cdp,
    async close() {
      cdp.close();
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

const MODIFIER = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;
export type Modifier = keyof typeof MODIFIER;

/**
 * Keys the scenarios press, with the codes CDP needs to make them real keyboard events. A key
 * that moves the caret names its editing command too: Chrome on macOS takes caret moves from the
 * system's key bindings, which a synthetic event skips, so without it End would do nothing there.
 */
const KEYS: Record<
  string,
  { code: string; keyCode: number; text?: string; commands?: readonly string[] }
> = {
  End: { code: "End", keyCode: 35, commands: ["moveToEndOfLine"] },
  Home: { code: "Home", keyCode: 36, commands: ["moveToBeginningOfLine"] },
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  Tab: { code: "Tab", keyCode: 9 },
  Delete: { code: "Delete", keyCode: 46 },
  Backspace: { code: "Backspace", keyCode: 8 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  F5: { code: "F5", keyCode: 116 },
  Shift: { code: "ShiftLeft", keyCode: 16 },
  "?": { code: "Slash", keyCode: 191, text: "?" },
};

/** One page in its own browser context (fresh storage, cookies and cache). */
export class Page {
  readonly cdp: Connection;
  readonly session: string;
  readonly target: string;
  readonly context: string;
  #offDialogs: () => void = () => {};

  private constructor(cdp: Connection, session: string, target: string, context: string) {
    this.cdp = cdp;
    this.session = session;
    this.target = target;
    this.context = context;
  }

  /**
   * A browser context (own storage and cache). The runner gives each worker one, so pages in it
   * render one after another and share a warm HTTP cache.
   */
  static async context(cdp: Connection): Promise<string> {
    const { browserContextId } = await cdp.send<{ browserContextId: string }>(
      "Target.createBrowserContext",
    );
    return browserContextId;
  }

  static async disposeContext(cdp: Connection, browserContextId: string): Promise<void> {
    await cdp.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
  }

  static async create(
    cdp: Connection,
    browserContextId: string,
    width: number,
    height: number,
  ): Promise<Page> {
    const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
      browserContextId,
      newWindow: true,
      background: false,
    });
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = new Page(cdp, sessionId, targetId, browserContextId);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    // alert/confirm/beforeunload would block every later call: dismiss them.
    page.#offDialogs = cdp.on((method, _params, session) => {
      if (method === "Page.javascriptDialogOpening" && session === sessionId)
        void page.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
    });
    await page.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }

  send<T = Json>(method: string, params: Json = {}): Promise<T> {
    return this.cdp.send<T>(method, params, this.session);
  }

  /** Evaluates `expression` and returns its JSON value; page exceptions become errors. */
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{
      result?: { value?: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value as T;
  }

  async navigate(url: string): Promise<void> {
    const loaded = new Promise<void>((resolve) => {
      const off = this.cdp.on((method, _p, sessionId) => {
        if (sessionId === this.session && method === "Page.loadEventFired") {
          off();
          resolve();
        }
      });
    });
    await this.send("Page.navigate", { url });
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 15_000))]);
  }

  /** Polls until `predicate` (a JS expression) is truthy; throws after `timeoutMs`. */
  async waitFor(predicate: string, timeoutMs = 15_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (await this.eval<boolean>(`!!(${predicate})`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out waiting for ${predicate}`);
  }

  async center(selector: string): Promise<{ x: number; y: number }> {
    const c = await this.eval<{ x: number; y: number } | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    if (!c) throw new Error(`not found: ${selector}`);
    return c;
  }

  async mouse(
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    x: number,
    y: number,
    modifiers = 0,
  ) {
    await this.send("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: type === "mouseMoved" ? "none" : "left",
      clickCount: 1,
      modifiers,
    });
  }

  async click(selector: string, mods: readonly Modifier[] = []): Promise<void> {
    const { x, y } = await this.center(selector);
    const m = mods.reduce((n, k) => n | MODIFIER[k], 0);
    await this.mouse("mouseMoved", x, y, m);
    await this.mouse("mousePressed", x, y, m);
    await this.mouse("mouseReleased", x, y, m);
  }

  async hover(selector: string): Promise<void> {
    const { x, y } = await this.center(selector);
    await this.mouse("mouseMoved", x, y);
  }

  /** Presses and holds the mouse on `selector` (the pressed state); released by the next page. */
  async press(selector: string): Promise<void> {
    const { x, y } = await this.center(selector);
    await this.mouse("mouseMoved", x, y);
    await this.mouse("mousePressed", x, y);
  }

  async key(key: string, mods: readonly Modifier[] = []): Promise<void> {
    const modifiers = mods.reduce((n, k) => n | MODIFIER[k], 0);
    const known = KEYS[key];
    const letter = key.length === 1 ? key : null;
    const code = known?.code ?? (letter ? `Key${letter.toUpperCase()}` : key);
    const keyCode = known?.keyCode ?? (letter ? letter.toUpperCase().charCodeAt(0) : 0);
    const text = mods.some((m) => m !== "Shift") ? undefined : (known?.text ?? letter ?? undefined);
    await this.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
      ...(text ? { text, unmodifiedText: text } : {}),
      ...(known?.commands ? { commands: known.commands } : {}),
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
    });
  }

  async type(text: string): Promise<void> {
    await this.send("Input.insertText", { text });
  }

  /** Keyboard-modality focus, so :focus-visible matches as it would after Tab. */
  async focus(selector: string): Promise<void> {
    await this.key("Shift");
    const ok = await this.eval<boolean>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.focus({ focusVisible: true });
      return true;
    })()`);
    if (!ok) throw new Error(`not found: ${selector}`);
  }

  async screenshot(): Promise<Buffer> {
    // A tab that is not frontmost may never produce the frame a screenshot waits for.
    await this.send("Page.bringToFront");
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }

  async close(): Promise<void> {
    this.#offDialogs();
    await this.cdp.send("Target.closeTarget", { targetId: this.target }).catch(() => {});
  }
}
