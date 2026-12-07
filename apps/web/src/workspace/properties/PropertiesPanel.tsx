import { isFluidOnlyObject } from "@torvel/contracts";
import {
  Field,
  FieldPair,
  type FieldState,
  Icon,
  IconButton,
  Input,
  NumberInput,
  PanelHeader,
  Pressable,
  ScrollArea,
  Section,
  StatusDot,
  showToast,
  Tooltip,
} from "@torvel/ui";
import { type ReactNode, useState } from "react";
import { travelSeconds } from "../../data/geometry.ts";
import { modelField } from "../../data/server/mapping/shared.ts";
import { source } from "../../data/source.ts";
import { isLiveStatus } from "../../data/status-sets.ts";
import {
  type Assumption,
  BLOCK_LABEL,
  type Block,
  type BlockKind,
  type BlockOfKind,
  type Duration,
  type ModelDocument,
  type RunStatus,
} from "../../data/types.ts";
import { fmt, formatDuration, trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel, useModelStore } from "../../state/model-store.ts";
import { useRunPhase } from "../../state/run-phase.ts";
import { useBlockLive, useRunStatus } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { useEditing } from "../commands.tsx";
import { parseSpaceRef } from "../layout/space/edit.ts";
import { markupKind, markupName, SpaceProperties } from "../layout/space/SpaceProperties.tsx";
import { parseRef } from "../movement/edit.ts";
import { MovementProperties } from "../movement/MovementProperties.tsx";
import { ReadOnlyScope } from "../ReadOnlyScope.tsx";
import { parseRailRef } from "../rail/geometry.ts";
import { RailProperties, railHeading } from "../rail/RailProperties.tsx";
import { runCopy } from "../run-copy.ts";
import { AllowInViewer } from "../viewer/AllowInViewer.tsx";
import { useFollowViewerRules } from "../viewer/rules-store.ts";
import { ViewerParameters } from "../viewer/ViewerParameters.tsx";
import { useWhatIf } from "../viewer/viewer-store.ts";
import { AssumptionControl } from "./fields.tsx";
import {
  applyPatch,
  type BlockUpdateCommand,
  type FormField,
  formFor,
  type SectionSpec,
  sectionOpensByDefault,
  toggleCommand,
} from "./forms.tsx";
import { SchedulesSection } from "./ScheduleEditor.tsx";

export function PropertiesPanel() {
  const selection = useUi((s) => s.selection);
  const doc = useDoc();
  const blocks = selection.map((id) => doc.blocks[id]).filter((b): b is Block => b !== undefined);
  const single = blocks.length === 1 ? blocks[0] : undefined;
  const drawn = selection.length === 1 && selection[0] ? parseRef(selection[0]) : null;
  const marked = selection.length === 1 && selection[0] ? parseSpaceRef(selection[0]) : null;
  const railed = selection.length === 1 && selection[0] ? parseRailRef(selection[0]) : null;
  const viewing = useModel((s) => s.access.kind === "view") && source.viewer !== null;
  useFollowViewerRules();

  return (
    <aside
      aria-label={t("props.title")}
      className="flex h-full min-h-0 flex-col bg-surface-1"
      data-handle="properties"
    >
      <PanelHeader
        heading={
          single ? (
            <BlockHeading key={single.id} block={single} />
          ) : drawn ? (
            <Heading
              name={
                drawn.kind === "wall" ? t("movement.wallName", { n: drawn.index + 1 }) : drawn.id
              }
              kind={t(`movement.kind.${drawn.kind}`)}
            />
          ) : marked ? (
            <Heading name={markupName(doc.space, marked)} kind={markupKind(doc.space, marked)} />
          ) : railed ? (
            <Heading {...railHeading(railed)} />
          ) : blocks.length > 1 ? (
            <Heading name={t("props.multi", { count: blocks.length })} />
          ) : (
            <ModelHeading />
          )
        }
        actions={
          <Tooltip content={t("props.close")} shortcut="Alt+Enter">
            <IconButton
              size="sm"
              label={t("props.close")}
              data-handle="properties:close"
              icon={<Icon name="close" />}
              onClick={() => {
                const ui = useUi.getState();
                ui.select([]);
                ui.dispatchPanels({ type: "setCollapsed", id: "properties", collapsed: true });
              }}
            />
          </Tooltip>
        }
        below={<LiveLine block={single ?? null} />}
      />
      <ScrollArea className="min-h-0 flex-1">
        {/* What a viewer may change stays live above the disabled rest. */}
        {viewing && !drawn && blocks.length <= 1 && (
          <ViewerParameters {...(single ? { objectId: single.id } : {})} />
        )}
        <ReadOnlyScope handle="properties">
          {single ? (
            <div className="flex flex-col" key={single.id}>
              <BlockForm block={single} doc={doc} />
              <SpaceSection block={single} doc={doc} />
            </div>
          ) : drawn ? (
            <div className="flex flex-col" key={selection[0]}>
              <MovementProperties movement={doc.movement} at={drawn} />
            </div>
          ) : marked ? (
            <div className="flex flex-col" key={selection[0]}>
              <SpaceProperties space={doc.space} at={marked} />
            </div>
          ) : railed ? (
            <div className="flex flex-col" key={selection[0]}>
              <RailProperties doc={doc} at={railed} />
            </div>
          ) : blocks.length > 1 ? (
            <MultiSelection blocks={blocks} />
          ) : (
            <ModelProperties doc={doc} />
          )}
        </ReadOnlyScope>
      </ScrollArea>
    </aside>
  );
}

/* ------------------------------------------------------------------ header */

function Heading({ name, kind }: { name: string; kind?: string }) {
  return (
    <h2 className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="min-w-0 truncate text-13 font-semibold text-fg">{name}</span>
      {kind && <span className="shrink-0 text-12 font-normal text-faint">{kind}</span>}
    </h2>
  );
}

function ModelHeading() {
  const name = useModel((s) => s.project.name);
  return <Heading name={name} kind={t("props.modelKind")} />;
}

/** Kind icon, the editable name and the kind, on the panel's one header row. */
function BlockHeading({ block }: { block: Block }) {
  const store = useModelStore();
  const edits = useEditing();
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? block.name;
  const invalid = name.trim() === "";
  const commit = () => {
    if (draft === null || invalid) return;
    if (draft.trim() !== block.name) store.getState().rename(block.id, draft.trim());
    setDraft(null);
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <BlockIcon kind={block.kind} className="text-faint" />
      {/* The hidden copy sizes the field to the name, so the kind follows it and a long name
          truncates with an ellipsis instead of scrolling. */}
      <h2 className="grid min-w-0 items-center">
        <span
          aria-hidden
          className="invisible col-start-1 row-start-1 truncate px-1 text-13 font-semibold whitespace-pre"
        >
          {name || " "}
        </span>
        <Input
          appearance="inline"
          aria-label={t("props.name")}
          aria-invalid={invalid}
          title={!edits.ok ? edits.reason : invalid ? t("props.nameRequired") : name}
          readOnly={!edits.ok}
          data-handle={`props:${block.kind}.name`}
          frameClassName="col-start-1 row-start-1 -mx-0 h-7 w-full min-w-0"
          className="w-full min-w-0 truncate px-1 text-13 font-semibold md:text-13"
          value={name}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
        />
      </h2>
      <Tooltip content={t("props.copyId", { id: block.id })} side="bottom">
        <Pressable
          variant="bare"
          data-handle="props:kind"
          className="shrink-0 rounded-sm text-12 text-faint hover:text-muted-foreground"
          onClick={() => {
            void navigator.clipboard?.writeText(block.id);
            showToast({ title: t("props.idCopied", { id: block.id }) });
          }}
        >
          {BLOCK_LABEL[block.kind]}
        </Pressable>
      </Tooltip>
    </div>
  );
}

/* ------------------------------------------------------------------ live line */

/** The run's state in words; a new RunStatus fails to compile until it has one. */
const RUN_WORD: Readonly<Record<Exclude<RunStatus, "ready">, () => string>> = {
  starting: () => t("props.live.starting"),
  running: () => t("props.live.running"),
  paused: () => t("props.live.paused"),
  completed: () => t("props.live.completed"),
  cancelled: () => t("props.live.cancelled"),
  failed: () => t("props.live.failed"),
};

/**
 * The run's word on what Properties shows, only while a run exists: live state and counts of
 * the selected block, how it ended, or why it failed. Never shown idle.
 */
function LiveLine({ block }: { block: Block | null }) {
  const status = useRunStatus();
  const phase = useRunPhase().kind;
  const access = useModel((s) => s.access.kind);
  if (status === null || status === "ready") return null;
  const live = isLiveStatus(status);
  const note = runCopy(phase).runNote(access);
  return (
    <div
      className="-mt-1 flex flex-col px-3 pb-1.5 text-12 text-muted-foreground tnum"
      data-handle="props:live"
      data-status={status}
    >
      <div className="flex h-7 min-w-0 items-center gap-1.5 whitespace-nowrap">
        {status === "failed" ? (
          <>
            <span className="text-danger">{RUN_WORD.failed()}</span>
            <Pressable
              variant="link"
              className="text-12 text-muted-foreground underline underline-offset-2"
              onClick={() => useUi.getState().setDockTab("console")}
              data-handle="props:live:console"
            >
              {t("props.live.openConsole")}
            </Pressable>
          </>
        ) : block ? (
          <BlockCounts
            id={block.id}
            live={live}
            counts={block.kind !== "sink" && !isFluidOnlyObject(block)}
          />
        ) : (
          <span>{RUN_WORD[status]()}</span>
        )}
      </div>
      {note !== null && <span className="-mt-1 block text-faint">{note}</span>}
    </div>
  );
}

/** State and counts; a Sink's counts live in its form, so its line carries the state only. */
function BlockCounts({ id, live, counts }: { id: string; live: boolean; counts: boolean }) {
  const state = useBlockLive(id, (b) => b.state);
  const contents = useBlockLive(id, (b) => b.contents) ?? 0;
  const entered = useBlockLive(id, (b) => b.entered) ?? 0;
  const unit = useBlockLive(id, (b) => b.fluid?.unit);
  const level = useBlockLive(id, (b) => b.fluid?.amount) ?? 0;
  const capacity = useBlockLive(id, (b) => b.fluid?.capacity) ?? null;
  const rate = useBlockLive(id, (b) => b.fluid?.rate) ?? 0;
  const status = useRunStatus();
  const parts: { key: string; node: ReactNode }[] = [];
  if (live && state !== undefined)
    parts.push({
      key: "state",
      node: (
        <span className="flex items-center gap-1.5 text-fg">
          <StatusDot state={state} label={t(`state.${state}`)} />
          <span aria-hidden>{t(`state.${state}`)}</span>
        </span>
      ),
    });
  else if (status !== null && status !== "ready")
    parts.push({ key: "end", node: RUN_WORD[status]() });
  if (live) {
    const fluid = fluidParts(level, capacity, rate, unit);
    for (const [i, node] of fluid.entries()) parts.push({ key: `fluid${i}`, node });
  }
  if (counts && live) parts.push({ key: "inside", node: t("props.inside", { n: contents }) });
  if (counts) parts.push({ key: "entered", node: t("props.entered", { n: entered }) });
  return parts.map((p, i) => (
    <span key={p.key} className="flex items-center gap-1.5">
      {i > 0 && (
        <span aria-hidden className="text-faint">
          ·
        </span>
      )}
      {p.node}
    </span>
  ));
}

/** A fluid object's content (of its capacity, for a tank) and the rate through it. */
function fluidParts(
  level: number,
  capacity: number | null,
  rate: number,
  unit: "L" | "kg" | undefined,
): string[] {
  if (unit === undefined) return [];
  const amount = trimmed(Math.round(level * 100) / 100);
  const held =
    capacity === null
      ? t("props.fluidAmount", { amount, unit })
      : t("props.fluidLevel", { amount, capacity: trimmed(capacity), unit });
  return [held, t("props.fluidRate", { rate: trimmed(Math.round(rate * 100) / 100), unit })];
}

/* ------------------------------------------------------------------ block form */

function useDispatch() {
  const store = useModelStore();
  return <K extends BlockKind>(c: BlockUpdateCommand<K>) =>
    store.getState().update(c.object, c.kind, c.label, (b) => applyPatch(b, c.patch));
}

/** Renders the declared form for the block's kind. No per-kind code lives here. */
function BlockForm<K extends BlockKind>({
  block,
  doc,
}: {
  block: BlockOfKind<K>;
  doc: ModelDocument;
}) {
  return formFor(block).map((section) => (
    <FormSection key={section.id} section={section} block={block} doc={doc} />
  ));
}

function FormSection<K extends BlockKind>({
  section,
  block,
  doc,
}: {
  section: SectionSpec<K>;
  block: BlockOfKind<K>;
  doc: ModelDocument;
}) {
  const dispatch = useDispatch();
  const fields = section.fields.filter((f) => f.visible(block));
  const toggle = section.toggle;
  const header = toggle
    ? {
        toggle: {
          checked: toggle.fromModel(block),
          off: toggle.off(),
          onCheckedChange: (on: boolean) => {
            const c = toggleCommand(section, on, block);
            if (c) dispatch<K>(c);
          },
          "data-handle": `props:${block.kind}.${section.id}.enabled`,
        },
      }
    : section.summary
      ? { summary: section.summary(block, doc) }
      : {};
  // A section with one field is that field: the title is its label, the header holds its action.
  const only = fields.length === 1 ? fields[0] : undefined;
  const sectionAction = only && sourceAction(only, block, doc, dispatch);
  return (
    <Section
      title={section.title()}
      defaultOpen={sectionOpensByDefault(section, block, doc)}
      data-handle={`props:${block.kind}:${section.id}`}
      {...(sectionAction ? { action: sectionAction } : {})}
      {...header}
    >
      {fields.map((f) => (
        <PropertyRow
          key={f.id}
          field={f}
          block={block}
          doc={doc}
          labelHidden={only !== undefined}
          dispatch={dispatch<K>}
        />
      ))}
    </Section>
  );
}

/**
 * The row's actions: whether viewers may change it (rows holding one plain number) and its source
 * (assumption status, for fields that have one).
 */
function sourceAction<K extends BlockKind>(
  field: FormField<K>,
  block: BlockOfKind<K>,
  doc: ModelDocument,
  dispatch: (c: BlockUpdateCommand<K>) => void,
): ReactNode {
  const editable = field.readOnlyReason(block, doc) === null;
  const viewer = field.range !== null && (
    <AllowInViewer field={field} block={block} doc={doc} editable={editable} />
  );
  const assumption = assumptionAction(field, block, editable, dispatch);
  if (!viewer) return assumption;
  return (
    <span className="flex items-center gap-1">
      {viewer}
      {assumption}
    </span>
  );
}

function assumptionAction<K extends BlockKind>(
  field: FormField<K>,
  block: BlockOfKind<K>,
  editable: boolean,
  dispatch: (c: BlockUpdateCommand<K>) => void,
): ReactNode {
  const key = field.assumption;
  if (key === undefined) return undefined;
  return (
    <AssumptionControl
      handle={`props:${block.kind}.${field.id}:assumption`}
      assumption={block.assumptions[key] ?? block.assumptions[""]}
      editable={editable}
      onChange={(next: Assumption) =>
        dispatch({
          command: "block.update",
          object: block.id,
          kind: block.kind as K,
          label: `${block.name}: ${field.label()}`,
          patch: { assumptions: { ...block.assumptions, [key]: next } } as Parameters<
            typeof applyPatch<K>
          >[1],
        })
      }
    />
  );
}

/** The only way a property becomes a row: label, control, one helper line, typed state. */
function PropertyRow<K extends BlockKind>({
  field,
  block,
  doc,
  labelHidden,
  dispatch,
}: {
  field: FormField<K>;
  block: BlockOfKind<K>;
  doc: ModelDocument;
  labelHidden: boolean;
  dispatch: (c: BlockUpdateCommand<K>) => void;
}) {
  const viewing = useModel((s) => s.access.kind === "view");
  const whatIf = useWhatIf(block.id, modelField(block.kind, field.id));
  const phase = useRunPhase().kind;
  if (viewing && whatIf !== null) {
    // Read-only, a parameter a viewer may change lives in What-if parameters; its own row only
    // says so, with the value the run going now (or the next) uses, never the project's.
    const value = runCopy(phase).inRun(whatIf) ?? "—";
    return (
      <Field
        label={field.label()}
        {...(labelHidden ? { labelHidden: true as const } : {})}
        state={{ kind: "readOnly", reason: t("viewer.params.fieldReason") }}
        data-handle={`props:${block.kind}.${field.id}:row`}
      >
        {t("viewer.params.fieldValue", { value })}
      </Field>
    );
  }
  const reason = field.readOnlyReason(block, doc);
  const state: FieldState = reason ? { kind: "readOnly", reason } : { kind: "editable" };
  const derived = field.derived(block, doc);
  const hint = field.hint(block, doc);
  const action = labelHidden ? undefined : sourceAction(field, block, doc, dispatch);
  const label = labelHidden
    ? ({ label: field.label(), labelHidden: true } as const)
    : { label: field.label(), ...(action ? { action } : {}) };
  return (
    <Field
      {...label}
      state={state}
      data-handle={`props:${block.kind}.${field.id}:row`}
      {...(derived ? { derived } : {})}
      {...(hint ? { hint } : {})}
    >
      {reason ? field.display(block, doc) : field.render(block, doc, dispatch)}
    </Field>
  );
}

function SpaceSection({ block, doc }: { block: Block; doc: ModelDocument }) {
  const store = useModelStore();
  const fp = doc.layout.footprints[block.id];
  if (!fp) return null;
  const move = (at: { x: number; y: number }) => {
    const s = store.getState();
    s.beginGesture();
    s.moveFootprintTransient(block.id, at);
    s.endGesture(`${block.name}: ${t("props.position")}`);
  };
  const bound = doc.connections.filter((c) => c.path && (c.from === block.id || c.to === block.id));
  return (
    <Section
      title={t("props.space")}
      defaultOpen={false}
      summary={t("props.positionSummary", { x: fmt(fp.x, 1), y: fmt(fp.y, 1) })}
    >
      <FieldPair>
        <Field label={t("props.x")}>
          <NumberInput
            aria-label={t("props.x")}
            data-handle={`props:${block.kind}.x`}
            value={fp.x}
            step={0.5}
            unit={t("unit.m")}
            onChange={(x) => move({ x, y: fp.y })}
          />
        </Field>
        <Field label={t("props.y")}>
          <NumberInput
            aria-label={t("props.y")}
            data-handle={`props:${block.kind}.y`}
            value={fp.y}
            step={0.5}
            unit={t("unit.m")}
            onChange={(y) => move({ x: fp.x, y })}
          />
        </Field>
      </FieldPair>
      <Field
        label={t("props.footprint")}
        state={{ kind: "readOnly", reason: t("props.footprintReason") }}
      >
        {t("props.footprintSize", { w: fmt(fp.w, 1), d: fmt(fp.d, 1) })}
      </Field>
      {bound.map((c) => {
        const path = doc.layout.paths.find((p) => p.id === c.path);
        return (
          <Field
            key={c.id}
            label={t("props.path")}
            state={{ kind: "readOnly", reason: t("props.pathReason") }}
            derived={t("props.pathTravel", {
              travel: formatDuration(travelSeconds(doc.layout, c)),
            })}
          >
            {path?.name ?? c.path}
          </Field>
        );
      })}
    </Section>
  );
}

function MultiSelection({ blocks }: { blocks: Block[] }) {
  return (
    <ul className="flex flex-col py-1">
      {blocks.map((b) => (
        <li key={b.id} className="flex h-7 items-center gap-2 px-3 text-13">
          <BlockIcon kind={b.kind} className="text-faint" />
          <span className="min-w-0 flex-1 truncate">{b.name}</span>
          <span className="shrink-0 text-12 text-faint">{BLOCK_LABEL[b.kind]}</span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ model */

const durationText = (d: Duration) => `${trimmed(d.value)} ${d.unit}`;

function ModelProperties({ doc }: { doc: ModelDocument }) {
  const project = useModel((s) => s.project);
  const scenarioId = useUi((s) => s.scenario);
  const scenario = project.scenarios.find((s) => s.id === scenarioId);
  const run = project.runSettings;
  const settings: FieldState = { kind: "readOnly", reason: t("props.runSettingsReason") };
  return (
    <div className="flex flex-col">
      <Section title={t("props.scenario")}>
        <Field
          label={t("props.active")}
          state={{ kind: "readOnly", reason: t("props.activeReason") }}
          {...(scenario && scenario.overrides.length === 0 ? { hint: t("props.noOverrides") } : {})}
        >
          {scenario?.name}
        </Field>
        {scenario?.overrides.map((o) => (
          <Field
            key={`${o.object}.${o.parameter}`}
            label={doc.blocks[o.object]?.name ?? o.object}
            state={{ kind: "readOnly", reason: t("props.overrideReason") }}
          >
            {t("props.override", {
              parameter: o.parameter,
              from: source.parameterValue(doc, o.object, o.parameter) ?? "—",
              to: o.value,
            })}
          </Field>
        ))}
      </Section>
      <Section title={t("props.runSettings")}>
        <Field label={t("props.horizon")} state={settings}>
          {durationText(run.horizon)}
        </Field>
        <Field label={t("props.warmup")} state={settings}>
          {durationText(run.warmup)}
        </Field>
        <Field label={t("props.replications")} state={settings}>
          {run.replications}
        </Field>
        <Field label={t("props.seed")} state={settings}>
          {run.seed.kind === "sequential"
            ? t("props.seedSequential", { base: run.seed.base })
            : t("props.seedExplicit", { count: run.seed.count })}
        </Field>
      </Section>
      <SchedulesSection doc={doc} />
    </div>
  );
}
