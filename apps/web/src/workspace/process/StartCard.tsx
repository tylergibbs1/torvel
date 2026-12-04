import { Button, Icon, Shortcut, Tooltip } from "@torvel/ui";
import { type ReactNode, useEffect, useState } from "react";
import { sampleDocument } from "../../data/mock/sample-line.ts";
import { source } from "../../data/source.ts";
import { t } from "../../locales/t.ts";
import { useModel, useModelStore } from "../../state/model-store.ts";
import { panelCollapsed } from "../../state/panels.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { type Enabled, findCommand, useCommands, useEditing } from "../commands.tsx";
import { insertBlock } from "../insert.ts";
import { newFromSample, openFolder, useRecentProjects } from "../project-actions.ts";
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
  const edits = useEditing();
  const palette = findCommand(commands, "view.commandPalette");
  const open = findCommand(commands, "project.open");
  const recent = useRecentProjects();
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
            <Icon name="chevron-left" size={12} className="-mr-1.5 shrink-0 text-faint" />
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
            icon={<BlockIcon kind="source" />}
            label={t("start.addSource")}
            handle="start:add-source"
            enabled={edits}
            onClick={() => insertBlock(store, "source")}
          />
          <StartRow
            icon={<Icon name="book" />}
            label={t("start.openSample")}
            handle="start:open-sample"
            enabled={source.projects !== null ? { ok: true } : edits}
            onClick={() => {
              // With a server the sample opens as its own unsaved copy, through the guard;
              // offline it fills this empty model in place (one undo step).
              if (source.projects !== null) {
                void newFromSample(store, "production-line");
                return;
              }
              store.getState().replaceDocument(sampleDocument(), t("start.openSample"));
              useUi.getState().select([]);
            }}
          />
          {source.projects !== null && (
            <StartRow
              icon={<Icon name="folder-open" />}
              label={open.label}
              handle="start:open-project"
              {...(open.keys[0] ? { keys: open.keys[0] } : {})}
              onClick={open.run}
            />
          )}
          <StartRow
            icon={<Icon name="search" />}
            label={t("start.search")}
            handle="start:search"
            {...(palette.keys[0] ? { keys: palette.keys[0] } : {})}
            onClick={palette.run}
          />
        </ul>
        {recent.length > 0 && (
          <div className="pointer-events-auto flex flex-col gap-1">
            <h3 className="px-2 text-12 text-muted-foreground">{t("projects.recent")}</h3>
            <ul className="flex flex-col" data-handle="start:recent">
              {recent.slice(0, 5).map((p) => (
                <li key={p.path}>
                  <Button
                    variant="ghost"
                    className="h-auto min-h-8 w-full flex-col items-start gap-0 px-2 py-1 text-13 text-foreground"
                    disabled={!p.exists}
                    title={p.path}
                    onClick={() => void openFolder(store, p.path)}
                  >
                    <span className="max-w-full truncate">{p.name}</span>
                    <span className="max-w-full truncate font-mono text-11 text-muted-foreground">
                      {p.exists ? p.path : `${t("projects.missing")}: ${p.path}`}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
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
  enabled = { ok: true },
  onClick,
}: {
  icon: ReactNode;
  label: string;
  keys?: string;
  handle: string;
  enabled?: Enabled;
  onClick: () => void;
}) {
  const button = (
    <Button
      variant="ghost"
      className="h-8 w-full justify-start gap-2 px-2 text-13 text-foreground aria-disabled:opacity-50"
      data-handle={handle}
      aria-disabled={!enabled.ok || undefined}
      onClick={() => {
        if (enabled.ok) onClick();
      }}
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {keys && <Shortcut keys={keys} />}
    </Button>
  );
  return (
    <li>
      {enabled.ok ? (
        button
      ) : (
        <Tooltip content={enabled.reason} side="right">
          {button}
        </Tooltip>
      )}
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
