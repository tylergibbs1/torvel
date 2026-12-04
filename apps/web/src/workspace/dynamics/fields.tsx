import { Field, Input, NumberInput, useToast } from "@torvel/ui";
import { useState } from "react";
import type { DynamicsOpInput } from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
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
