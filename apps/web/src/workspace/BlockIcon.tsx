import { Icon, type IconName, type IconSize } from "@torvel/ui";
import type { BlockKind } from "../data/types.ts";

/** Each flowchart block's glyph in the kit icon set (packages/ui/src/icon-paths.ts). */
const BLOCK_ICON: Readonly<Record<BlockKind, IconName>> = {
  source: "block-source",
  tableSource: "table",
  sink: "block-sink",
  queue: "block-queue",
  delay: "block-delay",
  processor: "block-processor",
  resourcePool: "block-resource-pool",
  router: "block-router",
  batch: "block-batch",
  split: "block-split",
  transportLink: "block-transport-link",
  storage: "block-storage",
  conveyor: "block-conveyor",
  transfer: "block-transfer",
  seize: "block-seize",
  release: "block-release",
  gate: "block-gate",
  match: "block-match",
  assemble: "block-assemble",
  unbatch: "block-unbatch",
  assign: "block-assign",
  measureStart: "block-measure-start",
  measureEnd: "block-measure-end",
  fleet: "block-fleet",
  fleetTransport: "block-fleet-transport",
  rack: "block-rack",
  pickTour: "block-pick-tour",
  crane: "block-crane",
  jib: "block-jib",
  lift: "block-lift",
  bulkSupply: "block-bulk-supply",
  tank: "block-tank",
  pipe: "block-pipe",
  valve: "block-valve",
  blender: "block-blender",
  bulkDrain: "block-bulk-drain",
  filler: "block-filler",
  discharger: "block-discharger",
  railYard: "block-rail-yard",
  train: "block-train",
  railTransport: "block-rail-transport",
};

export function BlockIcon({
  kind,
  size = 16,
  className,
}: {
  kind: BlockKind;
  size?: IconSize;
  className?: string;
}) {
  return <Icon name={BLOCK_ICON[kind]} size={size} className={className} />;
}
