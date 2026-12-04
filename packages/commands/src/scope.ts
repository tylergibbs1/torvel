import { z } from "zod";

export const SCOPES = ["read", "write", "run", "export"] as const;
export const Scope = z.enum(SCOPES);
export type Scope = z.infer<typeof Scope>;

/**
 * What a caller may do. `granted` scopes run directly unless listed in
 * `requireApproval`, which parks the call until the GUI accepts or rejects it.
 */
export interface PermissionPolicy {
  readonly granted: ReadonlySet<Scope>;
  readonly requireApproval: ReadonlySet<Scope>;
}

export const PermissionPolicyWire = z
  .object({
    granted: z.array(Scope),
    requireApproval: z.array(Scope),
  })
  .strict();
export type PermissionPolicyWire = z.infer<typeof PermissionPolicyWire>;

export function policy(granted: Iterable<Scope>, requireApproval: Iterable<Scope> = []) {
  return {
    granted: new Set(["read", ...granted] as Scope[]),
    requireApproval: new Set(requireApproval),
  } satisfies PermissionPolicy;
}

export const FULL_ACCESS: PermissionPolicy = policy(SCOPES);
export const READ_ONLY: PermissionPolicy = policy([]);

export function policyToWire(p: PermissionPolicy): PermissionPolicyWire {
  const order = (s: ReadonlySet<Scope>) => SCOPES.filter((x) => s.has(x));
  return { granted: order(p.granted), requireApproval: order(p.requireApproval) };
}

/** Parses `write,run` style lists (CLI flags). */
export function parseScopeList(text: string): Scope[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .map((s) => Scope.parse(s));
}

/** Whether `next` grants a scope `current` does not, or drops an approval `current` requires. */
export function widens(current: PermissionPolicy, next: PermissionPolicy): boolean {
  return (
    [...next.granted].some((s) => !current.granted.has(s)) ||
    [...current.requireApproval].some((s) => next.granted.has(s) && !next.requireApproval.has(s))
  );
}
