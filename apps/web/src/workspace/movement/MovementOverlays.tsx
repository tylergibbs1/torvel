import {
  Button,
  DockButton,
  FloatingCard,
  FloatingPill,
  Icon,
  IconButton,
  Menu,
  rampGradient,
  Select,
  Shortcut,
  Slider,
  Switch,
  Working,
} from "@torvel/ui";
import { formatClock, formatDuration } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { Anchored } from "../canvas/OverlayLayout.tsx";
import { type CommandSpec, disabledEntry, findCommand } from "../commands.tsx";
import { runCommand } from "../dispatch.ts";
import {
  PLAYBACK_SPEEDS,
  type PlaybackSpeed,
  RUN_DURATIONS,
  type RunDuration,
  useMovement,
} from "./movement-store.ts";
import { DRAW_TOOLS, TOOL } from "./tools.ts";

/** The dock's Draw button: a menu of the drawing tools; it shows the tool in hand. */
export function DrawMenu({ commands }: { commands: readonly CommandSpec[] }) {
  const tool = useMovement((s) => s.tool);
  return (
    <Menu
      align="center"
      className="min-w-56"
      trigger={
        <DockButton
          label={
            tool
              ? t("movement.drawing", { tool: t(`cmd.movement.draw.${tool}`) })
              : t("movement.draw")
          }
          icon={<Icon name={tool ? TOOL[tool].icon : "move-wall"} />}
          active={tool !== null}
          data-handle="plan:draw"
        />
      }
      entries={DRAW_TOOLS.flatMap((d) => {
        const c = findCommand(commands, `movement.draw.${d}`);
        return [
          ...(d === "road" ? [{ kind: "separator" as const }] : []),
          {
            label: c.label,
            icon: <Icon name={TOOL[d].icon} />,
            ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
            ...disabledEntry(c.enabled),
            onSelect: () => runCommand(commands, c.id),
          },
        ];
      })}
    />
  );
}

/** While a tool is in hand: what to do with it, and how to put it down. */
export function DrawHint() {
  const tool = useMovement((s) => s.tool);
  if (!tool) return null;
  return (
    <Anchored id="draw-hint">
      <FloatingPill
        className="flex items-center gap-2 px-3 py-1 text-12"
        role="status"
        data-handle="plan:draw-hint"
      >
        <Icon name={TOOL[tool].icon} className="text-faint" />
        <span className="font-medium">{t(`cmd.movement.draw.${tool}`)}</span>
        <span className="text-muted-foreground">{t(`movement.hint.${tool}`)}</span>
        <Shortcut keys="Escape" />
      </FloatingPill>
    </Anchored>
  );
}

/** The movement run: running, why it failed, or its playback controls and what it showed. */
export function PlaybackCard({ commands }: { commands: readonly CommandSpec[] }) {
  const playback = useMovement((s) => s.playback);
  const doc = useDoc();
  if (playback.kind === "none") return null;
  const close = (
    <IconButton
      size="sm"
      variant="ghost"
      label={t("movement.close")}
      icon={<Icon name="close" />}
      onClick={() => useMovement.getState().clearRun()}
    />
  );
  const rerun = findCommand(commands, "movement.run");
  return (
    <Anchored id="playback">
      <FloatingCard
        className="flex w-72 flex-col gap-2 px-3 py-2 text-12"
        role="group"
        aria-label={t("movement.playback")}
        data-handle="movement:playback"
      >
        {playback.kind === "running" && (
          <div className="flex h-7 items-center gap-2">
            <Working
              label={t("movement.running", { duration: formatDuration(playback.durationS) })}
            />
            <span className="text-muted-foreground">
              {t("movement.running", { duration: formatDuration(playback.durationS) })}
            </span>
          </div>
        )}
        {playback.kind === "failed" && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">{t("movement.failed")}</span>
              {close}
            </div>
            <p className="text-muted-foreground">{playback.message}</p>
            <RunAgain run={() => runCommand(commands, rerun.id)} enabled={rerun.enabled} />
          </>
        )}
        {playback.kind === "ready" && (
          <>
            <div className="flex items-center gap-2">
              <IconButton
                size="sm"
                label={playback.playing ? t("movement.pause") : t("movement.play")}
                icon={<Icon name={playback.playing ? "pause" : "play"} />}
                onClick={() => useMovement.getState().setPlaying(!playback.playing)}
                data-handle="movement:play"
              />
              <Slider
                className="flex-1"
                aria-label={t("movement.seek")}
                min={0}
                max={playback.endMs}
                step={100}
                value={playback.tMs}
                onValueChange={(v) =>
                  useMovement.getState().seek(typeof v === "number" ? v : (v[0] ?? 0))
                }
              />
              {close}
            </div>
            <div className="flex items-center justify-between gap-2 font-mono whitespace-nowrap tnum text-muted-foreground">
              <span>
                {t("movement.time", {
                  now: formatClock(playback.tMs / 1000),
                  end: formatClock(playback.endMs / 1000),
                })}
              </span>
              <SpeedSelect />
            </div>
            <Summary />
            {playback.result.pedestrians?.density.meanPerM2 && <DensityRow />}
            {playback.drawn !== doc.movement && (
              <div className="flex flex-col gap-1.5 border-t border-line pt-2">
                <span className="text-muted-foreground">{t("movement.stale")}</span>
                <RunAgain run={() => runCommand(commands, rerun.id)} enabled={rerun.enabled} />
              </div>
            )}
          </>
        )}
      </FloatingCard>
    </Anchored>
  );
}

function RunAgain({ run, enabled }: { run: () => void; enabled: CommandSpec["enabled"] }) {
  const duration = useMovement((s) => s.durationS);
  return (
    <div className="flex items-center gap-2">
      <Select<`${RunDuration}`>
        className="flex-1"
        aria-label={t("movement.duration")}
        value={`${duration}`}
        onValueChange={(v) => useMovement.getState().setDuration(Number(v) as RunDuration)}
        items={RUN_DURATIONS.map((d) => ({ value: `${d}` as const, label: formatDuration(d) }))}
      />
      <Button
        size="sm"
        variant="secondary"
        onClick={run}
        {...(enabled.ok ? {} : { disabledReason: enabled.reason })}
      >
        {t("movement.rerun")}
      </Button>
    </div>
  );
}

function SpeedSelect() {
  const speed = useMovement((s) => s.speed);
  return (
    <Select<`${PlaybackSpeed}`>
      appearance="ghost"
      aria-label={t("movement.speed")}
      value={`${speed}`}
      onValueChange={(v) => useMovement.getState().setSpeed(Number(v) as PlaybackSpeed)}
      items={PLAYBACK_SPEEDS.map((s) => ({
        value: `${s}` as const,
        label: t("movement.speedValue", { n: s }),
      }))}
    />
  );
}

function Summary() {
  const playback = useMovement((s) => s.playback);
  if (playback.kind !== "ready") return null;
  const { pedestrians: p, traffic: v } = playback.result;
  return (
    <ul className="flex flex-col gap-0.5 text-muted-foreground">
      {p && (
        <li>
          {t("movement.summary.walkers", { exited: p.exited, spawned: p.spawned })}
          {p.travelTimeS.count > 0 &&
            ` · ${t("movement.summary.travel", { time: formatDuration(p.travelTimeS.mean) })}`}
        </li>
      )}
      {p?.services.map((s) => (
        <li key={s.id}>
          {t("movement.summary.service", {
            id: s.id,
            wait: formatDuration(s.meanWaitS),
            line: s.maxLine,
          })}
        </li>
      ))}
      {v && (
        <li>
          {t("movement.summary.vehicles", { exited: v.exited, entered: v.entered })}
          {v.travelTimeS.count > 0 &&
            ` · ${t("movement.summary.travel", { time: formatDuration(v.travelTimeS.mean) })}`}
        </li>
      )}
    </ul>
  );
}

function DensityRow() {
  const on = useMovement((s) => s.density);
  const playback = useMovement((s) => s.playback);
  const grid = playback.kind === "ready" ? playback.result.pedestrians?.density : undefined;
  const top = Math.max(0.25, ...(grid?.meanPerM2 ?? [0]));
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2">
      <div className="flex items-center justify-between gap-2">
        <span>{t("movement.density")}</span>
        <Switch
          checked={on}
          onCheckedChange={() => useMovement.getState().toggleDensity()}
          aria-label={t("movement.density")}
        />
      </div>
      {on && (
        <div className="flex flex-col gap-1">
          <span className="h-2 rounded-sm" style={{ background: rampGradient("sequential") }} />
          <span className="flex justify-between font-mono tnum text-faint">
            <span>0</span>
            <span>{t("movement.densityTop", { n: top.toFixed(2) })}</span>
          </span>
          {grid && (
            <span className="text-faint">
              {t("movement.densityPeak", {
                n: grid.peak.perM2.toFixed(1),
                at: formatClock(grid.peak.atMs / 1000),
              })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
