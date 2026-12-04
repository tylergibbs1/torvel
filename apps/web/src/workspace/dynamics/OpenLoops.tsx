import type { OpenLoopWarning } from "@torvel/contracts";
import { Alert, AlertDescription, AlertTitle } from "@torvel/ui";
import { formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";

/**
 * Loops the run ended blocked in, left running only because the dynamics could resize part of
 * them: without this a run that finished nothing would end in silence.
 */
export function OpenLoops({ warnings }: { warnings: readonly OpenLoopWarning[] }) {
  const doc = useDoc();
  const name = (id: string) => doc.blocks[id]?.name ?? id;
  return warnings.map((w) => (
    <Alert key={w.loop.join(" ")} data-handle="dynamics:open-loop">
      <AlertTitle>{t("openLoop.title")}</AlertTitle>
      <AlertDescription>
        {t("openLoop.body", {
          loop: [...w.loop, ...w.loop.slice(0, 1)].map(name).join(" → "),
          from: formatDuration(w.blockedFromSeconds),
          objects: w.resizable.map(name).join(", "),
        })}
      </AlertDescription>
    </Alert>
  ));
}
