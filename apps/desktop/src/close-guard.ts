import type { CloseActionRequest } from "./bridge.ts";

/**
 * Whether the window may close. `asking` covers the prompt and the save it may start; ⌘Q while
 * it shows asks nothing twice. `allowed` is final once the user answered (closing the last
 * window quits), and `quitting` lets every close through.
 */
export type CloseGuard =
  | { readonly kind: "open" }
  | { readonly kind: "asking" }
  | { readonly kind: "allowed" }
  | { readonly kind: "quitting" };

export type CloseEvent =
  | { readonly type: "ask" }
  | { readonly type: "answered"; readonly ok: boolean }
  | { readonly type: "quit" };

const OPEN: CloseGuard = { kind: "open" };

/** The single transition function of the close guard; events that change nothing return `state`. */
export function nextCloseGuard(state: CloseGuard, event: CloseEvent): CloseGuard {
  switch (event.type) {
    case "ask":
      return state.kind === "open" ? { kind: "asking" } : state;
    case "answered":
      if (state.kind !== "asking") return state;
      return event.ok ? { kind: "allowed" } : OPEN;
    case "quit":
      return state.kind === "quitting" ? state : { kind: "quitting" };
  }
}

/**
 * Save or discard requests sent to the window, each answered once. A window that reloads or
 * crashes cannot answer, so `abandon` fails every open request instead of leaving close waiting.
 */
export class CloseActions {
  private readonly open = new Map<number, (ok: boolean) => void>();
  private next = 0;

  request(
    action: CloseActionRequest["action"],
    send: (request: CloseActionRequest) => void,
  ): Promise<boolean> {
    const id = ++this.next;
    return new Promise((resolve) => {
      this.open.set(id, resolve);
      send({ id, action });
    });
  }

  done(id: number, ok: boolean): void {
    this.open.get(id)?.(ok);
    this.open.delete(id);
  }

  abandon(): void {
    for (const resolve of this.open.values()) resolve(false);
    this.open.clear();
  }
}
