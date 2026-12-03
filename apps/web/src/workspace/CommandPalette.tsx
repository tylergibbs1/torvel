import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Dialog,
  Shortcut,
} from "@unbuilt/ui";
import { type ReactNode, useMemo, useState } from "react";
import { BLOCK_LABEL, type BlockKind } from "../data/types.ts";
import { fuzzyScore } from "../lib/fuzzy.ts";
import { t } from "../locales/t.ts";
import { useDoc, useModelStore } from "../state/model-store.ts";
import { useUi } from "../state/ui-store.ts";
import { BlockIcon } from "./BlockIcon.tsx";
import type { CommandSpec } from "./commands.tsx";

type Group = "actions" | "objects" | "add";

interface Entry {
  id: string;
  group: Group;
  label: string;
  hint?: string;
  icon: ReactNode;
  shortcut?: string;
  disabledReason?: string;
  run: () => void;
}

const ADDABLE: readonly BlockKind[] = [
  "source",
  "sink",
  "queue",
  "delay",
  "processor",
  "resourcePool",
  "router",
  "batch",
  "split",
  "transportLink",
  "storage",
];
const GROUP_LABEL: Record<Group, () => string> = {
  actions: () => t("palette.groupActions"),
  objects: () => t("palette.groupObjects"),
  add: () => t("palette.groupAdd"),
};

export function CommandPalette({ commands }: { commands: readonly CommandSpec[] }) {
  const open = useUi((s) => s.commandOpen);
  const setOpen = useUi((s) => s.setCommandOpen);
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t("palette.title")}
      hideTitle
      placement="top"
      className="w-full max-w-150 overflow-hidden"
    >
      {open && <PaletteBody commands={commands} close={() => setOpen(false)} />}
    </Dialog>
  );
}

function PaletteBody({ commands, close }: { commands: readonly CommandSpec[]; close: () => void }) {
  const [query, setQuery] = useState("");
  const doc = useDoc();
  const store = useModelStore();

  const entries = useMemo((): Entry[] => {
    const ui = useUi.getState();
    const fromCommands: Entry[] = commands
      .filter((c) => c.id !== "view.commandPalette")
      .map((c) => {
        const Icon = c.icon;
        return {
          id: c.id,
          group: "actions",
          label: c.label,
          icon: <Icon />,
          ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
          ...(c.enabled.ok ? {} : { disabledReason: c.enabled.reason }),
          run: c.run,
        };
      });
    const objects: Entry[] = doc.order.flatMap((id) => {
      const b = doc.blocks[id];
      return b
        ? [
            {
              id: `obj:${id}`,
              group: "objects" as const,
              label: b.name,
              hint: `${BLOCK_LABEL[b.kind]} · ${id}`,
              icon: <BlockIcon kind={b.kind} />,
              run: () => ui.select([id]),
            },
          ]
        : [];
    });
    const add: Entry[] = ADDABLE.map((kind) => ({
      id: `add:${kind}`,
      group: "add",
      label: t("palette.add", { kind: BLOCK_LABEL[kind] }),
      icon: <BlockIcon kind={kind} />,
      run: () => {
        const xs = Object.values(store.getState().history.present.diagram).map((p) => p.x);
        ui.setTab("process");
        ui.select([
          store.getState().addBlock(kind, { x: (xs.length ? Math.max(...xs) : 0) + 224, y: 128 }),
        ]);
      },
    }));
    return [...fromCommands, ...objects, ...add];
  }, [commands, doc, store]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return entries.filter((e) => e.group !== "add");
    return entries
      .map((e) => ({ e, s: fuzzyScore(q, `${e.label} ${e.hint ?? ""}`) }))
      .filter((x): x is { e: Entry; s: number } => x.s !== null)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.e);
  }, [entries, query]);

  const exec = (e: Entry) => {
    if (e.disabledReason) return;
    close();
    e.run();
  };
  const groups = (["actions", "objects", "add"] as const)
    .map((g) => ({ g, items: results.filter((e) => e.group === g) }))
    .filter((x) => x.items.length > 0);

  return (
    <Command
      shouldFilter={false}
      loop
      className="rounded-none! bg-transparent p-0"
      label={t("palette.title")}
    >
      <CommandInput
        autoFocus
        aria-label={t("palette.searchLabel")}
        placeholder={t("palette.placeholder")}
        data-handle="palette:input"
        value={query}
        onValueChange={setQuery}
        className="text-15"
      />
      <CommandList className="max-h-[60vh] p-1.5">
        <CommandEmpty className="py-8 text-center text-13 text-muted-foreground">
          {t("palette.empty", { query })}
        </CommandEmpty>
        {groups.map(({ g, items }) => (
          <CommandGroup key={g} heading={GROUP_LABEL[g]()}>
            {items.map((e) => (
              <CommandItem
                key={e.id}
                value={e.id}
                disabled={Boolean(e.disabledReason)}
                onSelect={() => exec(e)}
                data-handle={`palette:item:${e.id}`}
                className="h-8 gap-2.5 text-13 [&_svg:not([class*='size-'])]:size-4 [&_svg]:text-faint data-[selected=true]:[&_svg]:text-primary"
              >
                {e.icon}
                <span className="truncate">{e.label}</span>
                {e.disabledReason ? (
                  <span className="truncate text-11 text-faint">{e.disabledReason}</span>
                ) : (
                  e.hint && <span className="truncate font-mono text-11 text-faint">{e.hint}</span>
                )}
                {e.shortcut && (
                  <CommandShortcut>
                    <Shortcut keys={e.shortcut} />
                  </CommandShortcut>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
