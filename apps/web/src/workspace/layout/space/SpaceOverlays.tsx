import { type LevelId, scaleUnderlay, setMarkup, spanOf } from "@torvel/contracts";
import {
  Button,
  Dialog,
  DockButton,
  Field,
  FloatingCard,
  FloatingPill,
  Icon,
  IconButton,
  Menu,
  type MenuEntry,
  NumberInput,
  Select,
  Shortcut,
} from "@torvel/ui";
import { useState } from "react";
import { trimmed } from "../../../lib/format.ts";
import { t } from "../../../locales/t.ts";
import { useDoc, useModelStore } from "../../../state/model-store.ts";
import { Anchored } from "../../canvas/OverlayLayout.tsx";
import { type CommandSpec, findCommand } from "../../commands.tsx";
import { runCommand } from "../../dispatch.ts";
import { useShownLevel } from "./levels.ts";
import { type Measured, SPACE_TOOL, SPACE_TOOLS, type SpaceTool, useSpace } from "./space-store.ts";

/** Tools after which the menu draws a separator: aisles, walls, areas, belts and track. */
const GROUP_ENDS: ReadonlySet<SpaceTool> = new Set(["lift", "wall", "parking", "track"]);

/** The dock's floor markup button: a menu of the space tools; it shows the tool in hand. */
export function SpaceMenu({ commands }: { commands: readonly CommandSpec[] }) {
  const tool = useSpace((s) => s.tool);
  const entry = (id: CommandSpec["id"], icon: CommandSpec["icon"]): MenuEntry => {
    const c = findCommand(commands, id);
    return {
      label: c.label,
      icon: <Icon name={icon} />,
      ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
      ...(c.enabled.ok ? {} : { disabled: { reason: c.enabled.reason } }),
      onSelect: () => runCommand(commands, c.id),
    };
  };
  return (
    <Menu
      align="center"
      className="min-w-60"
      trigger={
        <DockButton
          label={tool ? t("space.drawing", { tool: t(`cmd.space.draw.${tool}`) }) : t("space.draw")}
          icon={<Icon name={tool ? SPACE_TOOL[tool].icon : "network"} />}
          active={tool !== null}
          data-handle="plan:space"
        />
      }
      entries={[
        ...SPACE_TOOLS.filter((d) => d !== "scale").flatMap((d): MenuEntry[] => [
          entry(`space.draw.${d}`, SPACE_TOOL[d].icon),
          ...(GROUP_ENDS.has(d) ? [{ kind: "separator" as const }] : []),
        ]),
        entry("space.importPlan", "floor-plan"),
        entry("space.draw.scale", SPACE_TOOL.scale.icon),
      ]}
    />
  );
}

/** While a space tool is in hand: what to do with it, and how to put it down. */
export function SpaceHint() {
  const tool = useSpace((s) => s.tool);
  if (!tool) return null;
  return (
    <Anchored id="draw-hint">
      <FloatingPill
        className="flex items-center gap-2 px-3 py-1 text-12"
        role="status"
        data-handle="plan:space-hint"
      >
        <Icon name={SPACE_TOOL[tool].icon} className="text-faint" />
        <span className="shrink-0 whitespace-nowrap font-medium">
          {t(`cmd.space.draw.${tool}`)}
        </span>
        <span className="text-muted-foreground">{t(`space.hint.${tool}`)}</span>
        <Shortcut keys="Escape" />
      </FloatingPill>
    </Anchored>
  );
}

const GROUND = "ground";

/** Which level Layout shows and draws on, and adding one above the highest. */
export function LevelSwitcher({ commands }: { commands: readonly CommandSpec[] }) {
  const levels = useDoc().space.levels;
  const level = useSpace((s) => s.level);
  const add = findCommand(commands, "space.level.add");
  // The level shown can be removed under the switcher (undo, an agent): fall back to ground.
  const shown = level !== null && levels.some((l) => l.id === level) ? level : GROUND;
  const sorted = [...levels].sort((a, b) => a.elevation - b.elevation);
  return (
    <Anchored id="levels">
      <FloatingCard
        className="flex items-center gap-1 p-1 text-12"
        role="group"
        aria-label={t("space.levels")}
        data-handle="plan:levels"
      >
        <Select<string>
          appearance="ghost"
          aria-label={t("space.level")}
          value={shown}
          onValueChange={(v) => useSpace.getState().setLevel(v === GROUND ? null : (v as LevelId))}
          items={[
            { value: GROUND, label: t("space.ground") },
            ...sorted.map((l) => ({ value: l.id as string, label: l.name })),
          ]}
        />
        <IconButton
          size="sm"
          variant="ghost"
          label={add.label}
          icon={<Icon name="plus" />}
          onClick={() => runCommand(commands, add.id)}
          data-handle="plan:add-level"
        />
      </FloatingCard>
    </Anchored>
  );
}

/** Asks the real distance between the two points measured on a floor plan, then scales it. */
export function ScaleDialog() {
  const measured = useSpace((s) => s.measured);
  if (!measured) return null;
  return <ScaleAsk key={`${measured.from}:${measured.to}`} measured={measured} />;
}

/** The question itself; it starts from the distance drawn, which is what most people correct. */
function ScaleAsk({ measured }: { measured: Measured }) {
  const level = useShownLevel();
  const store = useModelStore();
  const from = { x: measured.from[0], y: measured.from[1] };
  const to = { x: measured.to[0], y: measured.to[1] };
  const [metres, setMetres] = useState(() => Math.round(spanOf(from, to) * 10) / 10);
  const close = () => useSpace.getState().setMeasured(null);
  const apply = () => {
    const s = store.getState();
    const space = s.history.present.space;
    const plan = space.underlays.find((u) => (u.level ?? null) === level);
    if (plan) {
      const underlay = scaleUnderlay(plan, { from, to, metres });
      s.setSpace(setMarkup(space, { kind: "underlay", underlay }), t("cmd.space.draw.scale"));
    }
    close();
    useSpace.getState().setTool(null);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && close()}
      title={t("space.scale.title")}
      description={t("space.scale.description", { drawn: `${trimmed(spanOf(from, to))} m` })}
      className="sm:max-w-100"
      footer={
        <>
          <Button size="md" onClick={close}>
            {t("space.scale.cancel")}
          </Button>
          <Button size="md" variant="primary" onClick={apply} data-handle="space:scale-apply">
            {t("space.scale.apply")}
          </Button>
        </>
      }
    >
      <div className="px-4 py-3">
        <Field label={t("space.scale.metres")}>
          <NumberInput value={metres} onChange={setMetres} min={0.01} step={1} unit="m" autoFocus />
        </Field>
      </div>
    </Dialog>
  );
}
