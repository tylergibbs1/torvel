import type { ViewerParameter } from "@torvel/contracts";
import {
  Button,
  Field,
  FieldPair,
  Icon,
  IconButton,
  Input,
  NumberInput,
  Popover,
  PopoverTitle,
  Pressable,
  SwapLabel,
  Switch,
} from "@torvel/ui";
import { useId, useState } from "react";
import type { Block, BlockKind, BlockOfKind, ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useModel, useModelStore } from "../../state/model-store.ts";
import type { NumberRange } from "../properties/controls.tsx";
import type { FormField } from "../properties/forms.tsx";
import {
  allowInViewer,
  reloadViewerRules,
  stopAllowingInViewer,
  useViewerRules,
} from "./rules-store.ts";
import { type ViewerTarget, viewerTarget } from "./viewer-target.ts";

/**
 * A Properties row's Allow in Viewer control, beside its source. Not allowed: an icon revealed
 * while the row is hovered or focused. Allowed: a chip with the bounds that always shows. Its
 * popover sets the label and bounds, or stops allowing it; each change is one undo step. Rows a
 * viewer could not change (not one plain number) get nothing.
 */
export function AllowInViewer<K extends BlockKind>({
  field,
  block,
  doc,
  editable,
}: {
  field: FormField<K>;
  block: BlockOfKind<K>;
  doc: ModelDocument;
  editable: boolean;
}) {
  const load = useViewerRules();
  const owner = useModel((s) => s.access.kind === "edit");
  const handle = `props:${block.kind}.${field.id}:viewer`;
  // Read-only, What-if parameters shows what a viewer may change; the row says nothing more.
  if (load.kind === "loading" || !owner) return null;
  if (load.kind === "failed") {
    return editable ? (
      <IconButton
        size="sm"
        data-reveal
        data-handle={handle}
        label={t("viewer.allow.add")}
        icon={<Icon name="parameters" />}
        className="text-faint"
        disabledReason={t("viewer.allow.unreadable", { reason: load.message })}
        onClick={() => void reloadViewerRules()}
      />
    ) : null;
  }
  const target = viewerTarget(field, block, doc, load.project);
  if (target === null) return null;
  const rule = load.project.viewerParameters?.find(
    (p) => p.objectId === target.objectId && p.path.join(".") === target.path.join("."),
  );
  const bounds = rule && { min: rule.range.min, max: rule.range.max };
  if (!editable) {
    return bounds ? (
      <span className="text-12 leading-4 text-muted-foreground" data-handle={handle}>
        {t("viewer.allow.chip", bounds)}
      </span>
    ) : null;
  }
  return (
    <AllowPopover
      handle={handle}
      block={block}
      fieldLabel={field.label()}
      target={target}
      rule={rule}
    />
  );
}

interface Draft {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}

type Submit =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "failed"; readonly message: string };

const IDLE: Submit = { kind: "idle" };

/** A fresh range around the value now, inside what the row accepts. */
function freshDraft(label: string, target: ViewerTarget): Draft {
  const { value, accepts } = target;
  const low = Math.min(accepts.min ?? 0, value);
  const high = Math.min(accepts.max ?? Number.POSITIVE_INFINITY, Math.max(value * 2, value + 1));
  return { label, min: low, max: high, integer: accepts.integer };
}

const draftOf = (rule: ViewerParameter): Draft => ({
  label: rule.label,
  min: rule.range.min,
  max: rule.range.max,
  integer: rule.range.integer,
});

/** Why the draft cannot be saved, or null. The bounds' own limits are the inputs' to say. */
function problem(d: Draft): string | null {
  if (d.label.trim() === "") return t("viewer.allow.needsLabel");
  if (d.min > d.max) return t("viewer.allow.minAboveMax");
  if (d.integer && !(Number.isInteger(d.min) && Number.isInteger(d.max)))
    return t("viewer.allow.wholeBounds");
  return null;
}

/** A viewer parameter id for a new rule: the object and field, as a slug. */
function idFor(target: ViewerTarget): string {
  const slug = `${target.objectId}_${target.path.join("_")}`
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .slice(0, 64);
  return /^[a-z]/.test(slug) ? slug : `p_${slug}`.slice(0, 64);
}

function AllowPopover({
  handle,
  block,
  fieldLabel,
  target,
  rule,
}: {
  handle: string;
  block: Block;
  fieldLabel: string;
  target: ViewerTarget;
  rule: ViewerParameter | undefined;
}) {
  const store = useModelStore();
  const [open, setOpen] = useState(false);
  const fresh = () => (rule ? draftOf(rule) : freshDraft(`${block.name}: ${fieldLabel}`, target));
  const [draft, setDraft] = useState<Draft>(fresh);
  const [submit, setSubmit] = useState<Submit>(IDLE);
  const formId = useId();
  const blocked = problem(draft);
  const busy = submit.kind === "busy" ? t("viewer.allow.busy") : undefined;

  const run = async (call: () => Promise<string | null>) => {
    setSubmit({ kind: "busy" });
    const refused = await call();
    if (refused === null) {
      setSubmit(IDLE);
      setOpen(false);
    } else setSubmit({ kind: "failed", message: refused });
  };
  const save = () =>
    run(() =>
      allowInViewer(store, {
        id: rule?.id ?? idFor(target),
        label: draft.label.trim(),
        ...(rule?.description === undefined ? {} : { description: rule.description }),
        objectId: target.objectId,
        path: [...target.path],
        range: { kind: "number", min: draft.min, max: draft.max, integer: draft.integer },
        ...(rule?.scenarios === undefined ? {} : { scenarios: rule.scenarios }),
      }),
    );
  const stop = (r: ViewerParameter) => run(() => stopAllowingInViewer(store, r.id, r.label));

  const trigger = rule ? (
    <Pressable
      variant="chip"
      data-handle={handle}
      aria-label={t("viewer.allow.chipLabel", { min: rule.range.min, max: rule.range.max })}
      className="gap-0.5 py-0 leading-5"
    >
      {t("viewer.allow.chip", { min: rule.range.min, max: rule.range.max })}
    </Pressable>
  ) : (
    <IconButton
      size="sm"
      data-reveal
      data-handle={handle}
      label={t("viewer.allow.add")}
      icon={<Icon name="parameters" />}
      className="text-faint"
    />
  );
  const accepts: NumberRange = target.accepts;
  const bound = {
    min: accepts.min ?? Number.NEGATIVE_INFINITY,
    max: accepts.max ?? Number.POSITIVE_INFINITY,
    integer: draft.integer,
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setDraft(fresh());
          setSubmit(IDLE);
        }
        setOpen(o);
      }}
      align="end"
      side="bottom"
      className="flex w-72 flex-col gap-2 p-3"
      trigger={trigger}
      {...(rule ? {} : { tooltip: t("viewer.allow.add") })}
    >
      <PopoverTitle className="text-13 font-medium text-fg">{t("viewer.allow.title")}</PopoverTitle>
      <p className="text-12 text-muted-foreground">{t("viewer.allow.description")}</p>
      <form
        id={formId}
        className="flex flex-col gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked === null && busy === undefined) void save();
        }}
      >
        <Field label={t("viewer.allow.label")}>
          <Input
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.currentTarget.value })}
            data-handle={`${handle}:label`}
          />
        </Field>
        <FieldPair>
          <Field label={t("viewer.allow.min")}>
            <NumberInput
              aria-label={t("viewer.allow.min")}
              data-handle={`${handle}:min`}
              value={draft.min}
              {...bound}
              onChange={(min) => setDraft({ ...draft, min })}
            />
          </Field>
          <Field label={t("viewer.allow.max")}>
            <NumberInput
              aria-label={t("viewer.allow.max")}
              data-handle={`${handle}:max`}
              value={draft.max}
              {...bound}
              onChange={(max) => setDraft({ ...draft, max })}
            />
          </Field>
        </FieldPair>
        {!accepts.integer && (
          <span className="flex h-7 items-center justify-between text-13 text-fg">
            {t("viewer.allow.whole")}
            <Switch
              aria-label={t("viewer.allow.whole")}
              data-handle={`${handle}:whole`}
              checked={draft.integer}
              onCheckedChange={(integer) => setDraft({ ...draft, integer })}
            />
          </span>
        )}
        <p className="text-12 text-faint">
          {rule?.scenarios
            ? t("viewer.allow.someScenarios", { scenarios: rule.scenarios.join(", ") })
            : t("viewer.allow.everyScenario")}
        </p>
        {blocked !== null && (
          <p className="text-12 text-danger" role="status" data-handle={`${handle}:problem`}>
            {blocked}
          </p>
        )}
        {submit.kind === "failed" && (
          <p className="text-12 text-danger" role="alert" data-handle={`${handle}:refused`}>
            {submit.message}
          </p>
        )}
      </form>
      <div className="flex items-center gap-2 pt-1">
        {rule && (
          <Button
            size="sm"
            data-handle={`${handle}:stop`}
            disabledReason={busy}
            onClick={() => void stop(rule)}
          >
            {t("viewer.allow.stop")}
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          type="submit"
          form={formId}
          className="ml-auto"
          data-handle={`${handle}:save`}
          disabledReason={busy ?? blocked ?? undefined}
        >
          <SwapLabel
            labels={{ allow: t("viewer.allow.allow"), update: t("viewer.allow.update") }}
            show={rule ? "update" : "allow"}
          />
        </Button>
      </div>
    </Popover>
  );
}
