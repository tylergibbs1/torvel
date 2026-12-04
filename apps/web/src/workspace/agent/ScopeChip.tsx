import { Badge, Tooltip } from "@torvel/ui";
import type { McpScope } from "../../data/types.ts";
import { t } from "../../locales/t.ts";

/** Each scope's own token tint (DESIGN.md §10.2); the chip always spells the scope too. */
const SCOPE_CLASS: Record<McpScope, string> = {
  read: "bg-scope-read/14 text-scope-read",
  write: "bg-scope-write/14 text-scope-write",
  run: "bg-scope-run/14 text-scope-run",
  export: "bg-scope-export/14 text-scope-export",
};

/** An agent scope (read, write, run, export) as a colour-coded chip; the tooltip says what it allows. */
export function ScopeChip({ scope }: { scope: McpScope }) {
  const name = t(`agent.scopeName.${scope}`);
  return (
    <Tooltip content={t(`agent.scope.${scope}`)}>
      <span className="inline-flex" data-scope={scope}>
        <Badge className={SCOPE_CLASS[scope]}>{name}</Badge>
      </span>
    </Tooltip>
  );
}
