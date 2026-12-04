/**
 * Human presence for privileged agent actions (approvals, agent tokens). In
 * the desktop app the main process asks the OS (Touch ID or password, Windows
 * Hello) and returns single-use proofs the server checks; renderer code cannot
 * make them. In a plain browser nothing can prove a person clicked, so the
 * server does not ask and Agent access says so.
 */

/** What the user confirms. Approvals name every id one prompt covers ("Accept all"). */
export type PresenceRequest =
  | { readonly action: "approval.accept" | "approval.reject"; readonly ids: readonly string[] }
  | { readonly action: "agent.create_token" }
  | { readonly action: "permissions.set" }
  | { readonly action: "agent.copy_token" };

/** `proofs`: one per server call, in the order of `ids`. */
export type PresenceResult =
  | {
      readonly ok: true;
      readonly presence: "verified" | "unverified";
      readonly proofs: readonly string[];
    }
  | { readonly ok: false; readonly reason: "cancelled" };

export interface Presence {
  /** `desktop`: OS-confirmed. `browser`: approvals are not presence-protected. */
  readonly kind: "desktop" | "browser";
  require(request: PresenceRequest): Promise<PresenceResult>;
}

/** No OS prompt exists; calls go through without proofs (the server only asks desktop sessions). */
export const BROWSER_PRESENCE: Presence = {
  kind: "browser",
  require: async () => ({ ok: true, presence: "unverified", proofs: [] }),
};

type Host = { readonly torvel?: unknown };

/** `window.torvel.requirePresence`, checked at the boundary; the browser stand-in otherwise. */
export function hostPresence(host: Host = globalThis as Host): Presence {
  const b = host.torvel;
  if (typeof b !== "object" || b === null) return BROWSER_PRESENCE;
  const fn = (b as { requirePresence?: unknown }).requirePresence;
  if (typeof fn !== "function") return BROWSER_PRESENCE;
  const call = fn as (request: PresenceRequest) => Promise<PresenceResult>;
  return { kind: "desktop", require: (request) => call(request) };
}
