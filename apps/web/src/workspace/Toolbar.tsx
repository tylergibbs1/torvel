import {
  Badge,
  Button,
  cx,
  Icon,
  IconButton,
  Logo,
  Menu,
  type MenuEntry,
  Popover,
  Pressable,
  Select,
  Separator,
  Shortcut,
  SwapLabel,
  Tooltip,
} from "@torvel/ui";
import { type ReactElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { source } from "../data/source.ts";
import type { RunSpeed } from "../data/types.ts";
import { t } from "../locales/t.ts";
import { useAgentActivity, useAgentTokens } from "../state/agent-store.ts";
import { useDirty, useModel } from "../state/model-store.ts";
import { useRunPhase } from "../state/run-phase.ts";
import { useRun } from "../state/run-store.ts";
import { useUi } from "../state/ui-store.ts";
import { AgentAccessPanel } from "./agent/AgentAccessPanel.tsx";
import { agentChip } from "./agent/agent-actions.ts";
import { pendingApprovals } from "./agent/pending.ts";
import { CommandIconButton, CommandTextButton } from "./CommandButton.tsx";
import { type CommandSpec, disabledEntry, findCommand } from "./commands.tsx";
import { FittedDialog } from "./FittedDialog.tsx";
import type { CommandId } from "./keymap.ts";
import { ProjectMenu } from "./ProjectMenu.tsx";
import { INSET_PADDING, useTitlebarInset } from "./titlebar.ts";
import { runCluster, type ToolbarFit, type ToolbarItem, toolbarFit } from "./toolbar-layout.ts";

const SPEEDS: readonly RunSpeed[] = [1, 2, 10, 100, 1000, "virtual"];
const speedLabel = (s: RunSpeed) =>
  s === "virtual" ? t("speed.virtual") : t("speed.factor", { n: s });
/** The speed button's text for every speed, keyed as `String(speed)`, so it is sized by the widest. */
const SPEED_SHORT = (): Record<string, string> =>
  Object.fromEntries(
    SPEEDS.map((s) => [String(s), s === "virtual" ? t("speed.virtualShort") : speedLabel(s)]),
  );

export function Toolbar({ commands }: { commands: readonly CommandSpec[] }) {
  const project = useModel((s) => s.project);
  const access = useModel((s) => s.access);
  const dirty = useDirty();
  const scenario = useUi((s) => s.scenario);
  const setScenario = useUi((s) => s.setScenario);
  const palette = findCommand(commands, "view.commandPalette");
  const { ref, fit } = useToolbarFit();
  const agentOpen = useUi((s) => s.modal.kind === "agent");
  const setAgentOpen = useUi((s) => s.setAgentOpen);
  const activity = useAgentActivity();
  const chip = agentChip(source.agents, useAgentTokens(), activity);
  const waiting = pendingApprovals(activity).count;
  const shows = (item: ToolbarItem) => !fit.collapsed.has(item);
  const inset = useTitlebarInset();

  // In the desktop app the toolbar is the window's title bar: its background drags the window.
  return (
    <header
      ref={ref}
      // Three columns, the outer two equal: Run sits at the toolbar's centre whatever the sides
      // hold, so a longer project name or agent chip never moves it.
      className={`grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 bg-canvas app-drag ${INSET_PADDING[inset]}`}
      data-handle="toolbar"
      data-titlebar={inset}
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-16 shrink items-center gap-2.5">
          <Logo size={20} label={t("app.name")} className="text-fg" />
          <Tooltip
            content={t(dirty ? "toolbar.titleUnsaved" : "toolbar.titleSaved", {
              n: project.revision,
            })}
            shortcut="Mod+S"
          >
            <h1 className="flex min-w-0 text-13 font-semibold app-no-drag">
              <ProjectMenu
                commands={commands}
                trigger={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-1.5 min-w-0 gap-1.5 px-1.5 text-13 font-semibold text-fg"
                    aria-label={t("projects.switchLabel", { name: project.name })}
                    data-handle="toolbar:project"
                  >
                    <span className="truncate">{project.name}</span>
                    {/* Always laid out, shown only while unsaved: the first edit moves nothing. */}
                    <span
                      className={cx(
                        "size-1.5 shrink-0 rounded-full bg-warning",
                        !dirty && "invisible",
                      )}
                      {...(dirty
                        ? { role: "img", "aria-label": t("toolbar.unsaved") }
                        : { "aria-hidden": true })}
                    />
                    <Icon name="chevron-down" className="size-3 shrink-0 text-muted-foreground" />
                  </Button>
                }
              />
            </h1>
          </Tooltip>
          {/* Fixed for the page's life (switching projects reloads it), so it shifts nothing. */}
          {access.kind === "view" && (
            <Tooltip content={t("viewer.badgeHelp")}>
              <span className="flex shrink-0 app-no-drag" data-handle="toolbar:read-only">
                <Badge>
                  <Icon name="lock" className="size-3" />
                  {t("viewer.badge")}
                </Badge>
              </span>
            </Tooltip>
          )}
        </div>

        <Separator orientation="vertical" className="mx-1 h-5 data-vertical:self-center" />

        <Select
          aria-label={t("toolbar.scenario")}
          appearance="ghost"
          value={scenario}
          onValueChange={setScenario}
          items={project.scenarios.map((s) => ({
            value: s.id,
            label: s.name,
            hint: s.overrides.length
              ? t("scenario.changes", { count: s.overrides.length })
              : t("scenario.base"),
          }))}
          className="max-w-56 min-w-0 shrink"
          popupClassName="w-max min-w-(--anchor-width) max-w-80"
        />
      </div>

      <RunControls commands={commands} fit={fit} />

      <div className="flex min-w-0 items-center justify-end gap-2">
        {shows("search") &&
          (shows("searchLabel") ? (
            <Pressable
              variant="field"
              className="w-56 shrink-0 shadow-control"
              onClick={palette.run}
              data-handle="toolbar:view.commandPalette"
            >
              <Icon name="search" />
              <span className="flex-1 text-start">{t("toolbar.search")}</span>
              {palette.keys[0] && <Shortcut keys={palette.keys[0]} />}
            </Pressable>
          ) : (
            <CommandIconButton command={palette} />
          ))}

        {shows("agent") && (
          <AgentAccess
            trigger={
              <Pressable
                variant="trigger"
                // A fixed width: "No agents" becoming "claude · 2 waiting" moves nothing beside it.
                className="w-40 shrink-0 justify-start"
                data-handle="toolbar:agent"
                aria-label={t("agent.chipLabel", { chip })}
              >
                {/* Neutral (green means Run); amber while approvals wait, like every pending mark. */}
                <Icon
                  name="shield-check"
                  className={waiting > 0 ? "size-3.5 shrink-0 text-warning" : "size-3.5 shrink-0"}
                  aria-hidden
                />
                <span className="truncate">{chip}</span>
              </Pressable>
            }
          />
        )}
        <MoreMenu commands={commands} fit={fit} onAgent={() => setAgentOpen(true)} />
        <FittedDialog open={agentOpen} onOpenChange={setAgentOpen} title={t("agent.title")}>
          <div className="p-4 pt-2">
            <AgentAccessPanel />
          </div>
        </FittedDialog>
      </div>
    </header>
  );
}

/** Measures the toolbar's own width, so browser zoom and small windows collapse it alike. */
function useToolbarFit(): { ref: RefObject<HTMLElement | null>; fit: ToolbarFit } {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, fit: toolbarFit(width) };
}

/** Commands kept out of the toolbar at rest (density.md item 5), always one click away here. */
const MORE: readonly (readonly CommandId[])[] = [
  ["edit.insert", "edit.undo", "edit.redo"],
  ["view.toggleProperties", "view.togglePalette", "view.toggleDock", "view.toggleProjects"],
  ["view.settings", "view.theme", "view.shortcuts"],
];

/** The More menu: the commands above, plus whatever the toolbar had no room for. */
function MoreMenu({
  commands,
  fit,
  onAgent,
}: {
  commands: readonly CommandSpec[];
  fit: ToolbarFit;
  onAgent: () => void;
}) {
  const speed = useRun((s) => s.speed);
  const setSpeed = useRun((s) => s.setSpeed);
  const runLive = runCluster(useRunPhase()).extras;
  const c = fit.collapsed;
  const groups: MenuEntry[][] = MORE.map((ids) =>
    ids.map((id) => commandEntry(findCommand(commands, id))),
  );
  if (c.has("speed") && runLive)
    groups.push(
      SPEEDS.map((s) => ({
        kind: "radio",
        label: t("speed.label", { speed: speedLabel(s) }),
        checked: s === speed,
        onSelect: () => setSpeed(s),
      })),
    );
  const rest: MenuEntry[] = [];
  if (c.has("search")) rest.push(commandEntry(findCommand(commands, "view.commandPalette")));
  if (c.has("agent"))
    rest.push({ label: t("agent.title"), icon: <Icon name="shield-check" />, onSelect: onAgent });
  if (rest.length) groups.push(rest);

  const entries = groups.flatMap((g, i): MenuEntry[] =>
    i === 0 ? g : [{ kind: "separator" }, ...g],
  );
  return (
    <Menu
      align="end"
      className="min-w-60"
      trigger={
        <IconButton
          label={t("toolbar.more")}
          icon={<Icon name="more" />}
          className="shrink-0"
          data-handle="toolbar:more"
        />
      }
      entries={entries}
    />
  );
}

function commandEntry(c: CommandSpec): MenuEntry {
  return {
    label: c.label,
    icon: <Icon name={c.icon} />,
    ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
    ...disabledEntry(c.enabled),
    onSelect: c.run,
  };
}

/**
 * Run, then Step, Stop and speed while a run is live (AnyLogic shows run controls with the run).
 * Their slot is always laid out and only hidden at rest, so Run never moves when a run starts.
 */
function RunControls({ commands, fit }: { commands: readonly CommandSpec[]; fit: ToolbarFit }) {
  const cluster = runCluster(useRunPhase());
  const speed = useRun((s) => s.speed);
  const setSpeed = useRun((s) => s.setSpeed);
  const toggle = findCommand(commands, "run.toggle");
  const runExtras = cluster.extras;

  return (
    <div className="flex min-w-0 items-center gap-1">
      <CommandTextButton
        command={toggle}
        variant={cluster.toggle === "pause" ? "secondary" : "run"}
        // The variant flips between neutral and green as the run pauses: a colour transition
        // would pass through white-on-grey (1.2:1), so colours change at once.
        // Icon first, then a label as wide as the widest it can show: "Run" turning into "Pause"
        // or "Resume" moves neither the button nor its icon, and clips nothing in any locale.
        className="shrink-0 justify-start transition-[box-shadow,translate]"
      >
        <Icon name={toggle.icon} />
        <SwapLabel
          labels={{ run: t("run.run"), pause: t("run.pause"), resume: t("run.resume") }}
          show={cluster.toggle}
        />
      </CommandTextButton>
      {/* A finished, stopped or failed run has nothing to step or stop: Run alone starts again. */}
      <div
        className={`flex items-center gap-1 ${runExtras ? "" : "invisible"}`}
        inert={!runExtras}
        data-handle="toolbar:run-extras"
      >
        <CommandIconButton command={findCommand(commands, "run.step")} />
        <CommandIconButton command={findCommand(commands, "run.stop")} />
        {!fit.collapsed.has("speed") && (
          <Menu
            align="center"
            trigger={
              <Pressable
                variant="trigger"
                className="ms-1 shrink-0 justify-center font-mono tnum"
                aria-label={t("speed.label", { speed: speedLabel(speed) })}
                data-handle="toolbar:speed"
              >
                <SwapLabel labels={SPEED_SHORT()} show={String(speed)} />
              </Pressable>
            }
            entries={SPEEDS.map((s) => ({
              kind: "radio",
              label: speedLabel(s),
              checked: s === speed,
              onSelect: () => setSpeed(s),
            }))}
          />
        )}
      </div>
    </div>
  );
}

/** The agent chip's popover. */
function AgentAccess({ trigger }: { trigger: ReactElement }) {
  return (
    <Popover align="end" className="w-96" trigger={trigger}>
      <div className="flex flex-col gap-3">
        <div className="text-13 font-semibold">{t("agent.title")}</div>
        <AgentAccessPanel />
      </div>
    </Popover>
  );
}
