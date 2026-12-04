import { Button, Field, Icon, ScrollArea, Section, Select } from "@torvel/ui";
import type { AbmModel, AgentType } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { ConditionField, NumberField, TextField, useApply } from "./fields.tsx";
import { stateNodeId, type Trigger, transitionId } from "./graph.ts";
import {
  defaultTrigger,
  populationLabel,
  removeState,
  removeTransition,
  setPopulation,
  setTrigger,
} from "./ops.ts";
import { useDynamics } from "./store.ts";

const KINDS: readonly Trigger["kind"][] = ["timeout", "rate", "condition", "message"];
const KIND_LABEL: Readonly<Record<Trigger["kind"], () => string>> = {
  timeout: () => t("dynamics.trigger.timeout"),
  rate: () => t("dynamics.trigger.rate"),
  condition: () => t("dynamics.trigger.condition"),
  message: () => t("dynamics.trigger.message"),
};

/** The selected state or transition, and the populations: how many agents of each type start. */
export function StatechartPanel({ abm, agentType }: { abm: AbmModel; agentType: AgentType }) {
  const selected = useDynamics((s) => s.selected);
  const index = agentType.transitions.findIndex(
    (_, i) => transitionId(agentType.name, i) === selected,
  );
  const state = agentType.states.find((s) => stateNodeId(agentType.name, s) === selected);
  return (
    <aside
      className="flex w-80 shrink-0 flex-col bg-surface-1 hairline-l"
      aria-label={t("dynamics.panel")}
      data-handle="dynamics:panel"
    >
      <ScrollArea className="min-h-0 flex-1">
        {index >= 0 && <TransitionForm agentType={agentType} index={index} />}
        {state !== undefined && <StateForm agentType={agentType} state={state} />}
        <Populations abm={abm} />
      </ScrollArea>
    </aside>
  );
}

function TransitionForm({ agentType, index }: { agentType: AgentType; index: number }) {
  const apply = useApply();
  const select = useDynamics((s) => s.select);
  const transition = agentType.transitions[index];
  if (transition === undefined) return null;
  const trigger = transition.trigger;
  const save = (next: Trigger) => void apply(setTrigger(agentType, index, next));
  return (
    <Section
      title={t("dynamics.transition", {
        from: transition.from,
        to: transition.to ?? transition.from,
      })}
      data-handle="dynamics:transition"
    >
      <Field label={t("dynamics.field.trigger")}>
        <Select
          aria-label={t("dynamics.field.trigger")}
          value={trigger.kind}
          items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k]() }))}
          onValueChange={(kind) => {
            if (kind !== trigger.kind) save(defaultTrigger(kind, agentType));
          }}
        />
      </Field>
      {trigger.kind === "timeout" && (
        <NumberField
          label={t("dynamics.field.after")}
          value={trigger.after}
          min={0}
          onCommit={(after) => save({ ...trigger, after })}
        />
      )}
      {trigger.kind === "rate" && (
        <NumberField
          label={t("dynamics.field.rate")}
          value={trigger.rate}
          min={0}
          onCommit={(rate) => save({ ...trigger, rate })}
        />
      )}
      {trigger.kind === "message" && (
        <TextField
          label={t("dynamics.field.message")}
          value={trigger.message}
          mono
          onCommit={(message) => save({ ...trigger, message })}
        />
      )}
      {trigger.kind === "condition" ? (
        <ConditionField
          label={t("dynamics.field.condition")}
          hint={t("dynamics.conditionHint")}
          agentType={agentType}
          value={trigger.when}
          onCommit={(when) => when.length > 0 && save({ ...trigger, when: [...when] })}
        />
      ) : (
        <ConditionField
          label={t("dynamics.field.guard")}
          hint={t("dynamics.guardHint")}
          agentType={agentType}
          value={trigger.guard ?? []}
          optional
          onCommit={(guard) => {
            const { guard: _, ...rest } = trigger;
            save(guard.length === 0 ? rest : { ...rest, guard: [...guard] });
          }}
        />
      )}
      <Button
        variant="ghost"
        size="sm"
        data-handle="dynamics:delete"
        onClick={() => void apply(removeTransition(agentType, index)).then(() => select(null))}
      >
        <Icon name="trash" size={12} />
        {t("dynamics.delete")}
      </Button>
    </Section>
  );
}

function StateForm({ agentType, state }: { agentType: AgentType; state: string }) {
  const apply = useApply();
  const select = useDynamics((s) => s.select);
  const removal = removeState(agentType, state);
  return (
    <Section title={state} data-handle="dynamics:state">
      <Button
        variant="ghost"
        size="sm"
        data-handle="dynamics:delete"
        disabled={removal === null}
        title={removal === null ? t("dynamics.initialStays") : undefined}
        onClick={() => void apply(removal).then(() => select(null))}
      >
        <Icon name="trash" size={12} />
        {t("dynamics.delete")}
      </Button>
    </Section>
  );
}

function Populations({ abm }: { abm: AbmModel }) {
  const apply = useApply();
  return (
    <Section title={t("dynamics.populations")} data-handle="dynamics:populations">
      {abm.populations.map((p, i) => (
        <NumberField
          // biome-ignore lint/suspicious/noArrayIndexKey: a population has no identity but its place; several may share a type.
          key={i}
          label={populationLabel(abm, p)}
          value={p.count}
          min={0}
          integer
          onCommit={(count) => void apply(setPopulation(abm, i, count))}
        />
      ))}
    </Section>
  );
}
