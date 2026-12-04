import { homedir } from "node:os";
import { type ClientEnv, MCP_CLIENTS } from "../mcp-clients.ts";
import { checkClient, type Target } from "./clients.ts";
import { checkCli, checkMeshPack, checkNode, checkProjectDir } from "./install.ts";
import { type DoctorReport, toCheck } from "./report.ts";
import { checkPorts, checkTokens, reach, serverFinding } from "./server.ts";

export { DoctorReport } from "./report.ts";

/**
 * Checks the install the way a person setting up an agent would: Node, the CLI, each agent
 * client's config, the app's server and token they point at, the project folder, the optional
 * mesh pack and local ports. Tokens are sent only to the server they belong to, never reported.
 */
export async function runDoctor(projectDir: string | null): Promise<DoctorReport> {
  const env: ClientEnv = { home: homedir(), platform: process.platform, env: process.env };
  const clients = await Promise.all(MCP_CLIENTS.map((c) => checkClient(c, env)));
  const targets: Target[] = clients.flatMap((c) => (c.target === null ? [] : [c.target]));
  if (env.env.TORVEL_URL) {
    targets.unshift({
      url: env.env.TORVEL_URL,
      token: env.env.TORVEL_TOKEN ?? null,
      by: "TORVEL_URL",
    });
  }
  const urls = [...new Set(targets.map((t) => t.url))];
  const reached = new Map(await Promise.all(urls.map(async (u) => [u, await reach(u)] as const)));
  const [node, cli, token, project, meshPack, ports] = await Promise.all([
    checkNode(process.versions.node),
    checkCli(env.env),
    checkTokens(targets, reached),
    checkProjectDir(projectDir ?? process.cwd(), projectDir !== null),
    checkMeshPack(),
    checkPorts(targets, reached),
  ]);
  const checks = [
    toCheck("node", node),
    toCheck("cli", cli),
    toCheck("server", serverFinding(targets, reached)),
    toCheck("token", token),
    ...clients.map((c) => toCheck(`client.${c.client}`, c.finding)),
    toCheck("project", project),
    toCheck("mesh-pack", meshPack),
    toCheck("ports", ports),
  ];
  return { ok: checks.every((c) => c.status !== "fail"), checks };
}
