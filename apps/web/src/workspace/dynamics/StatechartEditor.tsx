import { Button, FloatingDock, Icon, Select } from "@torvel/ui";
import { useMemo, useRef } from "react";
import type { AbmModel, DynamicsDocument } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { ReadOnlyScope } from "../ReadOnlyScope.tsx";
import { DiagramCanvas } from "./DiagramCanvas.tsx";
import { useApply } from "./fields.tsx";
import { statechartGraph, stateKey, stateNodeId } from "./graph.ts";
import { type StateFlowNode, StateShape, TransitionEdge } from "./nodes.tsx";
import { addState, addTransition, clearSpot } from "./ops.ts";
import { StatechartPanel } from "./StatechartPanel.tsx";
import { useDynamics } from "./store.ts";

const nodeTypes = { state: StateShape };
const edgeTypes = { transition: TransitionEdge };

/** One agent type's statechart: states, and transitions labelled with what fires them. */
export function StatechartEditor({ doc, abm }: { doc: DynamicsDocument; abm: AbmModel }) {
  const apply = useApply();
  const selected = useDynamics((s) => s.selected);
  const select = useDynamics((s) => s.select);
  const chosen = useDynamics((s) => s.agentType);
  const show = useDynamics((s) => s.showAgentType);
  const agentType = abm.agentTypes.find((a) => a.name === chosen) ?? abm.agentTypes[0];
  const centre = useRef<(() => { x: number; y: number }) | null>(null);
  const graph = useMemo(
    () => (agentType ? statechartGraph(agentType, doc.diagram) : { nodes: [], edges: [] }),
    [agentType, doc.diagram],
  );
  const nodes = useMemo<StateFlowNode[]>(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: "state",
        position: n.position,
        data: { node: n },
      })),
    [graph],
  );
  const edges = useMemo(
    () =>
      graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: "transition",
        data: { trigger: e.trigger },
      })),
    [graph],
  );
  const stateOf = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.state])), [graph]);
  if (agentType === undefined) return null;
  return (
    <div className="flex h-full min-h-0">
      <div className="relative min-w-0 flex-1">
        <DiagramCanvas
          label={t("dynamics.statechart", { type: agentType.name })}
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
                const state = stateOf.get(id);
                return state === undefined
                  ? []
                  : [
                      {
                        op: "move_node" as const,
                        diagram: "statechart" as const,
                        key: stateKey(agentType.name, state),
                        ...p,
                      },
                    ];
              }),
            )
          }
          onConnect={(source, target) => {
            const from = stateOf.get(source);
            const to = stateOf.get(target);
            if (from !== undefined && to !== undefined)
              void apply(addTransition(agentType, from, to));
          }}
        >
          <div className="absolute inset-x-0 bottom-3 flex justify-center">
            <FloatingDock label={t("dynamics.addLabel")}>
              {abm.agentTypes.length > 1 && (
                <Select
                  aria-label={t("dynamics.agentType")}
                  value={agentType.name}
                  items={abm.agentTypes.map((a) => ({ value: a.name, label: a.name }))}
                  onValueChange={show}
                />
              )}
              <Button
                size="sm"
                variant="ghost"
                data-handle="dynamics:add:state"
                onClick={() => {
                  const at = clearSpot(
                    centre.current?.() ?? { x: 40, y: 40 },
                    graph.nodes.map((n) => n.position),
                  );
                  const added = addState(agentType, at);
                  void apply(added.ops).then(() =>
                    select(stateNodeId(agentType.name, added.state)),
                  );
                }}
              >
                <Icon name="plus" size={12} />
                {t("dynamics.add.state")}
              </Button>
            </FloatingDock>
          </div>
        </DiagramCanvas>
      </div>
      <ReadOnlyScope handle="statechart">
        <StatechartPanel abm={abm} agentType={agentType} />
      </ReadOnlyScope>
    </div>
  );
}
