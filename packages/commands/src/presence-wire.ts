import { z } from "zod";

/** Browser-safe presence types (the signing half lives in presence.ts). */

/** Commands that need a presence proof when the GUI calls them in a desktop session. */
export const PRESENCE_COMMANDS = [
  "approval.accept",
  "approval.reject",
  "agent.create_token",
  "permissions.set",
] as const;
export const PresenceCommand = z.enum(PRESENCE_COMMANDS);
export type PresenceCommand = z.infer<typeof PresenceCommand>;

/**
 * How presence was established. `verified`: the OS authenticated the user.
 * `unverified`: no OS mechanism existed and a native dialog was clicked, which
 * an accessibility client can also do. Recorded in the audit log.
 */
export const PresenceLevel = z.enum(["verified", "unverified"]);
export type PresenceLevel = z.infer<typeof PresenceLevel>;

export const PresenceMethod = z.enum(["touch_id", "windows_hello", "dialog"]);
export type PresenceMethod = z.infer<typeof PresenceMethod>;
