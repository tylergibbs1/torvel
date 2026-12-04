import { SessionEvent } from "@torvel/commands/wire";
import {
  type ErrorCode,
  type ErrorInfo,
  ServerFrame,
  type ValidationIssue,
  WS_BEARER_PREFIX,
  WS_PROTOCOL,
} from "@torvel/contracts";
import { type CommandInputs, type CommandName, type CommandOutput, OUTPUTS } from "./protocol.ts";

/** Where the local server listens (`http://127.0.0.1:<port>`) and the GUI session token. */
export interface ServerEndpoint {
  readonly url: string;
  readonly token: string;
}

export type ConnectionState = "connecting" | "open" | "reconnecting" | "closed";

/** Client-side failures that never reached a server answer. */
export type TransportCode = "disconnected" | "timeout" | "bad_response" | "closed";

/** A command that failed: the server's error, or a transport failure. */
export class ServerError extends Error {
  readonly code: ErrorCode | TransportCode;
  readonly issues: readonly ValidationIssue[];
  constructor(
    code: ErrorCode | TransportCode,
    message: string,
    issues: readonly ValidationIssue[] = [],
  ) {
    super(message);
    this.name = "ServerError";
    this.code = code;
    this.issues = issues;
  }
  static from(info: ErrorInfo): ServerError {
    return new ServerError(info.code, info.message, info.issues ?? []);
  }
}

export type EventOfType<T extends SessionEvent["type"]> = Extract<SessionEvent, { type: T }>;
export type Unsubscribe = () => void;

export interface ClientOptions {
  /** WebSocket constructor; defaults to the global one (browsers, Electron, Node 22+). */
  readonly webSocket?: typeof WebSocket;
  /** First reconnect delay; doubles up to `maxBackoffMs`, with ±20% jitter. */
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
  /** A call with no answer after this long fails with `timeout`. */
  readonly requestTimeoutMs?: number;
  /** Called with frames that do not parse; they are otherwise dropped. */
  readonly onProtocolError?: (message: string) => void;
}

interface Pending {
  readonly command: CommandName;
  readonly resolve: (output: unknown) => void;
  readonly reject: (error: ServerError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function webSocketUrl(httpUrl: string): string {
  const u = new URL("/ws", httpUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.toString();
}

/**
 * WebSocket client for the local server: correlates command calls with their
 * responses, parses every frame with zod, reconnects with backoff, and fans
 * pushed session events out to typed listeners.
 */
export class ServerClient {
  private readonly endpoint: ServerEndpoint;

  /** The server's loopback URL, as agents connect to it. */
  get url(): string {
    return this.endpoint.url;
  }
  private readonly WS: typeof WebSocket;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly requestTimeoutMs: number;
  private readonly onProtocolError: (message: string) => void;

  private socket: WebSocket | null = null;
  private stateValue: ConnectionState = "connecting";
  private backoffMs: number;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private everOpened = false;
  private readonly pending = new Map<number, Pending>();
  private readonly eventListeners = new Set<(event: SessionEvent) => void>();
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly openWaiters = new Set<{
    resolve: () => void;
    reject: (e: ServerError) => void;
  }>();

  constructor(endpoint: ServerEndpoint, options: ClientOptions = {}) {
    this.endpoint = endpoint;
    this.WS = options.webSocket ?? globalThis.WebSocket;
    this.initialBackoffMs = options.initialBackoffMs ?? 250;
    this.maxBackoffMs = options.maxBackoffMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 120_000;
    this.onProtocolError = options.onProtocolError ?? (() => {});
    this.backoffMs = this.initialBackoffMs;
    this.open();
  }

  get state(): ConnectionState {
    return this.stateValue;
  }

  /** Resolves once the socket is open (at once if it already is). */
  ready(timeoutMs = this.requestTimeoutMs): Promise<void> {
    if (this.stateValue === "open") return Promise.resolve();
    if (this.stateValue === "closed")
      return Promise.reject(new ServerError("closed", "Client closed"));
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (e: ServerError) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      const timer = setTimeout(() => {
        this.openWaiters.delete(waiter);
        reject(new ServerError("timeout", `No connection to ${this.endpoint.url}`));
      }, timeoutMs);
      this.openWaiters.add(waiter);
    });
  }

  /** Runs one command. Waits for the connection; fails if it drops before the answer. */
  async call<C extends CommandName>(
    command: C,
    input: CommandInputs[C],
    options: { readonly presence?: string } = {},
  ): Promise<CommandOutput<C>> {
    await this.ready();
    const socket = this.socket;
    if (socket === null) throw new ServerError("disconnected", "Not connected");
    const id = this.nextId++;
    return new Promise<CommandOutput<C>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ServerError("timeout", `${command} got no answer`));
      }, this.requestTimeoutMs);
      this.pending.set(id, {
        command,
        resolve: (output) => resolve(output as CommandOutput<C>),
        reject,
        timer,
      });
      socket.send(JSON.stringify({ id, command, input, ...options }));
    });
  }

  /** Every pushed event, parsed. */
  onEvent(listener: (event: SessionEvent) => void): Unsubscribe {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  on<T extends SessionEvent["type"]>(
    type: T,
    listener: (event: EventOfType<T>) => void,
  ): Unsubscribe {
    return this.onEvent((e) => {
      if (e.type === type) listener(e as EventOfType<T>);
    });
  }

  onState(listener: (state: ConnectionState) => void): Unsubscribe {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /**
   * Tries again now instead of at the next backoff step, with the backoff reset: the user asked.
   * Nothing to do while the socket is open, already opening, or closed for good.
   */
  reconnect(): void {
    if (this.stateValue === "open" || this.stateValue === "closed" || this.socket !== null) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.backoffMs = this.initialBackoffMs;
    this.open();
  }

  close(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.setState("closed");
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.failPending(new ServerError("closed", "Client closed"));
    for (const w of this.openWaiters) w.reject(new ServerError("closed", "Client closed"));
    this.openWaiters.clear();
  }

  private open(): void {
    const socket = new this.WS(webSocketUrl(this.endpoint.url), [
      WS_PROTOCOL,
      `${WS_BEARER_PREFIX}${this.endpoint.token}`,
    ]);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.backoffMs = this.initialBackoffMs;
      this.everOpened = true;
      this.setState("open");
      for (const w of this.openWaiters) w.resolve();
      this.openWaiters.clear();
    };
    socket.onmessage = (msg: MessageEvent) => {
      if (this.socket === socket) this.receive(msg.data);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.failPending(new ServerError("disconnected", "Connection to the server was lost"));
      if (this.stateValue === "closed") return;
      this.setState(this.everOpened ? "reconnecting" : "connecting");
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    const jitter = 0.8 + Math.random() * 0.4;
    const delay = Math.round(this.backoffMs * jitter);
    this.backoffMs = Math.min(this.maxBackoffMs, this.backoffMs * 2);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.stateValue !== "closed") this.open();
    }, delay);
  }

  private receive(data: unknown): void {
    if (typeof data !== "string") {
      this.onProtocolError("Binary frame ignored");
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      this.onProtocolError("Frame is not JSON");
      return;
    }
    const frame = ServerFrame.safeParse(raw);
    if (!frame.success) {
      this.onProtocolError(`Bad frame: ${frame.error.issues[0]?.message ?? ""}`);
      return;
    }
    if (frame.data.type === "event") {
      const event = SessionEvent.safeParse(frame.data.event);
      if (!event.success) {
        this.onProtocolError(`Unknown or malformed event ${frame.data.event.type}`);
        return;
      }
      for (const l of this.eventListeners) l(event.data);
      return;
    }
    const response = frame.data.response;
    if (typeof response.id !== "number") {
      this.onProtocolError(
        response.ok ? "Response without id" : `Server error: ${response.error.message}`,
      );
      return;
    }
    const waiting = this.pending.get(response.id);
    if (!waiting) return;
    this.pending.delete(response.id);
    clearTimeout(waiting.timer);
    if (!response.ok) {
      waiting.reject(ServerError.from(response.error));
      return;
    }
    const output = OUTPUTS[waiting.command].safeParse(response.output);
    if (!output.success) {
      const issue = output.error.issues[0];
      waiting.reject(
        new ServerError(
          "bad_response",
          `${waiting.command} answered in an unexpected shape at ${issue?.path.join(".")}: ${issue?.message}`,
        ),
      );
      return;
    }
    waiting.resolve(output.data);
  }

  private failPending(error: ServerError): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }

  private setState(state: ConnectionState): void {
    if (this.stateValue === state) return;
    this.stateValue = state;
    for (const l of this.stateListeners) l(state);
  }
}
