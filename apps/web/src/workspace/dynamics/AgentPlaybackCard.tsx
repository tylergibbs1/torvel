import { FloatingCard, Icon, IconButton, type SceneTheme, Slider } from "@torvel/ui";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { Anchored } from "../canvas/OverlayLayout.tsx";
import { SERIES } from "../results/series.ts";
import { laneColour } from "./AgentsLayer.tsx";
import { useAgentPlayback } from "./agent-playback.ts";

/** Play, pause and seek the agents of the last Dynamics run, with what each colour means. */
export function AgentPlaybackCard({ theme }: { theme: SceneTheme }) {
  const playback = useAgentPlayback((s) => s.playback);
  if (playback.kind !== "ready") return null;
  const { track, endMs, tMs, playing, stop, units } = playback;
  const now = endMs > 0 ? (tMs / endMs) * stop : 0;
  const named = track.states.slice(0, SERIES.length);
  const others = track.states.length > named.length;
  return (
    <Anchored id="agents">
      <FloatingCard
        className="flex w-72 flex-col gap-2 px-3 py-2 text-12"
        role="group"
        aria-label={t("dynamics.agents.title")}
        data-handle="dynamics:agents"
      >
        <div className="flex items-center gap-2">
          <IconButton
            size="sm"
            label={playing ? t("dynamics.agents.pause") : t("dynamics.agents.play")}
            icon={<Icon name={playing ? "pause" : "play"} />}
            onClick={() => useAgentPlayback.getState().setPlaying(!playing)}
          />
          <Slider
            className="flex-1"
            aria-label={t("dynamics.agents.seek")}
            min={0}
            max={endMs}
            step={Math.max(1, endMs / 1000)}
            value={tMs}
            onValueChange={(v) =>
              useAgentPlayback.getState().seek(typeof v === "number" ? v : (v[0] ?? 0))
            }
          />
          <IconButton
            size="sm"
            variant="ghost"
            label={t("dynamics.agents.close")}
            icon={<Icon name="close" />}
            onClick={() => useAgentPlayback.getState().clear()}
          />
        </div>
        <span className="font-mono whitespace-nowrap tnum text-muted-foreground">
          {t("dynamics.agents.time", {
            now: trimmed(now, 1),
            end: trimmed(stop, 1),
            units,
          })}
        </span>
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {named.map((state, lane) => (
            <li key={state} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: laneColour(theme, lane) }}
              />
              {state.replace(".", " · ")}
            </li>
          ))}
          {others && (
            <li className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: laneColour(theme, SERIES.length) }}
              />
              {t("dynamics.agents.otherStates")}
            </li>
          )}
        </ul>
        {!track.log.complete && (
          <p className="text-muted-foreground">{t("dynamics.agents.partial")}</p>
        )}
      </FloatingCard>
    </Anchored>
  );
}
