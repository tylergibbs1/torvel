import { Field, Input, NumberInput, useFieldControl, useToast } from "@torvel/ui";
import { useEffect, useState } from "react";
import { type ConditionRead, formatCondition, readCondition } from "../../data/distribution.ts";
import type { AgentType, DynamicsOpInput } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import { shortError } from "../properties/fields.tsx";
import { applyDynamics } from "./store.ts";
import { recordDynamicsStep } from "./undo.ts";

/** Sends one gesture's ops, and says so in a toast when the server refuses them. */
export function useApply(): (ops: readonly DynamicsOpInput[] | null) => Promise<void> {
  const toast = useToast();
  const store = useModelStore();
  return async (ops) => {
    if (ops === null || ops.length === 0) return;
    try {
      const revision = await applyDynamics(ops);
      if (revision !== null) recordDynamicsStep(store, revision);
    } catch (e) {
      toast({
        title: t("dynamics.applyFailed"),
        description: e instanceof Error ? e.message : String(e),
      });
    }
  };
}

/** A text field that commits on Enter or leaving it, and drops the draft on Escape. */
export function TextField({
  label,
  value,
  onCommit,
  mono = false,
}: {
  label: string;
  value: string;
  onCommit: (next: string) => void;
  mono?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== "" && draft !== value) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Field label={label}>
      <Input
        mono={mono}
        spellCheck={false}
        autoComplete="off"
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
      />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  onCommit,
  min,
  integer = false,
}: {
  label: string;
  value: number;
  onCommit: (next: number) => void;
  min?: number;
  integer?: boolean;
}) {
  return (
    <Field label={label}>
      <NumberInput
        value={value}
        onChange={(next) => {
          if (next !== value) onCommit(next);
        }}
        {...(min === undefined ? {} : { min })}
        integer={integer}
      />
    </Field>
  );
}

/** An equation is a number when it reads as one, otherwise XMILE text. */
export const parseEquation = (text: string): string | number => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) ? n : text;
};

type Comparisons = Extract<ConditionRead, { ok: true }>["value"];

/** A parsed condition checked against the agent type: every variable and state it names exists. */
export function checkCondition(
  text: string,
  agentType: AgentType,
  optional: boolean,
): ConditionRead {
  if (optional && text.trim() === "") return { ok: true, value: [] };
  const read = readCondition(text);
  if (!read.ok) return read;
  for (const { quantity: q } of read.value) {
    const variable =
      q.kind === "variable" ? q.name : q.kind === "similarNeighbors" ? q.variable : null;
    if (variable !== null && !(variable in agentType.variables))
      return {
        ok: false,
        error: {
          message: t("dynamics.unknownVariable", { name: variable, type: agentType.name }),
          at: 0,
        },
      };
    if (q.kind === "neighbors" && q.state !== undefined && !agentType.states.includes(q.state))
      return {
        ok: false,
        error: {
          message: t("dynamics.unknownState", { name: q.state, type: agentType.name }),
          at: 0,
        },
      };
  }
  return read;
}

/**
 * A statechart condition typed as text (`infected > 0 and neighbors(Sick) >= 2`), read by the
 * model's one expression parser. An invalid draft stays with its reason in the helper line and
 * never reaches the model; Enter or blur commits a valid one, Escape restores the stored one.
 */
export function ConditionField(props: {
  label: string;
  hint: string;
  agentType: AgentType;
  value: Comparisons;
  optional?: boolean;
  onCommit: (next: Comparisons) => void;
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      <ConditionInput {...props} />
    </Field>
  );
}

function ConditionInput({
  label,
  agentType,
  value,
  optional = false,
  onCommit,
}: {
  label: string;
  agentType: AgentType;
  value: Comparisons;
  optional?: boolean;
  onCommit: (next: Comparisons) => void;
}) {
  const committed = formatCondition(value);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? committed;
  const read = checkCondition(text, agentType, optional);
  const report = useFieldControl()?.report;
  useEffect(() => {
    if (!read.ok) report?.({ kind: "invalid", ...shortError(read.error.message) });
    else report?.({ kind: draft !== null && draft !== committed ? "draft" : "idle" });
  });
  useEffect(() => () => report?.({ kind: "idle" }), [report]);
  const commit = () => {
    if (draft === null || !read.ok) return;
    if (draft !== committed) onCommit(read.value);
    setDraft(null);
  };
  return (
    <Input
      mono
      aria-label={label}
      aria-invalid={!read.ok}
      spellCheck={false}
      autoComplete="off"
      value={text}
      data-handle="dynamics:condition"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}
