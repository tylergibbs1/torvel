import {
  cx,
  Dialog,
  IconButton,
  Menu,
  type MenuEntry,
  Popover,
  Pressable,
  Select,
  Separator,
  Shortcut,
  StatusDot,
  Tooltip,
} from "@unbuilt/ui";
import { Check, Ellipsis, Search, ShieldCheck } from "lucide-react";
import { type ReactElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { source } from "../data/source.ts";
import type { RunSpeed } from "../data/types.ts";
import { formatClock } from "../lib/format.ts";
import { t } from "../locales/t.ts";
import { useAgentTokens } from "../state/agent-store.ts";
import { useDirty, useModel } from "../state/model-store.ts";
import { useRun } from "../state/run-store.ts";
import { useUi } from "../state/ui-store.ts";
import { AgentAccessPanel } from "./agent/AgentAccessPanel.tsx";
import { agentChip } from "./agent/agent-actions.ts";
import { CommandIconButton, CommandTextButton } from "./CommandButton.tsx";
import { type CommandSpec, findCommand } from "./commands.tsx";
import { type ToolbarFit, type ToolbarItem, toolbarFit } from "./toolbar-layout.ts";

const SPEEDS: readonly RunSpeed[] = [1, 2, 10, 100, 1000, "virtual"];
const speedLabel = (s: RunSpeed) =>
  s === "virtual" ? t("speed.virtual") : t("speed.factor", { n: s });

export function Toolbar({ commands }: { commands: readonly CommandSpec[] }) {
  const project = useModel((s) => s.project);
  const dirty = useDirty();
  const scenario = useUi((s) => s.scenario);
  const setScenario = useUi((s) => s.setScenario);
  const palette = findCommand(commands, "view.commandPalette");
  const { ref, fit } = useToolbarFit();
  const [agentOpen, setAgentOpen] = useState(false);
  const chip = agentChip(source.agents, useAgentTokens());
  const shows = (item: ToolbarItem) => !fit.collapsed.has(item);

  return (
    <header
      ref={ref}
      className="flex h-11 shrink-0 items-center gap-2 bg-canvas ps-3 pe-2"
      data-handle="toolbar"
    >
      <div className="flex min-w-16 shrink items-center gap-2.5">
        <Logo />
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="truncate text-13 font-semibold" title={project.name}>
            {project.name}
          </h1>
          <Tooltip content={dirty ? t("toolbar.unsaved") : t("toolbar.saved")} shortcut="Mod+S">
            <span
              className="flex items-center gap-1 font-mono text-11 text-faint tnum"
              data-handle="toolbar:revision"
            >
              {t("toolbar.revision", { n: project.revision })}
              {dirty && (
                <span
                  className="size-1.5 rounded-full bg-accent"
                  role="img"
                  aria-label={t("toolbar.unsaved")}
                />
              )}
            </span>
          </Tooltip>
        </div>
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
            ? t("scenario.changes", { n: s.overrides.length })
            : t("scenario.base"),
        }))}
        className="max-w-56 min-w-0 shrink"
        popupClassName="w-max min-w-(--anchor-width) max-w-80"
      />

      {shows("history") && (
        <div className="flex shrink-0 items-center gap-0.5">
          <CommandIconButton command={findCommand(commands, "edit.undo")} />
          <CommandIconButton command={findCommand(commands, "edit.redo")} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 justify-center">
        <RunControls commands={commands} fit={fit} />
      </div>

      {shows("search") &&
        (shows("searchLabel") ? (
          <Pressable
            variant="field"
            className="w-56 shrink-0 shadow-control"
            onClick={palette.run}
            data-handle="toolbar:view.commandPalette"
          >
            <Search className="size-3.5" aria-hidden />
            <span className="flex-1 text-start">{t("toolbar.search")}</span>
            {palette.keys[0] && <Shortcut keys={palette.keys[0]} />}
          </Pressable>
        ) : (
          <CommandIconButton command={palette} />
        ))}

      {shows("agent") && (
        <AgentAccess
          trigger={
            <Pressable variant="trigger" className="shrink-0" data-handle="toolbar:agent">
              <ShieldCheck className="size-3.5 text-busy" aria-hidden />
              {chip}
            </Pressable>
          }
        />
      )}
      {shows("theme") && <CommandIconButton command={findCommand(commands, "view.theme")} />}
      {fit.overflow && (
        <OverflowMenu commands={commands} fit={fit} onAgent={() => setAgentOpen(true)} />
      )}
      <Dialog open={agentOpen} onOpenChange={setAgentOpen} title={t("agent.title")}>
        <div className="p-4 pt-2">
          <AgentAccessPanel />
        </div>
      </Dialog>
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

/** Everything the toolbar had no room for, so no control becomes unreachable. */
function OverflowMenu({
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
  const groups: MenuEntry[][] = [];
  const c = fit.collapsed;
  if (c.has("history"))
    groups.push([
      commandEntry(findCommand(commands, "edit.undo")),
      commandEntry(findCommand(commands, "edit.redo")),
    ]);
  if (c.has("speed"))
    groups.push(
      SPEEDS.map((s) => ({
        label: t("speed.label", { speed: speedLabel(s) }),
        icon: s === speed ? <Check /> : <span className="size-3.5" aria-hidden />,
        onSelect: () => setSpeed(s),
      })),
    );
  const rest: MenuEntry[] = [];
  if (c.has("search")) rest.push(commandEntry(findCommand(commands, "view.commandPalette")));
  if (c.has("agent"))
    rest.push({ label: t("agent.title"), icon: <ShieldCheck />, onSelect: onAgent });
  if (c.has("theme")) rest.push(commandEntry(findCommand(commands, "view.theme")));
  if (rest.length) groups.push(rest);

  const entries = groups.flatMap((g, i): MenuEntry[] =>
    i === 0 ? g : [{ kind: "separator" }, ...g],
  );
  return (
    <Menu
      align="end"
      className="min-w-56"
      trigger={
        <IconButton
          label={t("toolbar.more")}
          icon={<Ellipsis />}
          className="shrink-0"
          data-handle="toolbar:more"
        />
      }
      entries={entries}
    />
  );
}

function commandEntry(c: CommandSpec): MenuEntry {
  const Icon = c.icon;
  return {
    label: c.label,
    icon: <Icon />,
    ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
    disabled: !c.enabled.ok,
    onSelect: c.run,
  };
}

function Logo() {
  return (
    <svg viewBox="0 0 20 20" className="size-5 text-fg" aria-label={t("app.name")} role="img">
      <rect
        x="2.5"
        y="2.5"
        width="15"
        height="15"
        rx="3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M6.5 6.5v4.25a3.5 3.5 0 0 0 7 0V6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="13.5" cy="6.5" r="1.25" fill="var(--accent)" />
    </svg>
  );
}

function RunControls({ commands, fit }: { commands: readonly CommandSpec[]; fit: ToolbarFit }) {
  const status = useRun((s) => s.slow?.status ?? "ready");
  const time = useRun((s) => s.slow?.time ?? 0);
  const speed = useRun((s) => s.speed);
  const setSpeed = useRun((s) => s.setSpeed);
  const toggle = findCommand(commands, "run.toggle");
  const running = status === "running";
  const active = running || status === "paused";
  const ToggleIcon = toggle.icon;

  return (
    <div className="flex min-w-0 items-center gap-1">
      <CommandTextButton
        command={toggle}
        variant={running ? "secondary" : "run"}
        className="w-20 shrink-0"
      >
        <ToggleIcon className="fill-current" />
        {running ? t("run.pause") : status === "paused" ? t("run.resume") : t("run.run")}
      </CommandTextButton>
      <CommandIconButton command={findCommand(commands, "run.step")} />
      <CommandIconButton command={findCommand(commands, "run.stop")} />

      {!fit.collapsed.has("speed") && (
        <Menu
          align="center"
          trigger={
            <Pressable
              variant="trigger"
              className="ms-1 shrink-0 font-mono tnum"
              aria-label={t("speed.label", { speed: speedLabel(speed) })}
              data-handle="toolbar:speed"
            >
              {speed === "virtual" ? t("speed.virtualShort") : speedLabel(speed)}
            </Pressable>
          }
          entries={SPEEDS.map((s) => ({ label: speedLabel(s), onSelect: () => setSpeed(s) }))}
        />
      )}

      <div
        className="ms-1 flex h-7 shrink-0 items-center gap-2 rounded-control bg-control px-2.5 shadow-control"
        data-handle="toolbar:clock"
      >
        <StatusDot
          state={running ? "busy" : status === "paused" ? "blocked" : "idle"}
          pulse={running}
        />
        <span
          className={cx(
            "text-12 text-muted-foreground",
            fit.collapsed.has("clockLabel") && "sr-only",
          )}
        >
          {t("toolbar.modelTime")}
        </span>
        <span className={cx("font-mono text-12 tnum", active ? "text-fg" : "text-faint")}>
          {formatClock(time)}
        </span>
      </div>
    </div>
  );
}

/** The agent chip's popover. */
function AgentAccess({ trigger }: { trigger: ReactElement }) {
  return (
    <Popover align="end" className="w-80" trigger={trigger}>
      <div className="flex flex-col gap-3">
        <div className="text-13 font-medium">{t("agent.title")}</div>
        <AgentAccessPanel />
      </div>
    </Popover>
  );
}
