import { signalLight } from "@torvel/contracts";
import {
  Button,
  Field,
  FieldPair,
  Icon,
  IconButton,
  NumberInput,
  Section,
  StatusDot,
  Switch,
} from "@torvel/ui";
import { t } from "../../locales/t.ts";
import type { Network } from "./edit.ts";
import { useMovement } from "./movement-store.ts";

type Signal = Network["signals"][number];
type Road = Network["roads"][number];

/** Green, amber and red as the state dots already show them: running, blocked, down. */
const LIGHT_STATE = { green: "busy", amber: "blocked", red: "down" } as const;

/**
 * A signal's phase plan: phases in order, each with the approaches it gives green and for how
 * long, then the amber and all-red that end every phase. While a run plays, each approach
 * shows its light now.
 */
export function SignalPlan({
  signal,
  roads,
  commit,
}: {
  signal: Signal;
  roads: readonly Road[];
  commit: (item: unknown, label: string) => void;
}) {
  const label = t("movement.props.edit", { id: signal.id });
  const approaches = roads.filter((r) => r.end.kind === "signal" && r.end.signal === signal.id);
  const tMs = useMovement((s) => (s.playback.kind === "ready" ? s.playback.tMs : null));
  const cycle = signal.phases.reduce((a, p) => a + p.green + signal.amber + signal.allRed, 0);
  const setPhase = (i: number, phase: Signal["phases"][number]) =>
    commit({ ...signal, phases: signal.phases.map((p, k) => (k === i ? phase : p)) }, label);
  return (
    <>
      <Section title={t("movement.props.phasePlan")}>
        <p className="text-12 text-muted-foreground">
          {t("movement.props.cycle", { n: cycle.toFixed(0) })}
        </p>
        {signal.phases.map((phase, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: phases are positional in the cycle
            key={i}
            className="flex flex-col gap-2 rounded-md border border-line p-2"
            data-handle={`movement:phase-${i + 1}`}
          >
            <Field
              label={t("movement.props.phaseGreen", { n: i + 1 })}
              action={
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={t("movement.props.removePhase", { n: i + 1 })}
                  icon={<Icon name="trash" />}
                  {...(signal.phases.length === 1
                    ? { disabledReason: t("movement.props.onePhase") }
                    : {})}
                  onClick={() =>
                    commit({ ...signal, phases: signal.phases.filter((_, k) => k !== i) }, label)
                  }
                />
              }
            >
              <NumberInput
                aria-label={t("movement.props.phaseGreen", { n: i + 1 })}
                min={1}
                max={3600}
                value={phase.green}
                unit={t("unit.s")}
                onChange={(green) => setPhase(i, { ...phase, green })}
              />
            </Field>
            {approaches.map((r) => {
              const on = phase.roads.includes(r.id);
              return (
                <Field key={r.id} label={t("movement.props.greenRoad", { road: r.id })}>
                  <Switch
                    aria-label={t("movement.props.greenRoadIn", { road: r.id, n: i + 1 })}
                    checked={on}
                    disabled={on && phase.roads.length === 1}
                    onCheckedChange={(c) =>
                      setPhase(i, {
                        ...phase,
                        roads: c ? [...phase.roads, r.id] : phase.roads.filter((x) => x !== r.id),
                      })
                    }
                  />
                </Field>
              );
            })}
          </div>
        ))}
        <Button
          className="self-start"
          size="sm"
          variant="ghost"
          data-handle="movement:add-phase"
          onClick={() =>
            commit(
              {
                ...signal,
                phases: [...signal.phases, { roads: [approaches[0]?.id ?? ""], green: 30 }],
              },
              label,
            )
          }
        >
          <Icon name="plus" />
          {t("movement.props.addPhase")}
        </Button>
      </Section>
      <Section title={t("movement.props.clearance")}>
        <FieldPair>
          <Field label={t("movement.props.amber")}>
            <NumberInput
              aria-label={t("movement.props.amber")}
              min={0}
              max={10}
              value={signal.amber}
              unit={t("unit.s")}
              onChange={(amber) => commit({ ...signal, amber }, label)}
            />
          </Field>
          <Field label={t("movement.props.allRed")}>
            <NumberInput
              aria-label={t("movement.props.allRed")}
              min={0}
              max={30}
              value={signal.allRed}
              unit={t("unit.s")}
              onChange={(allRed) => commit({ ...signal, allRed }, label)}
            />
          </Field>
        </FieldPair>
        <Field label={t("movement.props.offset")}>
          <NumberInput
            aria-label={t("movement.props.offset")}
            min={0}
            max={3600}
            value={signal.offset}
            unit={t("unit.s")}
            onChange={(offset) => commit({ ...signal, offset }, label)}
          />
        </Field>
      </Section>
      {tMs !== null && (
        <Section title={t("movement.props.lightsNow")}>
          <ul className="flex flex-col gap-1 text-12" data-handle="movement:lights">
            {approaches.map((r) => {
              const light = signalLight(signal, r.id, tMs);
              return (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{r.id}</span>
                  <span className="flex items-center gap-1.5">
                    <StatusDot state={LIGHT_STATE[light]} label={t(`movement.light.${light}`)} />
                    {t(`movement.light.${light}`)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </>
  );
}
