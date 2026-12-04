import { Button, Field, Icon, ScrollArea, Section, Select } from "@torvel/ui";
import type { DynamicsDocument, SdModel } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { NumberField, parseEquation, TextField, useApply } from "./fields.tsx";
import { type SdKind, sameName, sdNodeId } from "./graph.ts";
import { LookupsSection } from "./LookupsSection.tsx";
import { renameSdVariable, setFlowEnds, updateVariable, type VariablePatch } from "./ops.ts";
import { useDynamics } from "./store.ts";

type Variable = { kind: SdKind; v: { name: string; units?: string | undefined } };

function findVariable(sd: SdModel, id: string | null): Variable | null {
  if (id === null) return null;
  const by = <T extends { name: string }>(list: readonly T[]) =>
    list.find((v) => sdNodeId(v.name) === id);
  const stock = by(sd.stocks);
  if (stock) return { kind: "stock", v: stock };
  const flow = by(sd.flows);
  if (flow) return { kind: "flow", v: flow };
  const aux = by(sd.auxes);
  if (aux) return { kind: "aux", v: aux };
  const parameter = by(sd.parameters);
  return parameter ? { kind: "parameter", v: parameter } : null;
}

const NONE = "__none";

/** The selected variable's definition, or the model's time settings and lookups. */
export function SdPanel({ doc, sd }: { doc: DynamicsDocument; sd: SdModel }) {
  const selected = useDynamics((s) => s.selected);
  const found = findVariable(sd, selected);
  return (
    <aside
      className="flex w-80 shrink-0 flex-col bg-surface-1 hairline-l"
      aria-label={t("dynamics.panel")}
      data-handle="dynamics:panel"
    >
      <ScrollArea className="min-h-0 flex-1">
        {found === null ? (
          <ModelSettings sd={sd} />
        ) : (
          <VariableForm doc={doc} sd={sd} found={found} />
        )}
      </ScrollArea>
    </aside>
  );
}

function VariableForm({ doc, sd, found }: { doc: DynamicsDocument; sd: SdModel; found: Variable }) {
  const apply = useApply();
  const select = useDynamics((s) => s.select);
  const { kind, v } = found;
  const save = (patch: VariablePatch) => apply(updateVariable(sd, v.name, patch));
  const stocks = sd.stocks.map((s) => ({ value: s.name, label: s.name }));
  const ends = {
    from: sd.stocks.find((s) => s.outflows.some((f) => sameName(f, v.name)))?.name ?? null,
    to: sd.stocks.find((s) => s.inflows.some((f) => sameName(f, v.name)))?.name ?? null,
  };
  const endItems = [{ value: NONE, label: t("dynamics.outside") }, ...stocks];
  return (
    <Section title={v.name} data-handle="dynamics:variable">
      <TextField
        label={t("dynamics.field.name")}
        value={v.name}
        mono
        onCommit={(name) =>
          void apply(renameSdVariable(doc, v.name, name)).then(() => select(sdNodeId(name)))
        }
      />
      {kind === "stock" && "initial" in v && (
        <TextField
          label={t("dynamics.field.initial")}
          value={String(v.initial)}
          mono
          onCommit={(x) => void save({ initial: parseEquation(x) })}
        />
      )}
      {(kind === "flow" || kind === "aux") && "equation" in v && (
        <TextField
          label={t("dynamics.field.equation")}
          value={String(v.equation)}
          mono
          onCommit={(x) => void save({ equation: parseEquation(x) })}
        />
      )}
      {kind === "parameter" && "value" in v && typeof v.value === "number" && (
        <NumberField
          label={t("dynamics.field.value")}
          value={v.value}
          onCommit={(value) => void save({ value })}
        />
      )}
      <TextField
        label={t("dynamics.field.units")}
        value={v.units ?? ""}
        onCommit={(units) => void save({ units })}
      />
      {kind === "flow" && (
        <>
          <Field label={t("dynamics.field.from")}>
            <Select
              aria-label={t("dynamics.field.from")}
              value={ends.from ?? NONE}
              items={endItems}
              onValueChange={(from) =>
                void apply(setFlowEnds(sd, v.name, { ...ends, from: from === NONE ? null : from }))
              }
            />
          </Field>
          <Field label={t("dynamics.field.to")}>
            <Select
              aria-label={t("dynamics.field.to")}
              value={ends.to ?? NONE}
              items={endItems}
              onValueChange={(to) =>
                void apply(setFlowEnds(sd, v.name, { ...ends, to: to === NONE ? null : to }))
              }
            />
          </Field>
        </>
      )}
      <Button
        variant="ghost"
        size="sm"
        data-handle="dynamics:delete"
        onClick={() =>
          void apply([{ op: "sd", edit: { op: "remove_sd_variable", name: v.name } }]).then(() =>
            select(null),
          )
        }
      >
        <Icon name="trash" size={12} />
        {t("dynamics.delete")}
      </Button>
    </Section>
  );
}

function ModelSettings({ sd }: { sd: SdModel }) {
  const apply = useApply();
  const time = (patch: Partial<SdModel["time"]>) =>
    apply([
      { op: "sd", edit: { op: "set_sd_time", time: { ...sd.time, ...patch }, method: sd.method } },
    ]);
  return (
    <>
      <Section title={t("dynamics.time")} data-handle="dynamics:time">
        <NumberField
          label={t("dynamics.field.stop")}
          value={sd.time.stop}
          onCommit={(stop) => void time({ stop })}
        />
        <NumberField
          label={t("dynamics.field.dt")}
          value={sd.time.dt}
          min={0}
          onCommit={(dt) => void time({ dt })}
        />
        <TextField
          label={t("dynamics.field.timeUnits")}
          value={sd.time.units}
          onCommit={(units) => void time({ units })}
        />
        <Field label={t("dynamics.field.method")}>
          <Select
            aria-label={t("dynamics.field.method")}
            value={sd.method}
            items={[
              { value: "euler", label: t("dynamics.method.euler") },
              { value: "rk4", label: t("dynamics.method.rk4") },
            ]}
            onValueChange={(method) =>
              void apply([{ op: "sd", edit: { op: "set_sd_time", time: sd.time, method } }])
            }
          />
        </Field>
      </Section>
      <LookupsSection sd={sd} />
    </>
  );
}
