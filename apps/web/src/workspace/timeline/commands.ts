import type { IconName } from "@torvel/ui";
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

/** The statuses with a recorded run to look at, even one that can no longer move. */
const RECORDED: { readonly [S in RunStatus]: boolean } = {
  ready: false,
  starting: false,
  running: true,
  paused: true,
  completed: true,
  cancelled: true,
  failed: true,
};

/** Whether there is a recorded run to look at (zoom, pan), even one that can no longer move. */
export function viewEnabled(status: RunStatus | null): Enabled {
  return status !== null && RECORDED[status] ? OK : no(t("timeline.noRunReason"));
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
    icon: IconName,
    enabled: Enabled,
    run: () => void,
    extra: Partial<TimelineCommand> = {},
  ): TimelineCommand => ({ id, label: t(`cmd.${id}`), icon, scope: "run", enabled, run, ...extra });
  return [
    c("timeline.playPause", running ? "pause" : "play", seek, playPause, {
      label: running ? t("cmd.run.pause") : t("cmd.timeline.playPause"),
    }),
    c("timeline.playReverse", "rewind", seek, playReverse),
    c("timeline.pause", "pause", seek, pause),
    c("timeline.playForward", "play", seek, playForward),
    c("timeline.stepBack", "step-back", seek, stepBack),
    c("timeline.stepForward", "step-forward", seek, stepForward),
    c("timeline.toStart", "to-start", seek, toStart),
    c("timeline.panBack", "chevrons-left", look, () => panBy(-KEY_PAN), { scope: "ui" }),
    c("timeline.panForward", "chevrons-right", look, () => panBy(KEY_PAN), { scope: "ui" }),
    c("timeline.zoomIn", "zoom-in", look, () => zoomBy(KEY_ZOOM), { scope: "ui" }),
    c("timeline.zoomOut", "zoom-out", look, () => zoomBy(1 / KEY_ZOOM), { scope: "ui" }),
    c("timeline.zoomFit", "fit", look, fitRun, { scope: "ui" }),
    c("timeline.follow", "live", look, followLive, { scope: "ui", checked: isFollowing(view) }),
  ];
}
