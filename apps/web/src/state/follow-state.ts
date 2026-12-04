import type { RemoteChange } from "../data/source.ts";

/**
 * Following the shared model while others edit it.
 *
 * - inStep: the editor shows the server's model plus only its own edits.
 * - following: another actor's change is being fetched to show at once.
 * - conflicted: others changed the model while the editor has edits; the user picks.
 * - resolving: the user's pick (keep mine / take theirs) is on the wire.
 */
export type Follow =
  | { readonly kind: "inStep" }
  | { readonly kind: "following" }
  | { readonly kind: "conflicted"; readonly changes: readonly RemoteChange[] }
  | { readonly kind: "resolving"; readonly changes: readonly RemoteChange[] };

export type FollowEvent =
  /** Another actor changed the model. */
  | { readonly type: "follow" }
  /** The editor adopted the server's model (and its base moved with it, in the same tick). */
  | { readonly type: "adopted" }
  /** The editor kept its edits: these changes by others wait for the user. */
  | { readonly type: "diverged"; readonly changes: readonly RemoteChange[] }
  | { readonly type: "resolve" }
  | { readonly type: "resolved" }
  | { readonly type: "resolveFailed" };

export const IN_STEP: Follow = { kind: "inStep" };

export function nextFollow(state: Follow, event: FollowEvent): Follow {
  // While the user's pick is on the wire it decides what the editor shows; follows wait.
  if (state.kind === "resolving") {
    if (event.type === "resolved") return IN_STEP;
    if (event.type === "resolveFailed") return { kind: "conflicted", changes: state.changes };
    return state;
  }
  switch (event.type) {
    case "follow":
      return state.kind === "inStep" ? { kind: "following" } : state;
    case "adopted":
      return state.kind === "inStep" ? state : IN_STEP;
    case "diverged":
      return event.changes.length > 0 ? { kind: "conflicted", changes: event.changes } : IN_STEP;
    case "resolve":
      return state.kind === "conflicted" ? { kind: "resolving", changes: state.changes } : state;
    case "resolved":
    case "resolveFailed":
      return state;
  }
}

/** The changes waiting for the user, while a conflict is shown (or being resolved). */
export function waitingChanges(state: Follow): readonly RemoteChange[] | null {
  return state.kind === "conflicted" || state.kind === "resolving" ? state.changes : null;
}
