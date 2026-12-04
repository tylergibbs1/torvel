import {
  ChevronFirst,
  ChevronsLeft,
  ChevronsRight,
  type LucideIcon,
  Pause,
  Play,
  Radio,
  Rewind,
  Scan,
  StepBack,
  StepForward,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ServerConnection } from "../../data/source.ts";
import type { RunStatus } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { TimelineCommandId } from "../command-ids.ts";
import type { CommandSpec, Enabled } from "../commands.tsx";
import type { TimelineView } from "./time-window.ts";
import {
  canSeek,
  fitRun,
  followLive,
  isFollowing,
  panBy,
  pause,
  playForward,
  playPause,
  playReverse,
  stepBack,
  stepForward,
  toStart,
  zoomBy,
} from "./timeline-store.ts";

/** Zoom per keypress: two presses halve or double the span. */
export const KEY_ZOOM = Math.SQRT1_2;
/** Pan per keypress, as a share of the window. */
export const KEY_PAN = 0.2;

const OK: Enabled = { ok: true };
const no = (reason: string): Enabled => ({ ok: false, reason });

/** Why the timeline cannot move the playhead for a run in `status` (offline: no server to ask). */
export function seekEnabled(status: RunStatus | null, connection: ServerConnection): Enabled {
  if (canSeek(status)) return connection === "offline" ? no(t("timeline.offlineReason")) : OK;
  if (status === "cancelled") return no(t("timeline.stoppedReason"));
  if (status === "failed") return no(t("timeline.failedReason"));
  if (status === "starting") return no(t("run.startingReason"));
  return no(t("timeline.noRunReason"));
}

/** Whether there is a recorded run to look at (zoom, pan), even one that can no longer move. */
export function viewEnabled(status: RunStatus | null): Enabled {
  return status === null || status === "ready" || status === "starting"
    ? no(t("timeline.noRunReason"))
    : OK;
}

type TimelineCommand = Omit<CommandSpec, "keys"> & { id: TimelineCommandId };

/**
 * The run timeline's commands: playback (Space, J/K/L, ←/→, Home), view (zoom, pan, fit, Live
 * follow). Their keys only work with focus in the timeline or the run strip (key-scope.ts); ⌘K and
 * the native menu run them from anywhere.
 */
export function timelineCommands(
  status: RunStatus | null,
  view: TimelineView,
  connection: ServerConnection,
): TimelineCommand[] {
  const seek = seekEnabled(status, connection);
  const look = viewEnabled(status);
  const running = status === "running";
  const c = (
    id: TimelineCommandId,
    icon: LucideIcon,
    enabled: Enabled,
    run: () => void,
    extra: Partial<TimelineCommand> = {},
  ): TimelineCommand => ({ id, label: t(`cmd.${id}`), icon, scope: "run", enabled, run, ...extra });
  return [
    c("timeline.playPause", running ? Pause : Play, seek, playPause, {
      label: running ? t("cmd.run.pause") : t("cmd.timeline.playPause"),
    }),
    c("timeline.playReverse", Rewind, seek, playReverse),
    c("timeline.pause", Pause, seek, pause),
    c("timeline.playForward", Play, seek, playForward),
    c("timeline.stepBack", StepBack, seek, stepBack),
    c("timeline.stepForward", StepForward, seek, stepForward),
    c("timeline.toStart", ChevronFirst, seek, toStart),
    c("timeline.panBack", ChevronsLeft, look, () => panBy(-KEY_PAN), { scope: "ui" }),
    c("timeline.panForward", ChevronsRight, look, () => panBy(KEY_PAN), { scope: "ui" }),
    c("timeline.zoomIn", ZoomIn, look, () => zoomBy(KEY_ZOOM), { scope: "ui" }),
    c("timeline.zoomOut", ZoomOut, look, () => zoomBy(1 / KEY_ZOOM), { scope: "ui" }),
    c("timeline.zoomFit", Scan, look, fitRun, { scope: "ui" }),
    c("timeline.follow", Radio, look, followLive, { scope: "ui", checked: isFollowing(view) }),
  ];
}
