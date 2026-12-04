import { readFile } from "node:fs/promises";
import {
  type ClientEnv,
  configPath,
  configuredEntry,
  type McpClient,
  type ServerEntry,
} from "../mcp-clients.ts";
import { installFile, resolveProgram, runsThisInstall } from "./install.ts";
import { type Finding, fail, ok, warn } from "./report.ts";

/** A server a client (or TORVEL_URL) drives with --connect, and the token it presents. */
export interface Target {
  readonly url: string;
  /** Never printed: only sent to `url` to ask who it belongs to. */
  readonly token: string | null;
  /** Who uses it, for messages: a client name or TORVEL_URL. */
  readonly by: string;
}

export interface ClientFinding {
  readonly client: McpClient;
  readonly finding: Finding;
  readonly target: Target | null;
}

const setup = (client: McpClient, target: Target | null) =>
  target === null
    ? `torvel mcp setup ${client}`
    : `torvel mcp setup ${client} --connect ${target.url} --token <agent token>`;

function targetOf(client: McpClient, entry: ServerEntry): Target | null {
  const i = entry.args.indexOf("--connect");
  const url = i >= 0 ? entry.args[i + 1] : undefined;
  if (url === undefined) return null;
  return { url, token: entry.env.TORVEL_TOKEN ?? null, by: client };
}

/** Whether the entry starts this install: its program, or the script it hands to node. */
async function startsThisInstall(entry: ServerEntry, env: ClientEnv["env"]): Promise<boolean> {
  for (const program of [entry.command, entry.args[0]]) {
    if (program === undefined) continue;
    const path = await resolveProgram(program, env);
    if (path !== null && (await runsThisInstall(path))) return true;
  }
  return false;
}

export async function checkClient(client: McpClient, e: ClientEnv): Promise<ClientFinding> {
  const file = configPath(client, e);
  const text = await readFile(file, "utf8").catch(() => null);
  const configured = configuredEntry(client, text);
  if (configured.kind === "absent") {
    return {
      client,
      target: null,
      finding: warn(
        `Not set up (${text === null ? "no" : "no torvel entry in"} ${file})`,
        setup(client, null),
      ),
    };
  }
  if (configured.kind === "malformed") {
    return {
      client,
      target: null,
      finding: fail(
        `${file}: ${configured.reason}`,
        `Fix or move ${file}, then: ${setup(client, null)}`,
      ),
    };
  }
  const { entry } = configured;
  const target = targetOf(client, entry);
  if (!(await startsThisInstall(entry, e.env))) {
    const starts = [entry.command, ...entry.args.slice(0, 1)].join(" ");
    return {
      client,
      target,
      finding: fail(
        `${file} starts ${starts}, not this install (${installFile()})`,
        setup(client, target),
      ),
    };
  }
  if (!entry.args.includes("mcp")) {
    return {
      client,
      target,
      finding: fail(`${file} starts torvel without mcp`, setup(client, target)),
    };
  }
  const how = target === null ? "a session of its own" : `the app's server at ${target.url}`;
  return { client, target, finding: ok(`${file} runs this install with ${how}`) };
}
