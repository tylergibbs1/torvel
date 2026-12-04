import { isUnitHolder } from "@torvel/contracts";
import {
  cx,
  Icon,
  IconButton,
  Input,
  Panel,
  Pressable,
  ResizablePanel,
  ResizablePanelGroup,
  ScrollArea,
  StatusDot,
  Tooltip,
  Tree,
  type TreeNode,
} from "@torvel/ui";
import { useMemo, useState } from "react";
import { BLOCK_DESCRIPTION, BLOCK_LABEL, type BlockKind } from "../data/types.ts";
import { t } from "../locales/t.ts";
import { useDoc, useModel, useModelStore } from "../state/model-store.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useBlockLive } from "../state/run-store.ts";
import { useUi } from "../state/ui-store.ts";
import { BlockIcon } from "./BlockIcon.tsx";
import { BLOCK_PALETTE, paletteGroupLabel } from "./block-palette.ts";
import { addTable } from "./data/add-table.ts";
import { insertBlock } from "./insert.ts";
import {
  CollapsedPanelBar,
  PanelCard,
  PanelHandle,
  persistUserLayout,
  RegisteredPanel,
} from "./PanelSplit.tsx";
import { ReadOnlyScope } from "./ReadOnlyScope.tsx";

export function LeftRail() {
  const paletteOpen = useUi((s) => !panelCollapsed(s.panels, "palette"));
  return (
    <aside aria-label={t("rail.label")} className="flex h-full flex-col">
      <ResizablePanelGroup
        orientation="vertical"
        className="min-h-0 flex-1"
        onLayoutChanged={persistUserLayout}
      >
        <ResizablePanel id="tree" minSize={120}>
          <PanelCard>
            <Panel title={t("rail.projects")} className="h-full" bodyClassName="min-h-0">
              <ScrollArea className="h-full">
                <ProjectTree />
              </ScrollArea>
            </Panel>
          </PanelCard>
        </ResizablePanel>
        {paletteOpen && (
          <>
            <PanelHandle panel="palette" label={t("rail.resizePalette")} />
            <RegisteredPanel id="palette">
              <PanelCard>
                <Panel
                  title={t("rail.palette")}
                  actions={<PaletteToggle open />}
                  className="h-full"
                  bodyClassName="min-h-0"
                >
                  <ScrollArea className="h-full">
                    <Palette />
                  </ScrollArea>
                </Panel>
              </PanelCard>
            </RegisteredPanel>
          </>
        )}
      </ResizablePanelGroup>
      {!paletteOpen && (
        // Folded to its header where desktop DES users look for it; A or ⌘K "Insert…" add blocks.
        <CollapsedPanelBar>
          <Panel title={t("rail.palette")} actions={<PaletteToggle open={false} />}>
            {null}
          </Panel>
        </CollapsedPanelBar>
      )}
    </aside>
  );
}

function PaletteToggle({ open }: { open: boolean }) {
  const label = open ? t("rail.paletteCollapse") : t("rail.paletteExpand");
  return (
    <Tooltip content={label} shortcut="Mod+Shift+B">
      <IconButton
        size="sm"
        label={label}
        data-handle="palette:toggle"
        icon={open ? <Icon name="chevron-down" /> : <Icon name="chevron-up" />}
        onClick={() => useUi.getState().dispatchPanels({ type: "toggle", id: "palette" })}
      />
    </Tooltip>
  );
}

const EXPERIMENTS = [
  {
    id: "exp:simulation",
    label: () => t("exp.simulation"),
    icon: <Icon name="play" />,
    tab: "process" as const,
  },
  {
    id: "exp:variation",
    label: () => t("exp.variation"),
    icon: <Icon name="parameters" />,
    tab: "experiments" as const,
  },
  {
    id: "exp:compare",
    label: () => t("exp.compare"),
    icon: <Icon name="compare" />,
    tab: "experiments" as const,
  },
  {
    id: "exp:optimization",
    label: () => t("exp.optimization"),
    icon: <Icon name="sparkle" />,
    tab: "experiments" as const,
  },
];

/**
 * A tree row's live badge while a run is live: the contents when above 0 and the state when not
 * idle. Calm rows otherwise; the kind label shows on hover (the row's hint). While a run has
 * data both slots stay laid out (a fixed-width count, an invisible dot), so a count going from
 * 0 to 1 or a block going idle never re-truncates the row's name.
 */
function LiveTreeMeta({ id }: { id: string }) {
  const state = useBlockLive(id, (b) => b.state);
  const contents = useBlockLive(id, (b) => b.contents);
  if (state === undefined && contents === undefined) return null;
  const busy = state !== undefined && state !== "idle";
  return (
    <>
      <span className="min-w-4 text-end tnum">
        {contents !== undefined && contents > 0 ? contents : ""}
      </span>
      {/* Always a box: "display: contents" while busy would lay the dot out anew as it appears. */}
      <span className={cx("flex", !busy && "invisible")}>
        <StatusDot state={busy ? state : "idle"} />
      </span>
    </>
  );
}

function ProjectTree() {
  const doc = useDoc();
  const project = useModel((s) => s.project);
  const viewing = useModel((s) => s.access.kind === "view");
  const selection = useUi((s) => s.selection);
  const scenario = useUi((s) => s.scenario);
  const modelStore = useModelStore();

  const nodes = useMemo((): TreeNode[] => {
    const blocks = doc.order.map((id) => doc.blocks[id]).filter((b) => b !== undefined);
    const toNode = (b: (typeof blocks)[number]): TreeNode => ({
      id: b.id,
      label: b.name,
      icon: <BlockIcon kind={b.kind} />,
      hint: BLOCK_LABEL[b.kind],
      meta: <LiveTreeMeta id={b.id} />,
    });
    return [
      {
        id: "group:model",
        label: t("rail.main"),
        icon: <Icon name="layers" />,
        selectable: false,
        children: [
          {
            id: "group:flow",
            label: t("rail.flowchart"),
            selectable: false,
            children: blocks.filter((b) => !isUnitHolder(b)).map(toNode),
          },
          {
            id: "group:resources",
            label: t("rail.resources"),
            selectable: false,
            children: blocks.filter(isUnitHolder).map(toNode),
          },
          {
            id: "group:data",
            label: t("rail.data"),
            selectable: false,
            children: [
              ...doc.tables.map((table) => ({
                id: `table:${table.id}`,
                label: table.name,
                icon: <Icon name="table" />,
                hint: t("table.rowCount", { count: table.rows.length }),
              })),
              ...(viewing
                ? []
                : [{ id: "data:new", label: t("cmd.data.newTable"), icon: <Icon name="plus" /> }]),
            ],
          },
          {
            id: "group:space",
            label: t("rail.space"),
            selectable: false,
            children: doc.layout.paths.map((p) => ({
              id: `path:${p.id}`,
              label: p.name,
              icon: <Icon name="network" />,
              hint: t("rail.path"),
              selectable: false,
            })),
          },
        ],
      },
      {
        id: "group:scenarios",
        label: t("rail.scenarios"),
        icon: <Icon name="compare" />,
        selectable: false,
        children: project.scenarios.map((s) => ({
          id: `scenario:${s.id}`,
          label: s.name,
          hint: s.overrides.length
            ? t("scenario.changes", { count: s.overrides.length })
            : t("scenario.base"),
          ...(s.id === scenario
            ? { meta: <span className="text-muted-foreground">{t("rail.active")}</span> }
            : {}),
        })),
      },
      {
        id: "group:experiments",
        label: t("rail.experiments"),
        icon: <Icon name="experiment" />,
        selectable: false,
        children: EXPERIMENTS.map((e) => ({ id: e.id, label: e.label(), icon: e.icon })),
      },
    ];
  }, [doc, project, scenario, viewing]);

  // The active scenario is current, not selected: it carries the word "active", never the tint.
  const selectedIds = useMemo(() => new Set(selection), [selection]);

  return (
    <Tree
      aria-label={t("rail.explorer")}
      nodes={nodes}
      selectedIds={selectedIds}
      defaultExpanded={["group:model", "group:flow"]}
      onSelect={(id, { additive }) => {
        const ui = useUi.getState();
        if (id.startsWith("scenario:")) ui.setScenario(id.slice("scenario:".length));
        else if (id.startsWith("table:")) ui.openTable(id.slice("table:".length));
        else if (id === "data:new") addTable(modelStore, false);
        else if (id.startsWith("exp:"))
          ui.setTab(EXPERIMENTS.find((e) => e.id === id)?.tab ?? "experiments");
        else if (additive) ui.toggleSelected(id);
        else ui.select([id]);
      }}
    />
  );
}

export const DRAG_MIME = "application/x-torvel-block";

function Palette() {
  const [query, setQuery] = useState("");
  const modelStore = useModelStore();
  const q = query.trim().toLowerCase();
  const groups = BLOCK_PALETTE.map((g) => ({
    label: paletteGroupLabel(g),
    kinds: g.kinds.filter(
      (k) =>
        !q ||
        BLOCK_LABEL[k].toLowerCase().includes(q) ||
        BLOCK_DESCRIPTION[k].toLowerCase().includes(q),
    ),
  })).filter((g) => g.kinds.length > 0);

  const add = (kind: BlockKind) => insertBlock(modelStore, kind);

  return (
    <div className="flex flex-col gap-2 p-2">
      <Input
        aria-label={t("palette.search")}
        placeholder={t("palette.search")}
        data-handle="palette:search"
        leading={<Icon name="search" />}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {groups.length === 0 && (
        <p className="px-1 py-3 text-12 text-faint">{t("palette.noMatch", { query })}</p>
      )}
      <ReadOnlyScope handle="palette">
        {groups.map((g) => (
          <div key={g.kinds[0]} className="flex flex-col gap-1">
            <div className="px-1 pt-1 text-12 text-faint">{g.label}</div>
            {/* Two columns at the default rail (docs/audits/DECISIONS.md), one when the rail is
              dragged narrower, so "ResourcePool" and other long labels are never cut. */}
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(27),1fr))] gap-1">
              {g.kinds.map((kind) => (
                <li key={kind}>
                  <Tooltip
                    content={
                      <span className="flex max-w-60 flex-col gap-0.5">
                        <span className="font-medium">{BLOCK_LABEL[kind]}</span>
                        <span>{BLOCK_DESCRIPTION[kind]}</span>
                      </span>
                    }
                    side="right"
                  >
                    <Pressable
                      variant="tile"
                      draggable
                      data-handle={`palette:${kind}`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_MIME, kind);
                        e.dataTransfer.effectAllowed = "copy";
                      }}
                      onClick={() => add(kind)}
                      aria-label={t("palette.add", { kind: BLOCK_LABEL[kind] })}
                      className="h-7 cursor-grab active:cursor-grabbing"
                    >
                      <BlockIcon
                        kind={kind}
                        className="text-faint transition-colors group-hover:text-fg"
                      />
                      <span className="truncate">{BLOCK_LABEL[kind]}</span>
                    </Pressable>
                  </Tooltip>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </ReadOnlyScope>
    </div>
  );
}
