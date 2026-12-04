import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Dialog,
  Icon,
  Shortcut,
} from "@torvel/ui";
import { type ReactNode, useMemo, useState } from "react";
import { BLOCK_LABEL } from "../data/types.ts";
import { t } from "../locales/t.ts";
import { useDoc, useModelStore } from "../state/model-store.ts";
import { type CommandMode, useUi } from "../state/ui-store.ts";
import { BlockIcon } from "./BlockIcon.tsx";
import { PALETTE_KINDS } from "./block-palette.ts";
import type { CommandSpec } from "./commands.tsx";
import { insertBlock } from "./insert.ts";
import { type PaletteGroup, preselect, type RankedEntry, rankEntries } from "./palette-rank.ts";

interface Entry extends RankedEntry {
  icon: ReactNode;
  shortcut?: string;
  disabledReason?: string;
  run: () => void;
}

const GROUP_LABEL: Record<PaletteGroup, () => string> = {
  actions: () => t("palette.groupActions"),
  objects: () => t("palette.groupObjects"),
  add: () => t("palette.groupAdd"),
};

export function CommandPalette({ commands }: { commands: readonly CommandSpec[] }) {
  const open = useUi((s) => s.modal.kind === "command");
  const mode = useUi((s) => s.commandMode);
  const setOpen = useUi((s) => s.setCommandOpen);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => setOpen(o)}
      title={mode === "insert" ? t("palette.insertTitle") : t("palette.title")}
      hideTitle
      placement="top"
      className="w-full overflow-hidden sm:max-w-150"
    >
      {open && <PaletteBody commands={commands} mode={mode} close={() => setOpen(false)} />}
    </Dialog>
  );
}

function PaletteBody({
  commands,
  mode,
  close,
}: {
  commands: readonly CommandSpec[];
  mode: CommandMode;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const doc = useDoc();
  const store = useModelStore();

  const entries = useMemo((): Entry[] => {
    const ui = useUi.getState();
    const fromCommands: Entry[] = commands
      .filter((c) => c.id !== "view.commandPalette")
      .map((c) => {
        return {
          id: c.id,
          group: "actions",
          label: c.label,
          enabled: c.enabled.ok,
          icon: <Icon name={c.icon} />,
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
              hint: BLOCK_LABEL[b.kind],
              enabled: true,
              icon: <BlockIcon kind={b.kind} />,
              run: () => ui.select([id]),
            },
          ]
        : [];
    });
    const add: Entry[] = PALETTE_KINDS.map((kind) => ({
      id: `add:${kind}`,
      group: "add",
      label: t("palette.add", { kind: BLOCK_LABEL[kind] }),
      enabled: true,
      icon: <BlockIcon kind={kind} />,
      run: () => insertBlock(store, kind),
    }));
    return mode === "insert" ? add : [...fromCommands, ...objects, ...add];
  }, [commands, doc, store, mode]);

  // Blocks to add show once there is a query; at rest the list is commands and objects.
  const rank = (q: string) =>
    rankEntries(
      mode === "insert" || q.trim() ? entries : entries.filter((e) => e.group !== "add"),
      q,
    );
  const groups = rank(query);
  // Enter runs the best enabled match: the selection follows the ranking on every keystroke.
  const [selected, setSelected] = useState(() => preselect(rank("")) ?? "");

  const exec = (e: Entry) => {
    if (e.disabledReason) return;
    close();
    e.run();
  };

  return (
    <Command
      shouldFilter={false}
      loop
      className="rounded-none bg-transparent p-0"
      label={t("palette.title")}
      value={selected}
      onValueChange={setSelected}
    >
      <CommandInput
        autoFocus
        aria-label={t("palette.searchLabel")}
        placeholder={mode === "insert" ? t("palette.insertPlaceholder") : t("palette.placeholder")}
        data-handle="palette:input"
        value={query}
        onValueChange={(q) => {
          setQuery(q);
          setSelected(preselect(rank(q)) ?? "");
        }}
        className="text-15"
      />
      <CommandList className="max-h-96 p-1.5">
        <CommandEmpty className="py-8 text-center text-13 text-muted-foreground">
          {t("palette.empty", { query })}
        </CommandEmpty>
        {groups.map(({ group, items }) => (
          <CommandGroup key={group} heading={GROUP_LABEL[group]()}>
            {items.map((e) => (
              <CommandItem
                key={e.id}
                value={e.id}
                disabled={Boolean(e.disabledReason)}
                onSelect={() => exec(e)}
                data-handle={`palette:item:${e.id}`}
                // A disabled row keeps full opacity so its reason reads at 4.5:1; the label and
                // icon dim instead.
                className="h-8 gap-2.5 text-13 data-[disabled=true]:opacity-100 [&_svg:not([class*='size-'])]:size-4 [&_svg]:text-faint data-[disabled=true]:[&>svg]:opacity-50 data-[selected=true]:[&_svg]:text-primary"
              >
                {e.icon}
                <span className={e.disabledReason ? "truncate opacity-50" : "truncate"}>
                  {e.label}
                </span>
                {e.disabledReason ? (
                  <span className="truncate text-11 text-faint" data-slot="palette-disabled-reason">
                    {e.disabledReason}
                  </span>
                ) : (
                  e.hint && <span className="truncate text-11 text-faint">{e.hint}</span>
                )}
                {e.shortcut && (
                  <CommandShortcut className={e.disabledReason ? "opacity-50" : undefined}>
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
