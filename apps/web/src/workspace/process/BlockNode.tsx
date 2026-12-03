import { cx, Input, StatusDot } from "@unbuilt/ui";
import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { memo, useState } from "react";
import { formatDistribution } from "../../data/distribution.ts";
import { BLOCK_LABEL, type Block } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { NODE_H, NODE_W } from "./geometry.ts";

/** Vertical centre of the header row, where AnyLogic-style ports sit. */
const PORT_Y = 22;

export type BlockNodeData = { block: Block };
export type BlockFlowNode = Node<BlockNodeData, "block">;

export const BlockNode = memo(function BlockNode({ data, selected }: NodeProps<BlockFlowNode>) {
  const { block } = data;
  const state = useBlockLive(block.id, (b) => b.state);
  const renaming = useUi((s) => s.renaming === block.id);
  const isPool = block.kind === "resourcePool";
  const hasIn = block.kind !== "source" && !isPool;
  const hasOut = block.kind !== "sink" && !isPool;

  return (
    <div
      data-handle={`canvas:node:${block.id}`}
      style={{ width: NODE_W, height: NODE_H }}
      className={cx(
        "relative flex flex-col rounded-panel bg-surface-2 transition-shadow duration-150",
        selected ? "edge-accent" : state === "down" ? "edge-down" : "edge-strong",
        isPool && "hatch",
      )}
    >
      <div
        className={cx(
          "flex h-11 items-center gap-2 pl-2",
          block.kind === "router" ? "pr-6" : "pr-2.5",
        )}
      >
        <span
          className={cx(
            "grid size-6 shrink-0 place-items-center rounded-control bg-surface-3",
            selected ? "text-accent-ink" : "text-muted-foreground",
          )}
        >
          <BlockIcon kind={block.kind} className="size-4" />
        </span>
        <div className="min-w-0 flex-1 leading-none">
          {renaming ? (
            <RenameInput block={block} />
          ) : (
            <div className="truncate text-13 font-medium text-fg" title={block.name}>
              {block.name}
            </div>
          )}
          <div className="mt-1 truncate text-13 text-faint">{BLOCK_LABEL[block.kind]}</div>
        </div>
        {state && <StatusDot state={state} pulse={state === "down"} />}
      </div>
      <div className="flex h-6 items-center justify-between gap-2 px-2 font-mono text-13 tracking-tight text-muted-foreground tnum hairline-t">
        {state ? <LiveMetrics block={block} /> : <Summary block={block} />}
      </div>

      {hasIn && <Handle type="target" position={Position.Left} id="in" style={{ top: PORT_Y }} />}
      {hasOut && block.kind !== "router" && (
        <Handle type="source" position={Position.Right} id="out" style={{ top: PORT_Y }} />
      )}
      {block.kind === "router" && (
        <>
          <Handle type="source" position={Position.Right} id="outT" style={{ top: PORT_Y }} />
          <Handle type="source" position={Position.Right} id="outF" style={{ top: NODE_H - 12 }} />
          <span
            className="pointer-events-none absolute right-2 font-mono text-13 leading-4 text-faint"
            style={{ top: PORT_Y - 8 }}
          >
            {t("node.true")}
          </span>
          <span
            className="pointer-events-none absolute right-2 font-mono text-13 leading-4 text-faint"
            style={{ top: NODE_H - 20 }}
          >
            {t("node.false")}
          </span>
        </>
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
      {block.kind === "processor" && (
        <Handle
          type="target"
          position={Position.Bottom}
          id="res"
          isConnectable={false}
          className="!pointer-events-none !opacity-0"
        />
      )}
    </div>
  );
});

/** Live counts for one block; each reads only the fields it shows. */
function LiveMetrics({ block }: { block: Block }) {
  switch (block.kind) {
    case "processor":
      return <ProcessorMetrics id={block.id} />;
    case "queue":
      return <QueueMetrics id={block.id} />;
    case "resourcePool":
      return <PoolMetrics id={block.id} />;
    default:
      return <PassedMetric id={block.id} />;
  }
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

function PassedMetric({ id }: { id: string }) {
  const n = useBlockLive(id, (b) => b.entered) ?? 0;
  return <span>{t("node.passed", { n })}</span>;
}

function Summary({ block }: { block: Block }) {
  const text = summary(block);
  return (
    <span className="truncate text-faint" title={text}>
      {text}
    </span>
  );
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

export function summary(block: Block): string {
  switch (block.kind) {
    case "source":
      return block.arrivals.mode === "rate"
        ? t("node.perHour", { n: block.arrivals.perHour })
        : t("node.every", {
            dist: formatDistribution(block.arrivals.time),
            unit: block.arrivals.time.unit,
          });
    case "processor":
    case "delay":
      return t("node.dist", {
        dist: formatDistribution(block.duration),
        unit: block.duration.unit,
      });
    case "queue":
    case "storage":
      return block.capacity.kind === "unbounded"
        ? t("node.capacityInf")
        : t("node.capacity", { n: block.capacity.value });
    case "resourcePool":
      return t("node.units", { n: block.capacity });
    case "router":
      return t("node.router", {
        t: Math.round(block.probabilityTrue * 100),
        f: Math.round((1 - block.probabilityTrue) * 100),
      });
    case "batch":
      return t("node.batch", { n: block.size });
    case "split":
      return t("node.split", { n: block.copies });
    case "transportLink":
      return t("node.speed", { n: block.speed });
    case "sink":
      return t("node.sink");
  }
}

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
      frameClassName="nodrag"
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
