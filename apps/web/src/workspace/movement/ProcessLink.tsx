import { Field, Select } from "@torvel/ui";
import { useEffect } from "react";
import { t } from "../../locales/t.ts";
import { useModel } from "../../state/model-store.ts";
import { useApply } from "../dynamics/fields.tsx";
import { followDynamics, useDynamics } from "../dynamics/store.ts";
import { type LinkSlot, linkedTo, linkTargets, withLink } from "./links.ts";

const NONE = "";

/** The process object `slot` links to now, or null (also while the links load or offline). */
export function useLinked(slot: LinkSlot): string | null {
  useEffect(() => followDynamics(), []);
  const load = useDynamics((s) => s.load);
  return load.kind === "ready" ? linkedTo(load.state.document.model.couplings, slot) : null;
}

/**
 * One row that links a drawn item to the process model for hybrid runs: the coupling is kept
 * in the project's dynamics (dynamics.apply set_couplings), one undo step per change.
 */
export function ProcessLink({ slot, label }: { slot: LinkSlot; label: string }) {
  useEffect(() => followDynamics(), []);
  const load = useDynamics((s) => s.load);
  const doc = useModel((s) => s.history.present);
  const apply = useApply();
  const targets = linkTargets(doc, slot);
  const couplings = load.kind === "ready" ? load.state.document.model.couplings : [];
  const reason =
    load.kind === "offline"
      ? t("movement.link.offline")
      : load.kind === "loading"
        ? t("movement.link.loading")
        : load.kind === "failed"
          ? load.message
          : targets.length === 0
            ? t(`movement.link.noTarget.${slot.kind}`)
            : null;
  return (
    <Field
      label={label}
      hint={t(`movement.link.help.${slot.kind}`)}
      {...(reason === null ? {} : { state: { kind: "disabled" as const, reason } })}
    >
      <Select
        aria-label={label}
        value={linkedTo(couplings, slot) ?? NONE}
        onValueChange={(to) =>
          void apply([
            { op: "set_couplings", couplings: withLink(couplings, slot, to === NONE ? null : to) },
          ])
        }
        items={[{ value: NONE, label: t("movement.link.none") }, ...targets]}
        placeholder={t("movement.link.missing")}
        data-handle={`movement:link-${slot.kind}`}
      />
    </Field>
  );
}
