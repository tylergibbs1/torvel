import type { Movement } from "@torvel/contracts";
import {
  Button,
  Field,
  FieldPair,
  Icon,
  IconButton,
  NumberInput,
  Section,
  SegmentedControl,
  Select,
  useToast,
} from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { useModelStore } from "../../state/model-store.ts";
import { DistributionField } from "../properties/fields.tsx";
import {
  type Area,
  type AreaKind,
  asKind,
  itemPoints,
  type MovementRef,
  network,
  type PedSource,
  QUEUE_DIRECTIONS,
  queueDirection,
  queueToward,
  replace,
  roadLength,
  serversFor,
  space,
} from "./edit.ts";
import { ProcessLink, useLinked } from "./ProcessLink.tsx";
import { SignalPlan } from "./SignalPlan.tsx";
import { problemText } from "./useDrawing.ts";

type Commit = (item: unknown, label: string) => void;

/** Properties of one drawn wall, area, source, counter, road or signal. */
export function MovementProperties({ movement, at }: { movement: Movement; at: MovementRef }) {
  const store = useModelStore();
  const toast = useToast();
  const commit: Commit = (item, label) => {
    const edit = replace(movement, at, item);
    if (edit.ok) store.getState().setMovement(edit.movement, label);
    else toast({ title: problemText(edit.problem) });
  };
  const s = space(movement);
  const n = network(movement);
  switch (at.kind) {
    case "wall":
      return <Length points={itemPoints(movement, at)} />;
    case "area": {
      const area = s.areas.find((a) => a.id === at.id);
      return area ? <AreaForm area={area} commit={commit} /> : null;
    }
    case "walkers": {
      const src = s.sources.find((x) => x.id === at.id);
      return src ? <WalkersForm source={src} areas={s.areas} commit={commit} /> : null;
    }
    case "counter":
      return <Length points={itemPoints(movement, at)} />;
    case "road": {
      const road = n.roads.find((r) => r.id === at.id);
      return road ? <RoadForm movement={movement} roadId={road.id} /> : null;
    }
    case "signal": {
      const signal = n.signals.find((x) => x.id === at.id);
      return signal ? <SignalPlan signal={signal} roads={n.roads} commit={commit} /> : null;
    }
    case "vehicles":
    case "stop":
    case "detector":
      return null;
  }
}

function Length({ points }: { points: readonly (readonly [number, number])[] }) {
  return (
    <Section title={t("movement.props.shape")}>
      <Field
        label={t("movement.props.length")}
        state={{ kind: "readOnly", reason: t("movement.props.drawnReason") }}
      >
        {t("layout.metres", { n: roadLength(points).toFixed(1) })}
      </Field>
    </Section>
  );
}

const AREA_KINDS: readonly AreaKind[] = ["goal", "wait", "service", "exit"];

function AreaForm({ area, commit }: { area: Area; commit: Commit }) {
  const label = t("movement.props.edit", { id: area.id });
  const served = useLinked({ kind: "walkerService", area: area.id }) !== null;
  return (
    <>
      <Section title={t("movement.props.area")}>
        <Field label={t("movement.props.kind")}>
          <Select<AreaKind>
            aria-label={t("movement.props.kind")}
            value={area.kind}
            onValueChange={(k) => commit(asKind(area, k), label)}
            items={AREA_KINDS.map((k) => ({ value: k, label: t(`movement.areaKind.${k}`) }))}
          />
        </Field>
        <p className="text-12 text-muted-foreground">{t(`movement.areaHelp.${area.kind}`)}</p>
      </Section>
      {area.kind === "wait" && (
        <Section title={t("movement.props.waiting")}>
          <Field label={t("movement.props.dwell")}>
            <DistributionField
              label={t("movement.props.dwell")}
              value={area.dwell}
              onChange={(dwell) => commit({ ...area, dwell }, label)}
            />
          </Field>
        </Section>
      )}
      {area.kind === "service" && (
        <Section title={t("movement.props.service")}>
          <FieldPair>
            <Field label={t("movement.props.servers")}>
              <NumberInput
                aria-label={t("movement.props.servers")}
                integer
                min={1}
                max={64}
                value={area.servers.length}
                onChange={(c) => commit({ ...area, servers: serversFor(area.polygon, c) }, label)}
              />
            </Field>
            <Field label={t("movement.props.lineGrows")}>
              <Select
                aria-label={t("movement.props.lineGrows")}
                value={queueDirection(area.queue)}
                onValueChange={(d) =>
                  commit(
                    { ...area, queue: { ...area.queue, toward: queueToward(area.queue.head, d) } },
                    label,
                  )
                }
                items={QUEUE_DIRECTIONS.map((d) => ({
                  value: d,
                  label: t(`movement.direction.${d}`),
                }))}
              />
            </Field>
          </FieldPair>
          <Field
            label={t("movement.props.serviceTime")}
            {...(served
              ? { state: { kind: "readOnly" as const, reason: t("movement.link.processTime") } }
              : {})}
          >
            <DistributionField
              label={t("movement.props.serviceTime")}
              value={area.serviceTime}
              onChange={(serviceTime) => commit({ ...area, serviceTime }, label)}
            />
          </Field>
        </Section>
      )}
      {area.kind === "service" && (
        <Section title={t("movement.props.process")}>
          <ProcessLink
            slot={{ kind: "walkerService", area: area.id }}
            label={t("movement.link.servedAt")}
          />
        </Section>
      )}
    </>
  );
}

function WalkersForm({
  source,
  areas,
  commit,
}: {
  source: PedSource;
  areas: readonly Area[];
  commit: Commit;
}) {
  const label = t("movement.props.edit", { id: source.id });
  const a = source.arrivals;
  const legs = areas.map((x) => ({
    value: x.id,
    label: `${x.id} · ${t(`movement.areaKind.${x.kind}`)}`,
  }));
  const setLeg = (i: number, id: string) =>
    commit({ ...source, route: source.route.map((r, k) => (k === i ? id : r)) }, label);
  return (
    <>
      <Section title={t("movement.props.arrivals")}>
        <Field label={t("movement.props.arrivalKind")} labelHidden>
          <SegmentedControl
            aria-label={t("movement.props.arrivalKind")}
            fill
            value={a.kind}
            onValueChange={(kind) =>
              commit(
                {
                  ...source,
                  arrivals: kind === "rate" ? { kind, perHour: 600 } : { kind, count: 50 },
                },
                label,
              )
            }
            options={[
              { value: "rate", label: t("movement.props.rate") },
              { value: "batch", label: t("movement.props.batch") },
            ]}
          />
        </Field>
        {a.kind === "rate" ? (
          <Field label={t("movement.props.perHour")}>
            <NumberInput
              aria-label={t("movement.props.perHour")}
              min={1}
              max={200_000}
              value={a.perHour}
              unit={t("unit.perHour")}
              onChange={(perHour) => commit({ ...source, arrivals: { ...a, perHour } }, label)}
            />
          </Field>
        ) : (
          <Field label={t("movement.props.count")}>
            <NumberInput
              aria-label={t("movement.props.count")}
              integer
              min={1}
              max={20_000}
              value={a.count}
              onChange={(count) => commit({ ...source, arrivals: { ...a, count } }, label)}
            />
          </Field>
        )}
        <Field label={t("movement.props.speed")}>
          <NumberInput
            aria-label={t("movement.props.speed")}
            min={0.2}
            max={3}
            step={0.05}
            value={source.speed.mean}
            unit={t("unit.mps")}
            onChange={(mean) => commit({ ...source, speed: { ...source.speed, mean } }, label)}
          />
        </Field>
      </Section>
      <Section title={t("movement.props.route")}>
        {source.route.map((leg, i) => (
          <Field
            // biome-ignore lint/suspicious/noArrayIndexKey: a route may visit an area twice; legs are positional
            key={i}
            label={t("movement.props.leg", { n: i + 1 })}
            action={
              <IconButton
                size="sm"
                variant="ghost"
                label={t("movement.props.removeLeg", { n: i + 1 })}
                icon={<Icon name="minus" />}
                {...(source.route.length === 1
                  ? { disabledReason: t("movement.props.oneLeg") }
                  : {})}
                onClick={() =>
                  commit({ ...source, route: source.route.filter((_, k) => k !== i) }, label)
                }
              />
            }
          >
            <Select
              aria-label={t("movement.props.leg", { n: i + 1 })}
              value={leg}
              onValueChange={(id) => setLeg(i, id)}
              items={legs}
            />
          </Field>
        ))}
        <Button
          className="self-start"
          size="sm"
          variant="ghost"
          onClick={() => {
            const first = areas.find((x) => x.kind !== "exit");
            if (first) commit({ ...source, route: [first.id, ...source.route] }, label);
          }}
          {...(areas.some((x) => x.kind !== "exit")
            ? {}
            : { disabledReason: t("movement.props.noStops") })}
        >
          <Icon name="plus" />
          {t("movement.props.addLeg")}
        </Button>
      </Section>
      <Section title={t("movement.props.process")}>
        <ProcessLink
          slot={{ kind: "walkerStaff", walkers: source.id }}
          label={t("movement.link.staffFor")}
        />
      </Section>
    </>
  );
}

function RoadForm({ movement, roadId }: { movement: Movement; roadId: string }) {
  const store = useModelStore();
  const toast = useToast();
  const n = network(movement);
  const road = n.roads.find((r) => r.id === roadId);
  if (!road) return null;
  const label = t("movement.props.edit", { id: road.id });
  const put = (ref: MovementRef, item: unknown) => {
    const edit = replace(movement, ref, item);
    if (edit.ok) store.getState().setMovement(edit.movement, label);
    else toast({ title: problemText(edit.problem) });
  };
  const entering = n.sources.filter((x) => x.routes[0]?.roads[0] === road.id);
  const routeEnd = n.sources.some((x) => x.routes.some((r) => r.roads.at(-1) === road.id));
  return (
    <>
      <Section title={t("movement.props.road")}>
        <FieldPair>
          <Field label={t("movement.props.lanes")}>
            <NumberInput
              aria-label={t("movement.props.lanes")}
              integer
              min={1}
              max={6}
              value={road.lanes}
              onChange={(lanes) => put({ kind: "road", id: road.id }, { ...road, lanes })}
            />
          </Field>
          <Field label={t("movement.props.speedLimit")}>
            <NumberInput
              aria-label={t("movement.props.speedLimit")}
              min={5}
              max={250}
              step={5}
              value={Math.round(road.speedLimit * 3.6)}
              unit={t("unit.kmh")}
              onChange={(kmh) =>
                put({ kind: "road", id: road.id }, { ...road, speedLimit: kmh / 3.6 })
              }
            />
          </Field>
        </FieldPair>
        <Field
          label={t("movement.props.end")}
          {...(road.end.kind === "signal"
            ? {
                state: {
                  kind: "readOnly" as const,
                  reason: t("movement.props.signalEnd", { id: road.end.signal }),
                },
              }
            : {})}
        >
          {road.end.kind === "signal" ? (
            t("movement.end.signal")
          ) : (
            <Select<"none" | "stop">
              aria-label={t("movement.props.end")}
              value={road.end.kind === "stop" ? "stop" : "none"}
              onValueChange={(k) =>
                put(
                  { kind: "road", id: road.id },
                  {
                    ...road,
                    end: k === "stop" ? { kind: "stop", to: [], criticalGap: 6 } : { kind: "none" },
                  },
                )
              }
              items={[
                { value: "none", label: t("movement.end.none") },
                { value: "stop", label: t("movement.end.stop") },
              ]}
            />
          )}
        </Field>
        <Field
          label={t("movement.props.length")}
          state={{ kind: "readOnly", reason: t("movement.props.drawnReason") }}
        >
          {t("layout.metres", { n: roadLength(road.points).toFixed(1) })}
        </Field>
      </Section>
      {entering.map((src) => (
        <Section key={src.id} title={t("movement.props.entering", { id: src.id })}>
          <FieldPair>
            <Field label={t("movement.props.perHour")}>
              <NumberInput
                aria-label={t("movement.props.perHour")}
                min={1}
                max={20_000}
                value={src.perHour}
                unit={t("unit.perHour")}
                onChange={(perHour) => put({ kind: "vehicles", id: src.id }, { ...src, perHour })}
              />
            </Field>
            <Field label={t("movement.props.headway")}>
              <Select<"random" | "regular">
                aria-label={t("movement.props.headway")}
                value={src.headway}
                onValueChange={(headway) =>
                  put({ kind: "vehicles", id: src.id }, { ...src, headway })
                }
                items={[
                  { value: "random", label: t("movement.headway.random") },
                  { value: "regular", label: t("movement.headway.regular") },
                ]}
              />
            </Field>
          </FieldPair>
          <Field
            label={t("movement.props.route")}
            state={{ kind: "readOnly", reason: t("movement.props.routeReason") }}
          >
            {src.routes[0]?.roads.join(" → ")}
          </Field>
          <ProcessLink
            slot={{ kind: "vehicleDepartures", vehicles: src.id }}
            label={t("movement.link.sentBy")}
          />
        </Section>
      ))}
      {routeEnd && (
        <Section title={t("movement.props.process")}>
          <ProcessLink
            slot={{ kind: "vehicleArrivals", road: road.id }}
            label={t("movement.link.arriveAt")}
          />
        </Section>
      )}
    </>
  );
}
