import type { BlockLive } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useBlockLive } from "../../state/run-store.ts";
import type { Control } from "./controls.tsx";

/**
 * Values a run produces for one block. A live row's value is its block's id and it reads only
 * that block's live stats, so a model-wide figure cannot pass for the block's own.
 */
function LiveCount({ id, pick }: { id: string; pick: (b: BlockLive) => number }) {
  const n = useBlockLive(id, pick);
  return n === undefined ? (
    <span className="text-faint">{t("props.notRunYet")}</span>
  ) : (
    <span className="tnum">{n}</span>
  );
}

const liveCount = (pick: (b: BlockLive) => number): Control<string> => ({
  render: ({ value }) => <LiveCount id={value} pick={pick} />,
  display: (value) => <LiveCount id={value} pick={pick} />,
});

export const live = {
  exited: () => liveCount((b) => b.entered),
};
