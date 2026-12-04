// A knip reporter for scripts/check-knip.ts: one JSON line with every issue as
// "type<TAB>file<TAB>symbol" and the configuration hints (stale or redundant knip.jsonc entries).
import type { Reporter } from "knip";

const reporter: Reporter = ({ issues, configurationHints }) => {
  const found: string[] = [];
  for (const [type, byFile] of Object.entries(issues)) {
    if (typeof byFile !== "object" || byFile === null) continue;
    for (const [file, symbols] of Object.entries(byFile as Record<string, object>)) {
      for (const symbol of Object.keys(symbols)) found.push(`${type}\t${file}\t${symbol}`);
    }
  }
  const hints = configurationHints.map(
    (h) => `${h.type}: ${String(h.identifier)}${h.workspaceName ? ` (${h.workspaceName})` : ""}`,
  );
  console.log(JSON.stringify({ issues: found, hints }));
};

export default reporter;
