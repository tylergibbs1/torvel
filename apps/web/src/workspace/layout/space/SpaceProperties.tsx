import {
  type AreaRuleKind,
  type Network,
  type Segment,
  type SpaceArea,
  type SpaceMarkup,
  segmentCorners,
  type Wall,
} from "@torvel/contracts";
import {
  BoundedInput,
  Field,
  FieldPair,
  NumberInput,
  Section,
  SegmentedControl,
  Select,
} from "@torvel/ui";
import { t } from "../../../locales/t.ts";
import { useModelStore } from "../../../state/model-store.ts";
import type { SpaceRef } from "./edit.ts";

/** Speed in m/s from a stored speed (m/s or m/min). */
const mps = (s: { value: number; unit: "m/s" | "m/min" }) =>
  s.unit === "m/s" ? s.value : s.value / 60;
const speed = (value: number) => ({ value, unit: "m/s" as const });

const RULES: readonly AreaRuleKind[] = ["noGo", "speedLimit", "service", "parking"];

/** The selected markup's name in the Properties header. */
export function markupName(space: SpaceMarkup, at: SpaceRef): string {
  return at.kind === "area" ? (space.areas.find((a) => a.id === at.id)?.name ?? at.id) : at.id;
}

/** What the selected markup is, beside its name. */
export function markupKind(space: SpaceMarkup, at: SpaceRef): string {
  if (at.kind !== "segment") {
    if (at.kind === "wall") return t("space.kind.wall");
    const rule = space.areas.find((a) => a.id === at.id)?.rule.kind;
    return rule ? t(`space.rule.${rule}`) : t("space.kind.area");
  }
  const segment = space.networks
    .find((n) => n.id === at.network)
    ?.segments.find((s) => s.id === at.id);
  return t(`space.kind.${segment?.kind ?? "path"}`);
}

/** What one drawn aisle, lift, wall or area is, and its few settings. */
export function SpaceProperties({ space, at }: { space: SpaceMarkup; at: SpaceRef }) {
  const store = useModelStore();
  const commit = (next: SpaceMarkup, label: string) => store.getState().setSpace(next, label);
  switch (at.kind) {
    case "segment": {
      const network = space.networks.find((n) => n.id === at.network);
      const segment = network?.segments.find((s) => s.id === at.id);
      if (!network || !segment) return null;
      const put = (s: Segment) =>
        commit(
          {
            ...space,
            networks: space.networks.map(
              (n): Network =>
                n.id === network.id
                  ? { ...n, segments: n.segments.map((x) => (x.id === s.id ? s : x)) }
                  : n,
            ),
          },
          t(`space.kind.${segment.kind}`),
        );
      return <SegmentForm network={network} segment={segment} put={put} />;
    }
    case "wall": {
      const wall = space.walls.find((w) => w.id === at.id);
      if (!wall) return null;
      const put = (w: Wall) =>
        commit(
          { ...space, walls: space.walls.map((x) => (x.id === w.id ? w : x)) },
          t("space.kind.wall"),
        );
      return <WallForm wall={wall} put={put} />;
    }
    case "area": {
      const area = space.areas.find((a) => a.id === at.id);
      if (!area) return null;
      const put = (a: SpaceArea) =>
        commit(
          { ...space, areas: space.areas.map((x) => (x.id === a.id ? a : x)) },
          t("space.kind.area"),
        );
      return <AreaForm area={area} put={put} />;
    }
  }
}

function lengthOf(points: readonly { x: number; y: number }[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as { x: number; y: number };
    const b = points[i] as { x: number; y: number };
    sum += Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
  }
  return sum;
}

function SegmentForm({
  network,
  segment,
  put,
}: {
  network: Network;
  segment: Segment;
  put: (s: Segment) => void;
}) {
  const corners = segmentCorners(network, segment) ?? [];
  return (
    <Section title={t(`space.kind.${segment.kind}`)}>
      {segment.kind === "path" ? (
        <>
          <Field label={t("space.direction")}>
            <SegmentedControl
              aria-label={t("space.direction")}
              fill
              value={segment.direction}
              onValueChange={(direction) => put({ ...segment, direction })}
              options={[
                { value: "both", label: t("space.direction.both") },
                { value: "forward", label: t("space.direction.forward") },
              ]}
            />
          </Field>
          <FieldPair>
            <Field label={t("space.speed")}>
              <BoundedInput
                aria-label={t("space.speed")}
                unit="m/s"
                min={0.01}
                labels={{ unlimited: t("space.noLimit") }}
                value={
                  segment.speedLimit
                    ? { kind: "finite", value: mps(segment.speedLimit) }
                    : { kind: "unbounded" }
                }
                onChange={(v) => {
                  const { speedLimit: _, ...rest } = segment;
                  put(v.kind === "finite" ? { ...rest, speedLimit: speed(v.value) } : rest);
                }}
              />
            </Field>
            <Field
              label={t("space.length")}
              state={{ kind: "readOnly", reason: t("movement.props.drawnReason") }}
            >
              {t("layout.metres", { n: lengthOf(corners).toFixed(1) })}
            </Field>
          </FieldPair>
        </>
      ) : (
        <Field label={t("space.liftSpeed")}>
          <NumberInput
            aria-label={t("space.liftSpeed")}
            unit="m/s"
            min={0.01}
            step={0.1}
            value={mps(segment.speed)}
            onChange={(v) => put({ ...segment, speed: speed(v) })}
          />
        </Field>
      )}
    </Section>
  );
}

function WallForm({ wall, put }: { wall: Wall; put: (w: Wall) => void }) {
  return (
    <Section title={t("space.kind.wall")}>
      <FieldPair>
        <Field label={t("space.thickness")}>
          <NumberInput
            aria-label={t("space.thickness")}
            unit="m"
            min={0.01}
            max={10}
            step={0.05}
            value={wall.thickness}
            onChange={(thickness) => put({ ...wall, thickness })}
          />
        </Field>
        <Field label={t("space.height")}>
          <NumberInput
            aria-label={t("space.height")}
            unit="m"
            min={0.1}
            max={100}
            step={0.5}
            value={wall.height}
            onChange={(height) => put({ ...wall, height })}
          />
        </Field>
      </FieldPair>
      <Field
        label={t("space.length")}
        state={{ kind: "readOnly", reason: t("movement.props.drawnReason") }}
      >
        {t("layout.metres", { n: lengthOf(wall.points).toFixed(1) })}
      </Field>
    </Section>
  );
}

function AreaForm({ area, put }: { area: SpaceArea; put: (a: SpaceArea) => void }) {
  const rule = area.rule;
  return (
    <Section title={t("space.kind.area")}>
      <Field label={t("space.rule")}>
        <Select<AreaRuleKind>
          aria-label={t("space.rule")}
          value={rule.kind}
          onValueChange={(kind) =>
            put({
              ...area,
              rule: kind === "speedLimit" ? { kind, speed: speed(1) } : { kind },
            })
          }
          items={RULES.map((k) => ({ value: k, label: t(`space.rule.${k}`) }))}
        />
      </Field>
      <p className="text-12 text-muted-foreground">{t(`space.ruleHelp.${rule.kind}`)}</p>
      {rule.kind === "speedLimit" && (
        <Field label={t("space.speed")}>
          <NumberInput
            aria-label={t("space.speed")}
            unit="m/s"
            min={0.01}
            step={0.1}
            value={mps(rule.speed)}
            onChange={(v) => put({ ...area, rule: { kind: "speedLimit", speed: speed(v) } })}
          />
        </Field>
      )}
    </Section>
  );
}
