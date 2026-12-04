import { type ConditionComparison, formatGuard } from "@torvel/model";
import { ParseError, parseExpr, SD_FUNCTIONS } from "@torvel/sd";
import { Field, Input, NumberInput, useToast } from "@torvel/ui";
import { useState } from "react";
import type { AgentType, DynamicsOpInput, SdModel } from "../../data/dynamics.ts";
import {
  type CompletionItem,
  type GuardRead,
  guardVocabulary,
  readGuard,
  type TextRead,
} from "../../data/expression.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import { ExpressionInput } from "../properties/ExpressionInput.tsx";
import { applyDynamics, recordDynamicsStep } from "./store.ts";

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
const parseEquation = (text: string): string | number => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) ? n : text;
};

type Comparisons = readonly ConditionComparison[];

const at = (text: string, name: string) => Math.max(0, text.search(new RegExp(`\\b${name}\\b`)));

/** A statechart condition checked against the agent type: every variable and state it names exists. */
export function checkCondition(text: string, agentType: AgentType, optional: boolean): GuardRead {
  if (text.trim() === "")
    return optional
      ? { ok: true, value: [] }
      : { ok: false, message: t("expr.guardEmpty"), offset: 0 };
  const read = readGuard(text);
  if (!read.ok) return read;
  for (const { quantity: q } of read.value) {
    const variable =
      q.kind === "variable" ? q.name : q.kind === "similarNeighbors" ? q.variable : null;
    if (variable !== null && !(variable in agentType.variables))
      return {
        ok: false,
        message: t("dynamics.unknownVariable", { name: variable, type: agentType.name }),
        offset: at(text, variable),
      };
    if (q.kind === "neighbors" && q.state !== undefined && !agentType.states.includes(q.state))
      return {
        ok: false,
        message: t("dynamics.unknownState", { name: q.state, type: agentType.name }),
        offset: at(text, q.state),
      };
  }
  return read;
}

/**
 * A statechart condition typed as text (`infected > 0 and neighbors(Sick) >= 2`) in the
 * expression language, read by the model's one parser, with the agent's variables and states
 * offered as you type. An invalid draft stays with its reason in the helper line and never
 * reaches the model; Enter or blur commits a valid one, Escape restores the stored one.
 */
export function ConditionField({
  label,
  hint,
  agentType,
  value,
  optional = false,
  onCommit,
}: {
  label: string;
  hint: string;
  agentType: AgentType;
  value: Comparisons;
  optional?: boolean;
  onCommit: (next: Comparisons) => void;
}) {
  const vocabulary = guardVocabulary(Object.keys(agentType.variables), agentType.states);
  return (
    <Field label={label} hint={hint}>
      <ExpressionInput
        label={label}
        value={formatGuard(value)}
        read={(text) => checkCondition(text, agentType, optional)}
        vocabulary={vocabulary}
        handle="dynamics:condition"
        onCommit={(text) => {
          const read = checkCondition(text, agentType, optional);
          if (read.ok) onCommit(read.value);
        }}
      />
    </Field>
  );
}

const SD_WORDS: readonly CompletionItem[] = [
  ...Object.keys(SD_FUNCTIONS).map((name): CompletionItem => ({ name, kind: "function" })),
  ...["TIME", "DT", "STARTTIME", "STOPTIME", "PI"].map(
    (name): CompletionItem => ({ name, kind: "keyword" }),
  ),
  ...["and", "or", "not", "if", "then", "else", "mod"].map(
    (name): CompletionItem => ({ name, kind: "keyword" }),
  ),
];

/** How an equation reads: XMILE syntax, which also takes the expression language's `!=` and `%`. */
export function readEquation(text: string): TextRead {
  try {
    parseExpr(text);
    return { ok: true };
  } catch (e) {
    if (!(e instanceof ParseError)) throw e;
    return {
      ok: false,
      message: t("dynamics.equationIssue", { detail: e.message }),
      offset: e.offset,
    };
  }
}

/**
 * A stock's initial value or a flow's or auxiliary's equation, read as you type with the model's
 * variables, lookups and builtins offered at the caret. A number stays a number.
 */
export function EquationField({
  label,
  value,
  sd,
  onCommit,
}: {
  label: string;
  value: string;
  sd: SdModel;
  onCommit: (next: string | number) => void;
}) {
  const variables = [...sd.stocks, ...sd.flows, ...sd.auxes, ...sd.parameters].map(
    (v): CompletionItem => ({ name: v.name, kind: "variable" }),
  );
  const lookups = sd.lookups.map((l): CompletionItem => ({ name: l.name, kind: "function" }));
  return (
    <Field label={label}>
      <ExpressionInput
        label={label}
        value={value}
        read={readEquation}
        vocabulary={{ words: [...variables, ...lookups, ...SD_WORDS] }}
        handle="dynamics:equation"
        onCommit={(text) => onCommit(parseEquation(text))}
      />
    </Field>
  );
}
