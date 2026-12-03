import { DockButton, FloatingCard, Menu, rampGradient, SCENE_THEMES } from "@unbuilt/ui";
import { Check, Palette } from "lucide-react";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import type { CanvasId } from "../canvas/spatial-store.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import type { Legend } from "./field.ts";
import { formatEncoded, formatTick } from "./format.ts";
import { useColourField, useColourMode } from "./live.ts";
import { COLOUR_CHOICES, type ColourChoice } from "./modes.ts";

/** The dock's "Colour by" button: a menu of encodings, one at a time, kept per canvas. */
export function ColourByMenu({ canvas }: { canvas: CanvasId }) {
  const choice = useSpatial((s) => s.colourBy[canvas]);
  const mode = useColourMode(canvas);
  const set = (c: ColourChoice) => useSpatial.getState().setColourBy(canvas, c);
  return (
    <Menu
      align="center"
      className="min-w-64"
      trigger={
        <DockButton
          label={t("colour.byMode", { mode: t(`colour.mode.${mode}`) })}
          icon={<Palette />}
          active={mode !== "none"}
          data-handle={`${canvas}:colour-by`}
        />
      }
      entries={COLOUR_CHOICES.flatMap((c) => [
        ...(c === "state" ? [{ kind: "separator" as const }] : []),
        {
          label: t(`colour.mode.${c}`),
          icon: <Check className={c === choice ? "" : "invisible"} aria-hidden />,
          onSelect: () => set(c),
        },
      ])}
    />
  );
}

/** The legend for the canvas's encoding; nothing while objects are clay. */
export function ColourLegend({ canvas, doc }: { canvas: CanvasId; doc: ModelDocument }) {
  const theme = useUi((s) => s.theme);
  const field = useColourField(canvas, doc, theme);
  if (field.mode === "none") return null;
  const tokens = field.mode === "flow";
  return (
    <FloatingCard
      className="absolute top-3 right-3 flex w-52 flex-col gap-1.5 px-3 py-2 text-11"
      role="group"
      aria-label={t("colour.legend")}
      data-handle={`${canvas}:colour-legend`}
    >
      <span className="text-12 font-medium text-foreground">{t(`colour.mode.${field.mode}`)}</span>
      {field.missing === "run" && (
        <span className="text-muted-foreground">{t("colour.needRun")}</span>
      )}
      {field.missing === "results" && (
        <span className="text-muted-foreground">{t("colour.needResults")}</span>
      )}
      {field.legend && <LegendBody legend={field.legend} />}
      {tokens && <TokenKey />}
    </FloatingCard>
  );
}

function LegendBody({ legend }: { legend: Legend }) {
  if (legend.kind === "categorical")
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        {legend.items.map((i) => (
          <span key={i.key} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: i.colour }} />
            {t(`state.${i.key as "busy"}`)}
          </span>
        ))}
      </span>
    );
  const diverging = legend.kind === "diverging";
  return (
    <span className="flex flex-col gap-1">
      <span className="h-2 rounded-full" style={{ background: rampGradient(legend.kind) }} />
      <span className="flex justify-between font-mono text-muted-foreground tnum">
        <span>{formatTick(legend.unit, legend.min)}</span>
        {diverging && <span>0</span>}
        <span>{formatTick(legend.unit, legend.max)}</span>
      </span>
      {legend.unit === "share" && (
        <span className="flex justify-between text-muted-foreground">
          <span>{t("colour.starved")}</span>
          <span>{t("colour.blocked")}</span>
        </span>
      )}
      {legend.neutral !== undefined && (
        <span className="text-faint">
          {t("colour.noDiff", { n: Math.round(legend.neutral * 100) })}
        </span>
      )}
    </span>
  );
}

function TokenKey() {
  const theme = SCENE_THEMES[useUi((s) => s.theme)];
  return (
    <span className="flex items-center gap-3 text-muted-foreground">
      <span>{t("colour.tokens")}</span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: theme.entity.normal }} />
        {t("colour.entity")}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: theme.entity.rework }} />
        {t("colour.rework")}
      </span>
    </span>
  );
}

/** The hovered object's encoded value with its unit, for the hover pill. */
export function HoverValue({
  canvas,
  doc,
  id,
}: {
  canvas: CanvasId;
  doc: ModelDocument;
  id: string;
}) {
  const theme = useUi((s) => s.theme);
  const field = useColourField(canvas, doc, theme);
  const e = field.objects.get(id);
  if (!e || field.mode === "none") return null;
  return (
    <span className="font-mono text-muted-foreground tnum">{formatEncoded(field.unit, e)}</span>
  );
}
