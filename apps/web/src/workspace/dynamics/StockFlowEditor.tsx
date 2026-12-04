import { Button, FloatingDock, Icon } from "@torvel/ui";
import { useMemo, useRef } from "react";
import type { DynamicsDocument, SdModel } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { ReadOnlyScope } from "../ReadOnlyScope.tsx";
import { DiagramCanvas } from "./DiagramCanvas.tsx";
import { useApply } from "./fields.tsx";
import { type SdKind, sdNodeId, stockFlowGraph } from "./graph.ts";
import { LinkEdge, PipeEdge, type SdFlowNode, SdShape } from "./nodes.tsx";
import { addSdVariable, clearSpot, connectPipe } from "./ops.ts";
import { SdPanel } from "./SdPanel.tsx";
import { useDynamics } from "./store.ts";

const nodeTypes = { sd: SdShape };
const edgeTypes = { pipe: PipeEdge, link: LinkEdge };

const ADD: readonly { kind: SdKind; label: () => string }[] = [
  { kind: "stock", label: () => t("dynamics.add.stock") },
  { kind: "flow", label: () => t("dynamics.add.flow") },
  { kind: "aux", label: () => t("dynamics.add.aux") },
  { kind: "parameter", label: () => t("dynamics.add.parameter") },
];

/** Stocks, flows with their valves, auxiliaries and parameters, with links drawn from equations. */
export function StockFlowEditor({ doc, sd }: { doc: DynamicsDocument; sd: SdModel }) {
  const apply = useApply();
  const selected = useDynamics((s) => s.selected);
  const select = useDynamics((s) => s.select);
  const centre = useRef<(() => { x: number; y: number }) | null>(null);
  const graph = useMemo(() => stockFlowGraph(sd, doc.diagram), [sd, doc.diagram]);
  const nodes = useMemo<SdFlowNode[]>(
    () =>
      graph.nodes.map((n) => ({ id: n.id, type: "sd", position: n.position, data: { node: n } })),
    [graph],
  );
  const edges = useMemo(
    () => graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: e.kind })),
    [graph],
  );
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.name])), [graph]);
  return (
    <div className="flex h-full min-h-0">
      <div className="relative min-w-0 flex-1">
        <DiagramCanvas
          label={t("dynamics.stockFlow")}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          selected={selected}
          onSelect={select}
          centre={centre}
          onMoved={(moves) =>
            apply(
              [...moves].flatMap(([id, p]) => {
                const key = byId.get(id);
                return key === undefined
                  ? []
                  : [{ op: "move_node" as const, diagram: "stockFlow" as const, key, ...p }];
              }),
            )
          }
          onConnect={(source, target) => {
            const from = byId.get(source);
            const to = byId.get(target);
            if (from !== undefined && to !== undefined) void apply(connectPipe(sd, from, to));
          }}
        >
          <div className="absolute inset-x-0 bottom-3 flex justify-center">
            <FloatingDock label={t("dynamics.addLabel")}>
              {ADD.map((a) => (
                <Button
                  key={a.kind}
                  size="sm"
                  variant="ghost"
                  data-handle={`dynamics:add:${a.kind}`}
                  onClick={() => {
                    const at = clearSpot(
                      centre.current?.() ?? { x: 40, y: 40 },
                      graph.nodes.map((n) => n.position),
                    );
                    const added = addSdVariable(sd, a.kind, at);
                    void apply(added.ops).then(() => select(sdNodeId(added.name)));
                  }}
                >
                  <Icon name="plus" size={12} />
                  {a.label()}
                </Button>
              ))}
            </FloatingDock>
          </div>
        </DiagramCanvas>
      </div>
      <ReadOnlyScope handle="sd">
        <SdPanel doc={doc} sd={sd} />
      </ReadOnlyScope>
    </div>
  );
}
