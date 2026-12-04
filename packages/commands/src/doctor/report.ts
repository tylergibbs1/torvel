import { z } from "zod";
import { MCP_CLIENTS } from "../mcp-clients.ts";

/** Every check `torvel doctor` runs, in the order it reports them. */
const CHECK_IDS = [
  "node",
  "cli",
  "server",
  "token",
  ...MCP_CLIENTS.map((c) => `client.${c}` as const),
  "project",
  "mesh-pack",
  "ports",
] as const;
export const CheckId = z.enum(CHECK_IDS);
export type CheckId = z.infer<typeof CheckId>;

const Line = z
  .string()
  .min(1)
  .max(400)
  .regex(/^[^\n]*$/, "one line");

/** One finding: ok needs no fix; warn and fail always say what to do. */
export const DoctorCheck = z.discriminatedUnion("status", [
  z.object({ id: CheckId, status: z.literal("ok"), summary: Line, fix: z.null() }).strict(),
  z.object({ id: CheckId, status: z.enum(["warn", "fail"]), summary: Line, fix: Line }).strict(),
]);
export type DoctorCheck = z.infer<typeof DoctorCheck>;

export const DoctorReport = z
  .object({
    ok: z.boolean().describe("No check failed (warnings allowed)."),
    checks: z.array(DoctorCheck),
  })
  .strict();
export type DoctorReport = z.infer<typeof DoctorReport>;

/** A check's finding before it is given its id. */
export type Finding =
  | { readonly status: "ok"; readonly summary: string }
  | { readonly status: "warn" | "fail"; readonly summary: string; readonly fix: string };

export const ok = (summary: string): Finding => ({ status: "ok", summary });
export const warn = (summary: string, fix: string): Finding => ({ status: "warn", summary, fix });
export const fail = (summary: string, fix: string): Finding => ({ status: "fail", summary, fix });

const RANK = { ok: 0, warn: 1, fail: 2 } as const;

/** Several findings as one: the worst status, every non-ok summary, the first fix. */
export function combine(findings: readonly Finding[], allOk: string): Finding {
  const bad = findings.filter((f): f is Exclude<Finding, { status: "ok" }> => f.status !== "ok");
  if (bad.length === 0) return findings.length === 1 && findings[0] ? findings[0] : ok(allOk);
  const worst = bad.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a));
  const summary = bad.map((f) => f.summary).join("; ");
  return { status: worst.status, summary, fix: worst.fix };
}

export function toCheck(id: CheckId, f: Finding): DoctorCheck {
  return f.status === "ok"
    ? { id, status: "ok", summary: f.summary, fix: null }
    : { id, status: f.status, summary: f.summary, fix: f.fix };
}
