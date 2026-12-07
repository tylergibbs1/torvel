import { Field, NumberInput, Section, SegmentedControl } from "@torvel/ui";
import { SECONDS_PER_UNIT } from "../../data/distribution.ts";
import { type RailYardBlock, trackLength } from "../../data/rail.ts";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import type { RailRef } from "./geometry.ts";

/**
 * What a selected track or switch is and its few settings. Each edit updates its yard (one
 * `block.update`, one undo step).
 */

/** The yard a rail selection is on, or undefined when it is gone. */
function railYardOf(doc: ModelDocument, at: RailRef): RailYardBlock | undefined {
  const b = doc.blocks[at.yard];
  return b?.kind === "railYard" ? b : undefined;
}

/** The selected piece's name and kind for the Properties header. */
export function railHeading(at: RailRef): { name: string; kind: string } {
  return { name: at.id, kind: t(at.kind === "track" ? "rail.kind.track" : "rail.kind.switch") };
}

export function RailProperties({ doc, at }: { doc: ModelDocument; at: RailRef }) {
  const store = useModelStore();
  const yard = railYardOf(doc, at);
  if (!yard) return null;
  const put = (next: RailYardBlock) =>
    store
      .getState()
      .update(yard.id, "railYard", `${yard.name}: ${railHeading(at).kind} ${at.id}`, () => next);
  return at.kind === "track" ? (
    <TrackForm yard={yard} id={at.id} put={put} />
  ) : (
    <SwitchForm yard={yard} node={at.id} put={put} />
  );
}

function TrackForm({
  yard,
  id,
  put,
}: {
  yard: RailYardBlock;
  id: string;
  put: (y: RailYardBlock) => void;
}) {
  const track = yard.tracks.find((x) => x.id === id);
  if (!track) return null;
  const drawn = trackLength(yard, { ...track, length: undefined });
  return (
    <Section title={t("rail.kind.track")}>
      <Field label={t("rail.yardOf")} state={{ kind: "readOnly", reason: t("rail.yardReason") }}>
        {yard.name}
      </Field>
      <Field label={t("rail.runningLength")}>
        <NumberInput
          aria-label={t("rail.runningLength")}
          data-handle="props:rail.track.length"
          unit="m"
          min={0.01}
          step={1}
          value={Math.round(trackLength(yard, track) * 100) / 100}
          onChange={(v) =>
            put({
              ...yard,
              tracks: yard.tracks.map((x) =>
                x.id === id ? { ...x, length: { value: v, unit: "m" } } : x,
              ),
            })
          }
        />
      </Field>
      <Field
        label={t("rail.drawnLength")}
        state={{ kind: "readOnly", reason: t("rail.drawnReason") }}
      >
        {t("layout.metres", { n: drawn.toFixed(1) })}
      </Field>
    </Section>
  );
}

function SwitchForm({
  yard,
  node,
  put,
}: {
  yard: RailYardBlock;
  node: string;
  put: (y: RailYardBlock) => void;
}) {
  const sw = yard.switches.find((s) => s.node === node);
  if (!sw) return null;
  const set = (next: typeof sw) =>
    put({ ...yard, switches: yard.switches.map((s) => (s.node === node ? next : s)) });
  return (
    <Section title={t("rail.kind.switch")}>
      <Field
        label={t("rail.switchRoutes")}
        state={{ kind: "readOnly", reason: t("rail.routesReason") }}
      >
        {t("rail.switchRoutesValue", { toe: sw.toe, normal: sw.normal, reverse: sw.reverse })}
      </Field>
      <Field label={t("rail.switchStart")}>
        <SegmentedControl
          aria-label={t("rail.switchStart")}
          fill
          value={sw.position}
          onValueChange={(position) => set({ ...sw, position })}
          options={[
            { value: "normal", label: t("rail.switchNormal") },
            { value: "reverse", label: t("rail.switchReverse") },
          ]}
        />
      </Field>
      <Field label={t("rail.throwTime")}>
        <NumberInput
          aria-label={t("rail.throwTime")}
          data-handle="props:rail.switch.throwTime"
          unit="s"
          min={0}
          step={1}
          value={sw.throwTime.value * SECONDS_PER_UNIT[sw.throwTime.unit]}
          onChange={(v) => set({ ...sw, throwTime: { value: v, unit: "s" } })}
        />
      </Field>
    </Section>
  );
}
