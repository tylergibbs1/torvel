import {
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
} from "@unbuilt/ui";
import {
  FlaskConical,
  GitCompareArrows,
  Layers,
  Play,
  Search,
  SlidersHorizontal,
  Sparkles,
  Waypoints,
} from "lucide-react";
import { useMemo, useState } from "react";
import { BLOCK_DESCRIPTION, BLOCK_LABEL, type BlockKind } from "../data/types.ts";
import { t } from "../locales/t.ts";
import { useDoc, useModel, useModelStore } from "../state/model-store.ts";
import { useBlockLive } from "../state/run-store.ts";
import { useUi } from "../state/ui-store.ts";
import { BlockIcon } from "./BlockIcon.tsx";
import { PanelCard, PanelHandle, RegisteredPanel } from "./PanelSplit.tsx";
import { COLUMN_STEP } from "./process/geometry.ts";

export function LeftRail() {
  return (
    <aside aria-label={t("rail.label")} className="h-full">
      <ResizablePanelGroup orientation="vertical">
        <ResizablePanel id="tree" minSize={120}>
          <PanelCard>
            <Panel title={t("rail.projects")} className="h-full" bodyClassName="min-h-0">
              <ScrollArea className="h-full">
                <ProjectTree />
              </ScrollArea>
            </Panel>
          </PanelCard>
        </ResizablePanel>
        <PanelHandle panel="palette" label={t("rail.resizePalette")} />
        <RegisteredPanel id="palette">
          <PanelCard>
            <Panel title={t("rail.palette")} className="h-full" bodyClassName="min-h-0">
              <ScrollArea className="h-full">
                <Palette />
              </ScrollArea>
            </Panel>
          </PanelCard>
        </RegisteredPanel>
      </ResizablePanelGroup>
    </aside>
  );
}

const EXPERIMENTS = [
  {
    id: "exp:simulation",
    label: () => t("exp.simulation"),
    icon: <Play />,
    tab: "process" as const,
  },
  {
    id: "exp:variation",
    label: () => t("exp.variation"),
    icon: <SlidersHorizontal />,
    tab: "experiments" as const,
  },
  {
    id: "exp:compare",
    label: () => t("exp.compare"),
    icon: <GitCompareArrows />,
    tab: "experiments" as const,
  },
  {
    id: "exp:optimization",
    label: () => t("exp.optimization"),
    icon: <Sparkles />,
    tab: "experiments" as const,
  },
];

/** A tree row's live badge: contents and state while a run is live, the block kind otherwise. */
function LiveTreeMeta({ id, kind }: { id: string; kind: BlockKind }) {
  const state = useBlockLive(id, (b) => b.state);
  const contents = useBlockLive(id, (b) => b.contents);
  if (state === undefined) return <span>{BLOCK_LABEL[kind]}</span>;
  return (
    <>
      {contents !== undefined && contents > 0 && <span>{contents}</span>}
      <StatusDot state={state} />
    </>
  );
}

function ProjectTree() {
  const doc = useDoc();
  const project = useModel((s) => s.project);
  const selection = useUi((s) => s.selection);
  const scenario = useUi((s) => s.scenario);

  const nodes = useMemo((): TreeNode[] => {
    const blocks = doc.order.map((id) => doc.blocks[id]).filter((b) => b !== undefined);
    const toNode = (b: (typeof blocks)[number]): TreeNode => ({
      id: b.id,
      label: b.name,
      icon: <BlockIcon kind={b.kind} />,
      meta: <LiveTreeMeta id={b.id} kind={b.kind} />,
    });
    return [
      {
        id: "group:model",
        label: t("rail.main"),
        icon: <Layers />,
        selectable: false,
        children: [
          {
            id: "group:flow",
            label: t("rail.flowchart"),
            selectable: false,
            children: blocks.filter((b) => b.kind !== "resourcePool").map(toNode),
          },
          {
            id: "group:resources",
            label: t("rail.resources"),
            selectable: false,
            children: blocks.filter((b) => b.kind === "resourcePool").map(toNode),
          },
          {
            id: "group:space",
            label: t("rail.space"),
            selectable: false,
            children: doc.layout.paths.map((p) => ({
              id: `path:${p.id}`,
              label: p.name,
              icon: <Waypoints />,
              meta: <span>{t("rail.path")}</span>,
              selectable: false,
            })),
          },
        ],
      },
      {
        id: "group:scenarios",
        label: t("rail.scenarios"),
        icon: <GitCompareArrows />,
        selectable: false,
        children: project.scenarios.map((s) => ({
          id: `scenario:${s.id}`,
          label: s.name,
          meta:
            s.id === scenario ? (
              <span className="text-accent-ink">{t("rail.active")}</span>
            ) : (
              <span>
                {s.overrides.length
                  ? t("scenario.changes", { n: s.overrides.length })
                  : t("scenario.base")}
              </span>
            ),
        })),
      },
      {
        id: "group:experiments",
        label: t("rail.experiments"),
        icon: <FlaskConical />,
        selectable: false,
        children: EXPERIMENTS.map((e) => ({ id: e.id, label: e.label(), icon: e.icon })),
      },
    ];
  }, [doc, project, scenario]);

  const selectedIds = useMemo(
    () => new Set([...selection, `scenario:${scenario}`]),
    [selection, scenario],
  );

  return (
    <Tree
      aria-label={t("rail.explorer")}
      nodes={nodes}
      selectedIds={selectedIds}
      defaultExpanded={[
        "group:model",
        "group:flow",
        "group:resources",
        "group:scenarios",
        "group:experiments",
      ]}
      onSelect={(id, { additive }) => {
        const ui = useUi.getState();
        if (id.startsWith("scenario:")) ui.setScenario(id.slice("scenario:".length));
        else if (id.startsWith("exp:"))
          ui.setTab(EXPERIMENTS.find((e) => e.id === id)?.tab ?? "experiments");
        else if (additive) ui.toggleSelected(id);
        else ui.select([id]);
      }}
    />
  );
}

const PALETTE: readonly { group: () => string; kinds: readonly BlockKind[] }[] = [
  {
    group: () => t("palette.process"),
    kinds: ["source", "sink", "queue", "delay", "processor", "router", "batch", "split"],
  },
  { group: () => t("palette.resources"), kinds: ["resourcePool"] },
  { group: () => t("palette.space"), kinds: ["transportLink", "storage"] },
];

export const DRAG_MIME = "application/x-unbuilt-block";

function Palette() {
  const [query, setQuery] = useState("");
  const modelStore = useModelStore();
  const q = query.trim().toLowerCase();
  const groups = PALETTE.map((g) => ({
    ...g,
    kinds: g.kinds.filter(
      (k) =>
        !q ||
        BLOCK_LABEL[k].toLowerCase().includes(q) ||
        BLOCK_DESCRIPTION[k].toLowerCase().includes(q),
    ),
  })).filter((g) => g.kinds.length > 0);

  function add(kind: BlockKind) {
    const doc = modelStore.getState().history.present;
    const xs = Object.values(doc.diagram).map((p) => p.x);
    const id = modelStore
      .getState()
      .addBlock(kind, { x: xs.length ? Math.max(...xs) + COLUMN_STEP : 0, y: 128 });
    useUi.getState().select([id]);
  }

  return (
    <div className="flex flex-col gap-2 p-2">
      <Input
        aria-label={t("palette.search")}
        placeholder={t("palette.search")}
        data-handle="palette:search"
        leading={<Search />}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {groups.length === 0 && (
        <p className="px-1 py-3 text-12 text-faint">{t("palette.noMatch", { query })}</p>
      )}
      {groups.map((g) => (
        <div key={g.kinds[0]} className="flex flex-col gap-1">
          <div className="px-1 pt-1 text-12 text-faint">{g.group()}</div>
          {/* Two columns at the default rail (docs/audits/DECISIONS.md), one when the rail is
              dragged narrower, so "SelectOutput" and "ResourcePool" are never cut. */}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(28),1fr))] gap-1">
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
                    className="cursor-grab active:cursor-grabbing"
                  >
                    <BlockIcon
                      kind={kind}
                      className="size-4 shrink-0 text-faint transition-colors group-hover:text-accent"
                    />
                    <span className="truncate">{BLOCK_LABEL[kind]}</span>
                  </Pressable>
                </Tooltip>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
