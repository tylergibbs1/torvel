import { execFile } from "node:child_process";
import {
  type MintRequest,
  mintPresenceProof,
  type PresenceLevel,
  type PresenceMethod,
} from "@torvel/commands/presence";
import { z } from "zod";
import type { PresenceRequest, PresenceResult } from "./bridge.ts";

/** What the renderer may ask presence for; parsed at the IPC boundary. */
export const PresenceRequestArg = z.discriminatedUnion("action", [
  z
    .object({
      action: z.enum(["approval.accept", "approval.reject"]),
      ids: z.array(z.string().min(1).max(128)).min(1).max(100),
    })
    .strict(),
  z.object({ action: z.literal("agent.create_token") }).strict(),
  z.object({ action: z.literal("permissions.set") }).strict(),
  z.object({ action: z.literal("agent.copy_token") }).strict(),
]) satisfies z.ZodType<PresenceRequest>;

/** The sentence the OS prompt shows after "Torvel is trying to …" (macOS) or as its message. */
export function presenceReason(req: PresenceRequest): string {
  switch (req.action) {
    case "approval.accept":
      return req.ids.length === 1
        ? "approve a change an agent proposed"
        : `approve ${req.ids.length} changes agents proposed`;
    case "approval.reject":
      return req.ids.length === 1
        ? "reject a change an agent proposed"
        : `reject ${req.ids.length} changes agents proposed`;
    case "agent.create_token":
      return "create an agent access token";
    case "permissions.set":
      return "widen what agents may do";
    case "agent.copy_token":
      return "copy an agent access token";
  }
}

/** One proof per server call the request stands for; copying a token is local and needs none. */
export function mintRequests(
  req: PresenceRequest,
  method: PresenceMethod,
  presence: PresenceLevel,
): MintRequest[] {
  switch (req.action) {
    case "approval.accept":
    case "approval.reject":
      return req.ids.map((id) => ({ command: req.action, target: id, method, presence }));
    case "agent.create_token":
    case "permissions.set":
      return [{ command: req.action, target: null, method, presence }];
    case "agent.copy_token":
      return [];
  }
}

/** How this machine can confirm that a person is at the keyboard. */
export interface PresencePrompts {
  /** macOS: Touch ID, falling back to the account password (kSecAccessControlUserPresence). */
  readonly touchId: ((reason: string) => Promise<void>) | null;
  /** Windows: Windows Hello (face, fingerprint or PIN); resolves false when unavailable. */
  readonly windowsHello:
    | ((reason: string) => Promise<"verified" | "cancelled" | "unavailable">)
    | null;
  /** Last resort: a native confirm dialog. An accessibility client can click it too. */
  readonly dialog: (reason: string) => Promise<boolean>;
}

/** Runs the strongest prompt available and mints proofs on success. */
export async function requirePresence(
  key: Buffer,
  req: PresenceRequest,
  prompts: PresencePrompts,
): Promise<PresenceResult> {
  const reason = presenceReason(req);
  const done = (method: PresenceMethod, presence: PresenceLevel): PresenceResult => ({
    ok: true,
    presence,
    proofs: mintRequests(req, method, presence).map((r) => mintPresenceProof(key, r)),
  });
  if (prompts.touchId !== null) {
    try {
      await prompts.touchId(reason);
      return done("touch_id", "verified");
    } catch {
      return { ok: false, reason: "cancelled" };
    }
  }
  if (prompts.windowsHello !== null) {
    const outcome = await prompts.windowsHello(reason);
    if (outcome === "verified") return done("windows_hello", "verified");
    if (outcome === "cancelled") return { ok: false, reason: "cancelled" };
  }
  return (await prompts.dialog(reason))
    ? done("dialog", "unverified")
    : { ok: false, reason: "cancelled" };
}

const HELLO_SCRIPT = (reason: string) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$avail = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
if ($avail -ne 'Available') { 'unavailable'; exit }
$r = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync(${JSON.stringify(`Torvel wants to ${reason}.`).replaceAll("$", "`$")})) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
if ($r -eq 'Verified') { 'verified' } else { 'cancelled' }
`;

/** Windows Hello through the WinRT UserConsentVerifier, via PowerShell (no native module). */
export function windowsHelloPrompt(
  reason: string,
): Promise<"verified" | "cancelled" | "unavailable"> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", HELLO_SCRIPT(reason)],
      { timeout: 120_000, windowsHide: true },
      (error, stdout) => {
        const out = stdout.trim();
        if (out === "verified" || out === "cancelled") resolve(out);
        else resolve(error === null && out === "" ? "cancelled" : "unavailable");
      },
    );
  });
}
