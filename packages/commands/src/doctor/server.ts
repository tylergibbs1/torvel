import { connect, createServer } from "node:net";
import { z } from "zod";
import { VERSION } from "../build-info.ts";
import type { Target } from "./clients.ts";
import { combine, type Finding, fail, ok, warn } from "./report.ts";

const TIMEOUT_MS = 2000;
const Health = z.object({ ok: z.literal(true), version: z.string() });
const WhoAmI = z.object({
  ok: z.literal(true),
  output: z.object({ actor: z.string(), granted: z.array(z.string()) }),
});

type Reach =
  | { readonly kind: "torvel"; readonly version: string }
  | { readonly kind: "other" }
  | { readonly kind: "nothing" };

/** Who answers at `url`: a Torvel server (and its version), some other program, or nobody. */
export async function reach(url: string): Promise<Reach> {
  try {
    const res = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const health = Health.safeParse(await res.json().catch(() => null));
    return health.success ? { kind: "torvel", version: health.data.version } : { kind: "other" };
  } catch {
    return (await portAnswers(url)) ? { kind: "other" } : { kind: "nothing" };
  }
}

function portAnswers(url: string): Promise<boolean> {
  const u = new URL(url);
  return new Promise((resolve) => {
    const socket = connect({ host: u.hostname, port: Number(u.port || 80) });
    const done = (answered: boolean) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(TIMEOUT_MS, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

const relaunch = (t: Target) =>
  `Open the Torvel app (it picks a new port each launch), create an agent token in Agent activity, then run torvel mcp setup ${t.by === "TORVEL_URL" ? "<client>" : t.by} --connect <its url> --token <token>.`;

export function serverFinding(
  targets: readonly Target[],
  reached: ReadonlyMap<string, Reach>,
): Finding {
  if (targets.length === 0) return ok("Not used: every configured agent runs a session of its own");
  const findings = targets.map((t): Finding => {
    const r = reached.get(t.url);
    if (r?.kind === "torvel") {
      return r.version === VERSION
        ? ok(`Torvel ${r.version} answers at ${t.url} (used by ${t.by})`)
        : warn(
            `${t.url} runs Torvel ${r.version}, this CLI is ${VERSION}`,
            "Update the app and the CLI to the same release.",
          );
    }
    if (r?.kind === "other") {
      return fail(`Something other than Torvel answers at ${t.url} (used by ${t.by})`, relaunch(t));
    }
    return fail(`Nothing answers at ${t.url} (used by ${t.by})`, relaunch(t));
  });
  return combine(findings, `Torvel ${VERSION} answers at ${targets.map((t) => t.url).join(", ")}`);
}

/** Asks the server whose token it is; reports the agent and its scopes, never the token. */
async function tokenFinding(t: Target, r: Reach | undefined): Promise<Finding> {
  if (t.token === null) {
    return fail(
      `${t.by} connects to ${t.url} without a token`,
      `Create an agent token in Agent activity, then rerun torvel mcp setup with --token.`,
    );
  }
  if (r?.kind !== "torvel")
    return warn(
      `Cannot check ${t.by}'s token: ${t.url} does not answer`,
      "Fix the server check first.",
    );
  const res = await fetch(new URL("/rpc", t.url), {
    method: "POST",
    headers: { authorization: `Bearer ${t.token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: "doctor", command: "session.whoami", input: {} }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  const who = WhoAmI.safeParse(await res?.json().catch(() => null));
  if (!who.success) {
    return fail(
      `${t.url} rejects ${t.by}'s token (revoked, or issued by an earlier run of the app)`,
      `Create a new agent token in Agent activity, then run torvel mcp setup ${t.by === "TORVEL_URL" ? "<client>" : t.by} --connect ${t.url} --token <token>.`,
    );
  }
  const { actor, granted } = who.data.output;
  if (!actor.startsWith("mcp:")) {
    return fail(
      `${t.by}'s token is the app's own, not an agent's`,
      "Create an agent token in Agent activity and use that instead.",
    );
  }
  return ok(`${t.by}'s token is valid for ${actor} (${granted.join(", ")})`);
}

export async function checkTokens(
  targets: readonly Target[],
  reached: ReadonlyMap<string, Reach>,
): Promise<Finding> {
  if (targets.length === 0) return ok("Not used: no agent connects to a server");
  const findings = await Promise.all(targets.map((t) => tokenFinding(t, reached.get(t.url))));
  return combine(findings, "Every agent token is valid");
}

function canListen(): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(0, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

export async function checkPorts(
  targets: readonly Target[],
  reached: ReadonlyMap<string, Reach>,
): Promise<Finding> {
  if (!(await canListen())) {
    return fail(
      "Cannot listen on 127.0.0.1",
      "Allow local connections for node in your firewall or security software.",
    );
  }
  const held = targets.filter((t) => reached.get(t.url)?.kind === "other");
  if (held.length > 0) {
    const ports = held.map((t) => new URL(t.url).port || "80").join(", ");
    return fail(
      `Port ${ports} is held by another program, not Torvel`,
      held[0] ? relaunch(held[0]) : "Reconnect your agent to the app's current URL.",
    );
  }
  return ok("127.0.0.1 accepts local servers, and no configured port is held by another program");
}
