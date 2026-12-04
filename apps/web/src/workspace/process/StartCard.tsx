import { Button, Shortcut } from "@torvel/ui";
import { ChevronLeft, FolderOpen, Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { sampleDocument } from "../../data/mock/sample-line.ts";
import { source } from "../../data/source.ts";
import { t } from "../../locales/t.ts";
import { useModel, useModelStore } from "../../state/model-store.ts";
import { panelCollapsed } from "../../state/panels.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { insertBlock } from "../insert.ts";
import { blockMemory, showsStartCard } from "./start-card.ts";

/** Remembers that this project has had a block, and whether it ever has (see start-card.ts). */
export function useHadBlocks(blockCount: number): boolean {
  const name = useModel((s) => s.project.name);
  const project = source.location() ?? name;
  const [had, setHad] = useState(() => blockMemory.hasHadBlocks(project));
  useEffect(() => {
    setHad(blockMemory.hasHadBlocks(project));
  }, [project]);
  useEffect(() => {
    if (blockCount === 0) return;
    blockMemory.markHadBlocks(project);
    setHad(true);
  }, [blockCount, project]);
  return had;
}

/**
 * What an empty flowchart shows. A model that has never had a block gets the start card: three
 * actions with their shortcuts on the dot grid, and one hairline pointing at the Palette. After
 * that, an emptied model gets the one-line hint instead, so the card never nags.
 */
export function EmptyFlowchart({ blockCount }: { blockCount: number }) {
  const had = useHadBlocks(blockCount);
  if (blockCount > 0) return null;
  return showsStartCard(blockCount, had) ? <StartCard /> : <EmptyHint />;
}

function StartCard() {
  const store = useModelStore();
  const commands = useCommands();
  const palette = findCommand(commands, "view.commandPalette");
  const paletteOpen = useUi(
    (s) => !panelCollapsed(s.panels, "projects") && !panelCollapsed(s.panels, "palette"),
  );
  return (
    <div
      className="pointer-events-none absolute inset-0 flex items-center"
      data-handle="canvas:start-card"
    >
      {/* The pointer: a hairline from the first action to the Palette on the left. */}
      <div className="flex min-w-0 flex-1 items-center self-center pr-4" aria-hidden>
        {paletteOpen && (
          <>
            <ChevronLeft className="-mr-1.5 size-3 shrink-0 text-faint" />
            <span className="h-px flex-1 bg-line-strong" />
          </>
        )}
      </div>
      <div className="flex w-72 shrink-0 flex-col gap-3">
        <div className="flex flex-col gap-1 px-2">
          <h2 className="text-15 font-medium text-foreground">{t("start.title")}</h2>
          <p className="text-12 text-muted-foreground">{t("start.body")}</p>
        </div>
        <ul className="pointer-events-auto flex flex-col">
          <StartRow
            icon={<BlockIcon kind="source" className="size-3.5" />}
            label={t("start.addSource")}
            handle="start:add-source"
            onClick={() => insertBlock(store, "source")}
          />
          <StartRow
            icon={<FolderOpen className="size-3.5" />}
            label={t("start.openSample")}
            handle="start:open-sample"
            onClick={() => {
              store.getState().replaceDocument(sampleDocument(), t("start.openSample"));
              useUi.getState().select([]);
            }}
          />
          <StartRow
            icon={<Search className="size-3.5" />}
            label={t("start.search")}
            handle="start:search"
            {...(palette.keys[0] ? { keys: palette.keys[0] } : {})}
            onClick={palette.run}
          />
        </ul>
      </div>
      <div className="flex-1" />
    </div>
  );
}

function StartRow({
  icon,
  label,
  keys,
  handle,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  keys?: string;
  handle: string;
  onClick: () => void;
}) {
  return (
    <li>
      <Button
        variant="ghost"
        className="h-8 w-full justify-start gap-2 px-2 text-13 text-foreground"
        data-handle={handle}
        onClick={onClick}
      >
        <span className="text-muted-foreground">{icon}</span>
        <span className="flex-1 text-left">{label}</span>
        {keys && <Shortcut keys={keys} />}
      </Button>
    </li>
  );
}

/** An emptied model: one quiet line, no actions. */
function EmptyHint() {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <p className="text-12 text-muted-foreground">{t("canvas.emptyBody")}</p>
    </div>
  );
}
