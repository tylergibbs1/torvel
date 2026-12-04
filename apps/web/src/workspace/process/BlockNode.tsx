import { isArrival, isUnitHolder } from "@torvel/contracts";
import { rackCapacity } from "@torvel/model";
import { cx, FloatingCard, Input, StatusDot } from "@torvel/ui";
import {
  Handle,
  type Node,
  type NodeProps,
  NodeToolbar,
  Position,
  useReactFlow,
} from "@xyflow/react";
import { memo, type ReactNode, type RefObject, useMemo, useRef, useState } from "react";
import { byKind, type KindTable } from "../../data/block-kinds.ts";
import { formatTiming } from "../../data/distribution.ts";
import { BLOCK_LABEL, type Block, type BlockOfKind } from "../../data/types.ts";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModelStore } from "../../state/model-store.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { usePendingBlockIds } from "../agent/pending.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { useInteraction } from "../canvas/overlays.tsx";
import { HoverValue } from "../colour-by/ColourBy.tsx";
import { detailCardShown } from "./flow-nodes.ts";
import { NODE_H, NODE_W } from "./geometry.ts";

/** Vertical centre of the card, where AnyLogic-style ports sit. */
const PORT_Y = NODE_H / 2;

export type BlockNodeData = { block: Block };
export type BlockFlowNode = Node<BlockNodeData, "block">;

/**
 * A block card: icon, name and, while a run is live, one value. Everything else (kind,
 * parameters, the other live counts) is in the detail card shown on hover and selection. The
 * left edge carries the "Colour by" encoding, painted from outside through `--colour-by`.
 */
export const BlockNode = memo(function BlockNode({ data, selected }: NodeProps<BlockFlowNode>) {
  const { block } = data;
  const state = useBlockLive(block.id, (b) => b.state);
  const renaming = useUi((s) => s.renaming === block.id);
  const pending = usePendingBlockIds().has(block.id);
  const [hovered, setHovered] = useState(false);
  const isPool = isUnitHolder(block);
  const hasIn = !isArrival(block) && !isPool && block.kind !== "bulkSupply";
  const hasOut = block.kind !== "sink" && block.kind !== "bulkDrain" && !isPool;
  const interaction = useInteraction("process");
  const detailShown = detailCardShown({ hovered, selected, renaming }, interaction);
  const root = useRef<HTMLDivElement>(null);
  const detailSide = useDetailSide(block.id, detailShown, root);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover only reveals the detail card; keyboard users select the block, which opens Properties
    <div
      ref={root}
      data-handle={`canvas:node:${block.id}`}
      data-colour-object={block.id}
      data-agent-pending={pending || undefined}
      data-selected={selected || undefined}
      style={{ width: NODE_W, height: NODE_H }}
      className={cx(
        "relative flex items-center gap-1.5 overflow-hidden rounded-panel bg-surface-2 pr-2 pl-2.5 transition-shadow duration-150",
        // While renaming, the input's ring is the one ring on the block.
        selected && !renaming ? "flow-selected" : state === "down" ? "edge-down" : "edge-strong",
        isPool && "hatch",
      )}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1"
        style={{ background: "var(--colour-by, transparent)" }}
      />
      <span
        className={cx(
          "grid size-5 shrink-0 place-items-center rounded-control bg-surface-3",
          // Selection is the ring (data-selected, `.flow-selected`); the icon stays neutral.
          selected ? "text-fg" : "text-muted-foreground",
        )}
      >
        <BlockIcon kind={block.kind} size={12} />
      </span>
      <div className="min-w-0 flex-1 leading-none">
        {renaming ? (
          <RenameInput block={block} />
        ) : (
          <div className={cx(NAME_TEXT, "truncate text-fg")} style={NAME_SIZE} title={block.name}>
            {block.name}
          </div>
        )}
      </div>
      {/* The name keeps the card's width during a run; values are in the detail card. The
          glyph keeps its screen size at every zoom (screen-space.ts). */}
      {state && (
        <span
          className="grid shrink-0 place-items-center"
          style={{ width: "var(--adorn-status)", height: "var(--adorn-status)" }}
        >
          <StatusDot state={state} pulse={state === "down"} className="size-full" />
        </span>
      )}

      {hasIn && <Handle type="target" position={Position.Left} id="in" style={{ top: PORT_Y }} />}
      {hasOut && block.kind !== "router" && (
        <Handle type="source" position={Position.Right} id="out" style={{ top: PORT_Y }} />
      )}
      {block.kind === "router" && (
        <>
          <Handle type="source" position={Position.Right} id="outT" style={{ top: ROUTER_T }} />
          <Handle type="source" position={Position.Right} id="outF" style={{ top: ROUTER_F }} />
        </>
      )}
      {block.kind === "queue" && block.timeout?.action === "divert" && (
        <Handle type="source" position={Position.Bottom} id="outTimeout" />
      )}
      {/* Hidden anchors for the dashed "uses resource" links; not user-connectable. */}
      {isPool && (
        <Handle
          type="source"
          position={Position.Top}
          id="res"
          isConnectable={false}
          className="!pointer-events-none !opacity-0"
        />
      )}
      {(block.kind === "processor" || block.kind === "fleetTransport") && (
        <Handle
          type="target"
          position={Position.Bottom}
          id="res"
          isConnectable={false}
          className="!pointer-events-none !opacity-0"
        />
      )}
      <NodeToolbar
        isVisible={detailShown}
        position={detailSide.position}
        align={detailSide.align}
        offset={DETAIL_GAP}
      >
        <BlockDetail block={block} live={state !== undefined} />
      </NodeToolbar>
    </div>
  );
});

const ROUTER_T = 13;
const ROUTER_F = NODE_H - 13;

/** Screen size the detail card is planned for (its max width, three lines tall). */
const DETAIL = { w: 256, h: 76 };
const DETAIL_GAP = 6;
type Placement = { position: Position; align: "start" | "center" | "end" };
const BELOW: Placement = { position: Position.Bottom, align: "center" };
/** Below, then above (each centred, then shifted to stay on the canvas), then right and left. */
const PLACEMENTS: readonly Placement[] = [Position.Bottom, Position.Top]
  .flatMap((position) =>
    (["center", "end", "start"] as const).map((align) => ({ position, align })),
  )
  .concat([
    { position: Position.Right, align: "center" },
    { position: Position.Left, align: "center" },
  ]);

/**
 * Where the detail opens: the first placement (`PLACEMENTS`) that stays
 * on the canvas and covers no other block (then the first that stays on the canvas). Read once
 * when it opens.
 */
function useDetailSide(
  id: string,
  shown: boolean,
  card: RefObject<HTMLDivElement | null>,
): Placement {
  const flow = useReactFlow<BlockFlowNode>();
  return useMemo(() => {
    if (!shown) return BELOW;
    const vp = flow.getViewport();
    const zoom = vp.zoom || 1;
    const pane = card.current?.closest(".react-flow");
    const view = {
      x: -vp.x / zoom,
      y: -vp.y / zoom,
      w: (pane?.clientWidth ?? Number.POSITIVE_INFINITY) / zoom,
      h: (pane?.clientHeight ?? Number.POSITIVE_INFINITY) / zoom,
    };
    const onCanvas = (r: { x: number; y: number; w: number; h: number }) =>
      r.x >= view.x &&
      r.y >= view.y &&
      r.x + r.w <= view.x + view.w &&
      r.y + r.h <= view.y + view.h;
    const nodes = flow.getNodes();
    const self = nodes.find((n) => n.id === id)?.position;
    if (!self) return BELOW;
    const w = DETAIL.w / zoom;
    const h = DETAIL.h / zoom;
    const gap = DETAIL_GAP / zoom;
    const cx = self.x + NODE_W / 2;
    const cy = self.y + NODE_H / 2;
    const rect = ({ position, align }: Placement) => {
      const x = align === "start" ? self.x : align === "end" ? self.x + NODE_W - w : cx - w / 2;
      return position === Position.Bottom
        ? { x, y: self.y + NODE_H + gap, w, h }
        : position === Position.Top
          ? { x, y: self.y - gap - h, w, h }
          : position === Position.Right
            ? { x: self.x + NODE_W + gap, y: cy - h / 2, w, h }
            : { x: self.x - gap - w, y: cy - h / 2, w, h };
    };
    const others = nodes.filter((n) => n.id !== id);
    const free = (r: { x: number; y: number; w: number; h: number }) =>
      others.every((n) => {
        const p = n.position;
        return r.x >= p.x + NODE_W || p.x >= r.x + r.w || r.y >= p.y + NODE_H || p.y >= r.y + r.h;
      });
    return (
      PLACEMENTS.find((p) => onCanvas(rect(p)) && free(rect(p))) ??
      PLACEMENTS.find((p) => onCanvas(rect(p))) ??
      BELOW
    );
  }, [flow, id, shown, card]);
}

/** Hover and selection detail: kind, parameters and, while running, every live count. */
function BlockDetail({ block, live }: { block: Block; live: boolean }) {
  const doc = useDoc();
  return (
    <FloatingCard
      className="flex max-w-64 flex-col gap-1 px-2.5 py-2 text-12"
      data-handle={`canvas:detail:${block.id}`}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate font-medium">{block.name}</span>
        <span className="shrink-0 text-11 text-muted-foreground">{BLOCK_LABEL[block.kind]}</span>
      </span>
      <span className="truncate font-mono text-11 text-muted-foreground tnum">
        {summary(block)}
      </span>
      {live && (
        <span className="flex items-center justify-between gap-3 font-mono text-11 text-muted-foreground tnum">
          <LiveMetrics block={block} />
        </span>
      )}
      <HoverValue canvas="process" doc={doc} id={block.id} />
    </FloatingCard>
  );
}

/** Live counts for one block; each reads only the fields it shows. */
const passed = (block: Block) => <PassedMetric id={block.id} />;
const fluid = (block: Block) => <FluidMetrics id={block.id} />;
const LIVE_METRICS: KindTable<Block, ReactNode> = {
  processor: (block) => <ProcessorMetrics id={block.id} />,
  queue: (block) => <QueueMetrics id={block.id} />,
  resourcePool: (block) => <PoolMetrics id={block.id} />,
  source: passed,
  tableSource: passed,
  sink: passed,
  delay: passed,
  router: passed,
  batch: passed,
  split: passed,
  transportLink: passed,
  storage: passed,
  conveyor: passed,
  transfer: passed,
  seize: (block) => <QueueMetrics id={block.id} />,
  release: passed,
  gate: passed,
  match: (block) => <QueueMetrics id={block.id} />,
  assemble: passed,
  unbatch: passed,
  assign: passed,
  measureStart: passed,
  measureEnd: passed,
  fleet: (block) => <PoolMetrics id={block.id} />,
  fleetTransport: (block) => <QueueMetrics id={block.id} />,
  rack: (block) => <QueueMetrics id={block.id} />,
  pickTour: passed,
  crane: passed,
  jib: passed,
  lift: passed,
  bulkSupply: fluid,
  tank: fluid,
  pipe: fluid,
  valve: fluid,
  blender: fluid,
  bulkDrain: fluid,
  filler: fluid,
  discharger: fluid,
  railYard: () => null,
  train: (block) => <QueueMetrics id={block.id} />,
  railTransport: (block) => <QueueMetrics id={block.id} />,
};

function LiveMetrics({ block }: { block: Block }) {
  return byKind(LIVE_METRICS, block);
}

function ProcessorMetrics({ id }: { id: string }) {
  const inUse = useBlockLive(id, (b) => b.inUse);
  const capacity = useBlockLive(id, (b) => b.capacity);
  const queued = useBlockLive(id, (b) => b.queued) ?? 0;
  const entered = useBlockLive(id, (b) => b.entered) ?? 0;
  return (
    <>
      <span>
        {inUse}/{capacity}
      </span>
      <span className="text-faint">{t("node.queued", { n: queued })}</span>
      <span className="text-faint">{t("node.entered", { n: entered })}</span>
    </>
  );
}

function QueueMetrics({ id }: { id: string }) {
  const contents = useBlockLive(id, (b) => b.contents) ?? 0;
  const capacity = useBlockLive(id, (b) => b.capacity) ?? null;
  return (
    <>
      <span>
        {contents}
        {capacity !== null && <span className="text-faint">/{capacity}</span>}
      </span>
      <QueueBar value={capacity ? contents / capacity : 0} />
    </>
  );
}

function PoolMetrics({ id }: { id: string }) {
  const used = useBlockLive(id, (b) => b.inUse) ?? 0;
  const capacity = useBlockLive(id, (b) => b.capacity) ?? 0;
  return <span>{t("node.inUse", { used, capacity })}</span>;
}

/** A fluid block's amount (against its capacity, with a level bar) and its flow now. */
function FluidMetrics({ id }: { id: string }) {
  const unit = useBlockLive(id, (b) => b.fluid?.unit);
  const level = useBlockLive(id, (b) => b.fluid?.amount) ?? 0;
  const capacity = useBlockLive(id, (b) => b.fluid?.capacity) ?? null;
  const flow = useBlockLive(id, (b) => b.fluid?.rate) ?? 0;
  if (unit === undefined || unit === null) return null;
  const amount = trimmed(round(level));
  return (
    <>
      <span>
        {capacity === null
          ? t("node.fluidAmount", { amount, unit })
          : t("node.fluidLevel", { amount, capacity: trimmed(capacity), unit })}
      </span>
      {capacity !== null && <QueueBar value={level / capacity} />}
      <span className="text-faint">
        {t("node.fluidRate", { rate: trimmed(round(flow)), unit })}
      </span>
    </>
  );
}

const round = (x: number) => Math.round(x * 100) / 100;

function PassedMetric({ id }: { id: string }) {
  const n = useBlockLive(id, (b) => b.entered) ?? 0;
  return <span>{t("node.passed", { n })}</span>;
}

function QueueBar({ value }: { value: number }) {
  return (
    <span className="flex h-1.5 w-16 gap-px" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: positional ticks
          key={i}
          className={cx(
            "flex-1 rounded-meter",
            i < Math.round(value * 8) ? (value >= 1 ? "bg-blocked" : "bg-fg/70") : "bg-surface-3",
          )}
        />
      ))}
    </span>
  );
}

const duration = (block: BlockOfKind<"processor" | "delay">) =>
  t("node.dist", { dist: formatTiming(block.duration), unit: block.duration.unit });
const capacity = (block: BlockOfKind<"queue" | "storage">) =>
  block.capacity.kind === "unbounded"
    ? t("node.capacityInf")
    : t("node.capacity", { n: block.capacity.value });

const SUMMARY: KindTable<Block, string> = {
  tableSource: (block) =>
    t(block.arrivals.kind === "trace" ? "node.traceTable" : "node.rateTable", {
      table: block.arrivals.table,
    }),
  source: (block) =>
    block.arrivals.mode === "rate"
      ? t("node.perHour", { n: block.arrivals.perHour })
      : t("node.every", {
          dist: formatTiming(block.arrivals.time),
          unit: block.arrivals.time.unit,
        }),
  processor: duration,
  delay: duration,
  queue: capacity,
  storage: capacity,
  resourcePool: (block) =>
    t(block.movement === null ? "node.units" : "node.unitsWalking", { count: block.capacity }),
  router: (block) =>
    block.condition === null
      ? t("node.router", {
          t: Math.round(block.probabilityTrue * 100),
          f: Math.round((1 - block.probabilityTrue) * 100),
        })
      : block.condition === ""
        ? t("props.conditionUnset")
        : t("node.routerIf", { condition: block.condition }),
  batch: (block) => t("node.batch", { n: block.size }),
  split: (block) => t("node.split", { count: block.copies }),
  transportLink: (block) => t("node.speed", { n: block.speed }),
  conveyor: (block) =>
    t(block.accumulating ? "node.beltAccumulating" : "node.belt", { n: block.speed }),
  transfer: (block) =>
    t(block.device === "turntable" ? "node.turntable" : "node.transfer", {
      dist: block.turnTime.value,
      unit: block.turnTime.unit,
    }),
  seize: (block) => t("node.seize", { count: block.resources.reduce((n, r) => n + r.quantity, 0) }),
  release: (block) =>
    block.pools.length === 0
      ? t("node.releaseAll")
      : t("node.releaseSome", { count: block.pools.length }),
  gate: (block) =>
    block.control.mode === "schedule"
      ? t("node.gateSchedule")
      : t("node.gateTakt", {
          n: block.control.count,
          dist: block.control.interval.value,
          unit: block.control.interval.unit,
        }),
  match: (block) =>
    block.key === null ? t("node.matchInOrder") : t("node.matchOn", { key: block.key }),
  assemble: (block) =>
    t("node.assemble", { count: block.parts.reduce((n, p) => n + p.quantity, 0) }),
  unbatch: () => t("node.unbatch"),
  assign: (block) => t("node.assign", { count: block.assign.length }),
  measureStart: () => t("node.measureStart"),
  measureEnd: (block) => t("node.measureEnd", { count: block.starts.length }),
  sink: () => t("node.sink"),
  fleet: (block) => t("node.vehicles", { count: block.vehicles }),
  fleetTransport: (block) => (block.fleet === null ? t("node.noFleet") : t("node.byFleet")),
  rack: (block) => t("node.rackLoads", { count: rackCapacity(block.structure) }),
  pickTour: (block) => t(`form.pickTour.${block.routing}`),
  crane: (block) => t("node.cranes", { count: block.cranes }),
  jib: (block) => t(block.reach.kind === "luff" ? "node.jibLuff" : "node.jibTrolley"),
  lift: (block) => t("node.cabin", { count: block.cabin }),
  bulkSupply: (block) => t("node.supplies", { product: block.spec.product }),
  tank: (block) => t("node.holds", { amount: quantityText(block.spec.capacity) }),
  pipe: (block) => t("node.upTo", { rate: quantityText(block.spec.maxRate) }),
  valve: (block) =>
    block.spec.control.kind === "fixed"
      ? t("node.valveOpen", { percent: Math.round(block.spec.control.opening * 100) })
      : t("node.valveExpression"),
  blender: (block) => t("node.blends", { product: block.spec.product }),
  bulkDrain: (block) =>
    block.spec.rate === undefined
      ? t("node.takesAll")
      : t("node.upTo", { rate: quantityText(block.spec.rate) }),
  filler: (block) => t("node.fills", { amount: quantityText(block.spec.amount) }),
  discharger: (block) => t("node.discharges", { product: block.spec.product }),
  railYard: (block) => t("node.tracks", { count: block.tracks.length }),
  train: (block) => t("node.cars", { count: block.cars.reduce((n, c) => n + c.count, 0) }),
  railTransport: (block) => (block.yard === null ? t("node.noYard") : t("node.byTrain")),
};

const quantityText = (q: { value: number; unit: string }) => `${trimmed(q.value)} ${q.unit}`;

export function summary(block: Block): string {
  return byKind(SUMMARY, block);
}

/**
 * The block name's type, shared by the label and its rename input so the text never changes
 * size on edit. Matches NODE_TEXT_PX (geometry.ts), which the 11px-floor overview is based on.
 */
const NAME_TEXT = "text-13 md:text-13 font-medium";
/** 13px at readable zooms; below them, 11px on screen (`--adorn-name`), shortened to fit. */
const NAME_SIZE = { fontSize: "max(13px, var(--adorn-name))", lineHeight: 1.25 } as const;

function RenameInput({ block }: { block: Block }) {
  const store = useModelStore();
  const [value, setValue] = useState(block.name);
  const done = (commit: boolean) => {
    if (commit) store.getState().rename(block.id, value);
    useUi.getState().setRenaming(null);
  };
  return (
    <Input
      appearance="compact"
      frameClassName={cx("nodrag", NAME_TEXT)}
      className={NAME_TEXT}
      autoFocus
      aria-label={t("node.name")}
      data-handle={`canvas:rename:${block.id}`}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(true);
        if (e.key === "Escape") done(false);
      }}
    />
  );
}
