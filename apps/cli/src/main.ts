import { createInterface } from "node:readline";
import { endProcess } from "@torvel/commands";
import { runCli } from "./cli.ts";

// No top-level await: the single-file binary bundles this entry as CommonJS.
void runCli(process.argv.slice(2), {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
  terminal: process.stdout.isTTY === true,
  lines: () => createInterface({ input: process.stdin, terminal: false }),
}).then((code) => {
  // `mcp` and `serve` keep running until their transport closes.
  if (!["mcp", "serve"].includes(process.argv[2] ?? "")) endProcess(code);
});
