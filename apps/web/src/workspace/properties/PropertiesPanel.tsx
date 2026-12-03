import {
  Field,
  Input,
  NumberInput,
  PanelHeader,
  ScrollArea,
  Section,
  StatusDot,
} from "@unbuilt/ui";
import { MousePointerClick } from "lucide-react";
import { useState } from "react";
import { travelSeconds } from "../../data/geometry.ts";
import { parameterValue } from "../../data/parameter-value.ts";
import {
  type AssumptionStatus,
  BLOCK_LABEL,
  type Block,
  type BlockKind,
  type BlockOfKind,
  type ModelDocument,
} from "../../data/types.ts";
import { fmt, formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel, useModelStore } from "../../state/model-store.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { BlockIcon } from "../BlockIcon.tsx";
import { CommandTextButton } from "../CommandButton.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { AssumptionChip } from "./fields.tsx";
import { applyPatch, type BlockUpdateCommand, formFor } from "./forms.tsx";

export function PropertiesPanel() {
  const selection = useUi((s) => s.selection);
  const doc = useDoc();
  const blocks = selection.map((id) => doc.blocks[id]).filter((b): b is Block => b !== undefined);

  return (
    <aside
      aria-label={t("props.title")}
      className="flex h-full min-h-0 flex-col bg-surface-1"
      data-handle="properties"
    >
      <PanelHeader>{t("props.title")}</PanelHeader>
      <ScrollArea className="min-h-0 flex-1">
        {blocks.length === 1 && blocks[0] ? (
          <BlockProperties key={blocks[0].id} block={blocks[0]} doc={doc} />
        ) : blocks.length > 1 ? (
          <MultiSelection blocks={blocks} />
        ) : (
          <ModelProperties doc={doc} />
        )}
      </ScrollArea>
    </aside>
  );
}

function useDispatch() {
  const store = useModelStore();
  return <K extends BlockKind>(c: BlockUpdateCommand<K>) =>
    store.getState().update(c.object, c.kind, c.label, (b) => applyPatch(b, c.patch));
}

/** The selected block's live state and counts; the only part of the panel a run re-renders. */
function LiveStrip({ id }: { id: string }) {
  const state = useBlockLive(id, (b) => b.state);
  const contents = useBlockLive(id, (b) => b.contents) ?? 0;
  const entered = useBlockLive(id, (b) => b.entered) ?? 0;
  if (state === undefined) return null;
  return (
    <div className="flex items-center gap-3 px-3 py-2 text-12 hairline-b">
      <span className="flex items-center gap-1.5">
        <StatusDot state={state} label={t(`state.${state}`)} />
        <span aria-hidden>{t(`state.${state}`)}</span>
      </span>
      <span className="font-mono text-11 text-muted-foreground tnum">
        {t("props.inside", { n: contents })}
      </span>
      <span className="font-mono text-11 text-muted-foreground tnum">
        {t("props.entered", { n: entered })}
      </span>
    </div>
  );
}

function BlockProperties({ block, doc }: { block: Block; doc: ModelDocument }) {
  const store = useModelStore();
  const [name, setName] = useState(block.name);
  const commands = useCommands();

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5 px-3 pt-3 pb-3 hairline-b">
        <span className="grid size-8 shrink-0 place-items-center rounded-control bg-surface-3 text-brand">
          <BlockIcon kind={block.kind} className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Input
            appearance="inline"
            aria-label={t("props.name")}
            data-handle={`props:${block.kind}.name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => store.getState().rename(block.id, name)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <div className="flex items-center gap-1.5 text-11 text-faint">
            <span className="text-muted-foreground">{BLOCK_LABEL[block.kind]}</span>
            <span aria-hidden>·</span>
            <span className="truncate font-mono">{block.id}</span>
          </div>
        </div>
      </div>

      <LiveStrip id={block.id} />

      <BlockForm block={block} doc={doc} />
      <SpaceSection block={block} doc={doc} />

      <div className="flex gap-2 p-3">
        <CommandTextButton
          command={findCommand(commands, "edit.duplicate")}
          size="sm"
          variant="secondary"
        >
          {t("cmd.edit.duplicate")}
        </CommandTextButton>
        <CommandTextButton
          command={findCommand(commands, "edit.delete")}
          size="sm"
          variant="danger"
        >
          {t("props.delete")}
        </CommandTextButton>
      </div>
    </div>
  );
}

/** Renders the declared form for the block's kind. No per-kind code lives here. */
function BlockForm<K extends BlockKind>({
  block,
  doc,
}: {
  block: BlockOfKind<K>;
  doc: ModelDocument;
}) {
  const dispatch = useDispatch();
  const setAssumption = (key: string) => (status: AssumptionStatus) =>
    dispatch<K>({
      command: "block.update",
      object: block.id,
      kind: block.kind as K,
      label: `${block.name}: ${key}`,
      patch: { assumptions: { ...block.assumptions, [key]: status } } as Parameters<
        typeof applyPatch<K>
      >[1],
    });

  return formFor(block).map((section) => {
    const key = section.assumption?.(block) ?? null;
    const fields = section.fields.filter((f) => f.visible(block));
    return (
      <Section
        key={section.id}
        title={section.title()}
        {...(section.defaultOpen === false ? { defaultOpen: false } : {})}
        {...(key
          ? {
              aside: (
                <AssumptionChip
                  status={block.assumptions[key] ?? "unknown"}
                  onChange={setAssumption(key)}
                />
              ),
            }
          : {})}
      >
        {fields.map((f) => {
          const control = f.render(block, doc, dispatch<K>);
          const hint = f.hint(block, doc);
          return f.wide ? (
            <div key={f.id}>{control}</div>
          ) : (
            <Field key={f.id} label={f.label()} {...(hint ? { hint } : {})}>
              {control}
            </Field>
          );
        })}
      </Section>
    );
  });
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
    <Section title={t("props.space")} defaultOpen={false}>
      <Field label={t("props.position")}>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput
            aria-label={t("props.x")}
            data-handle={`props:${block.kind}.x`}
            value={fp.x}
            step={0.5}
            unit={t("props.xUnit")}
            onChange={(x) => move({ x, y: fp.y })}
          />
          <NumberInput
            aria-label={t("props.y")}
            data-handle={`props:${block.kind}.y`}
            value={fp.y}
            step={0.5}
            unit={t("props.yUnit")}
            onChange={(y) => move({ x: fp.x, y })}
          />
        </div>
      </Field>
      <Field label={t("props.footprint")}>
        <div className="flex h-7 items-center font-mono text-12 text-muted-foreground tnum">
          {t("props.footprintSize", { w: fmt(fp.w, 1), d: fmt(fp.d, 1) })}
        </div>
      </Field>
      {bound.map((c) => {
        const path = doc.layout.paths.find((p) => p.id === c.path);
        return (
          <p key={c.id} className="text-11 text-faint">
            {t("props.boundNote", {
              path: path?.name ?? c.path ?? "",
              travel: formatDuration(travelSeconds(doc.layout, c)),
            })}
          </p>
        );
      })}
    </Section>
  );
}

function MultiSelection({ blocks }: { blocks: Block[] }) {
  const commands = useCommands();
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="text-15 font-medium">{t("props.multi", { n: blocks.length })}</div>
      <ul className="flex flex-col gap-0.5">
        {blocks.map((b) => (
          <li key={b.id} className="flex h-7 items-center gap-2 text-13">
            <BlockIcon kind={b.kind} className="size-4 text-faint" />
            <span className="flex-1 truncate">{b.name}</span>
            <span className="text-11 text-faint">{BLOCK_LABEL[b.kind]}</span>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <CommandTextButton
          command={findCommand(commands, "edit.duplicate")}
          size="sm"
          variant="secondary"
        >
          {t("cmd.edit.duplicate")}
        </CommandTextButton>
        <CommandTextButton
          command={findCommand(commands, "edit.delete")}
          size="sm"
          variant="danger"
        >
          {t("props.delete")}
        </CommandTextButton>
      </div>
    </div>
  );
}

function ModelProperties({ doc }: { doc: ModelDocument }) {
  const project = useModel((s) => s.project);
  const scenarioId = useUi((s) => s.scenario);
  const scenario = project.scenarios.find((s) => s.id === scenarioId);
  const counts = doc.order.reduce<Partial<Record<BlockKind, number>>>((acc, id) => {
    const b = doc.blocks[id];
    if (b) acc[b.kind] = (acc[b.kind] ?? 0) + 1;
    return acc;
  }, {});
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-1 px-3 pt-3 pb-3 hairline-b">
        <div className="text-15 font-medium">{project.name}</div>
        <div className="text-12 text-muted-foreground">
          {t("props.modelSummary", {
            objects: doc.order.length,
            connections: doc.connections.length,
            revision: project.revision,
          })}
        </div>
      </div>
      <Section title={t("props.scenario")}>
        <Field label={t("props.active")}>
          <div className="flex h-7 items-center text-13">{scenario?.name}</div>
        </Field>
        {scenario && scenario.overrides.length > 0 ? (
          <ul className="flex flex-col overflow-hidden rounded-control font-mono text-11 edge">
            {scenario.overrides.map((o) => (
              <li
                key={`${o.object}.${o.parameter}`}
                className="flex items-center justify-between gap-2 px-2 py-1 hairline-b last:shadow-none"
              >
                <span className="truncate text-muted-foreground">
                  {doc.blocks[o.object]?.name ?? o.object}.{o.parameter}
                </span>
                <span className="tnum">
                  <span className="text-faint">
                    {parameterValue(doc, o.object, o.parameter) ?? "—"}
                  </span>{" "}
                  <span className="text-faint">→</span>{" "}
                  <span className="text-brand-text">{o.value}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-12 text-faint">{t("props.noOverrides")}</p>
        )}
      </Section>
      <Section title={t("props.simulation")}>
        <Field label={t("props.horizon")}>
          <div className="flex h-7 items-center font-mono text-12 tnum">
            {t("props.horizonValue")}
          </div>
        </Field>
        <Field label={t("props.timeUnit")}>
          <div className="flex h-7 items-center font-mono text-12">{t("props.timeUnitValue")}</div>
        </Field>
        <Field label={t("props.seed")}>
          <div className="flex h-7 items-center font-mono text-12 tnum">{t("props.seedValue")}</div>
        </Field>
      </Section>
      <Section title={t("props.contents")}>
        {Object.entries(counts).map(([kind, n]) => (
          <div key={kind} className="flex items-center justify-between text-12">
            <span className="text-muted-foreground">{BLOCK_LABEL[kind as BlockKind]}</span>
            <span className="font-mono tnum">{n}</span>
          </div>
        ))}
      </Section>
      <div className="flex items-center gap-2 px-3 py-4 text-12 text-faint">
        <MousePointerClick className="size-3.5" aria-hidden />
        {t("props.selectHint")}
      </div>
    </div>
  );
}
