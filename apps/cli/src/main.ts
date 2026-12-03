import { runCli } from "./cli.ts";

const code = await runCli(process.argv.slice(2), {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
});
// `mcp` and `serve` keep running until their transport closes.
if (!["mcp", "serve"].includes(process.argv[2] ?? "")) process.exit(code);
