import { DockButton, FloatingCard, Menu, rampGradient, SCENE_THEMES, StatusDot } from "@torvel/ui";
import { Check, Palette } from "lucide-react";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { Anchored } from "../canvas/OverlayLayout.tsx";
import { useSpatial } from "../canvas/spatial-store.ts";
import type { Legend } from "./field.ts";
import { formatEncoded, formatTick } from "./format.ts";
import { useColourField, useColourMode } from "./live.ts";
import { COLOUR_CHOICES, type ColourCanvas, type ColourChoice } from "./modes.ts";

/** The dock's "Colour by" button: a menu of encodings, one at a time, kept per canvas. */
export function ColourByMenu({ canvas }: { canvas: ColourCanvas }) {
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

/** The legend for the canvas's encoding; nothing while objects are clay or there are none. */
export function ColourLegend({ canvas, doc }: { canvas: ColourCanvas; doc: ModelDocument }) {
  const theme = useUi((s) => s.theme);
  const field = useColourField(canvas, doc, theme);
  if (field.mode === "none" || doc.order.length === 0) return null;
  const tokens = field.mode === "flow";
  return (
    <Anchored id="legend">
      <FloatingCard
        className="flex w-52 flex-col gap-1.5 px-3 py-2 text-11"
        role="group"
        aria-label={t("colour.legend")}
        data-handle={`${canvas}:colour-legend`}
      >
        <span className="text-12 font-medium text-foreground">
          {t(`colour.mode.${field.mode}`)}
        </span>
        {field.missing === "run" && (
          <span className="text-muted-foreground">{t("colour.needRun")}</span>
        )}
        {field.missing === "results" && (
          <span className="text-muted-foreground">{t("colour.needResults")}</span>
        )}
        {field.missing === "flow" && (
          <span className="text-muted-foreground">{t("colour.noFlowPaths")}</span>
        )}
        {field.legend && <LegendBody legend={field.legend} />}
        {tokens && <TokenKey />}
      </FloatingCard>
    </Anchored>
  );
}

function LegendBody({ legend }: { legend: Legend }) {
  if (legend.kind === "categorical")
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        {legend.items.map((i) => (
          <span key={i.key} className="flex items-center gap-1.5">
            <StatusDot state={i.key} />
            {t(`state.${i.key}`)}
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
      {legend.significance && (
        <span className="text-faint">
          {t("colour.noDiff")} · {t("results.family", { count: legend.significance.size })}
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
  canvas: ColourCanvas;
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
