import { DockSeparator, FloatingDock } from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { useViewLayout } from "../../state/view-layout.ts";
import { ColourByMenu } from "../colour-by/ColourBy.tsx";
import { useCommands } from "../commands.tsx";
import { DockCommand } from "./DockCommand.tsx";
import { Anchored } from "./OverlayLayout.tsx";
import { visibilityClass } from "./overlays.tsx";
import { effectiveTier, useSpatial } from "./spatial-store.ts";

/**
 * The 3D dock: camera, display and layer controls. In split view it is the one dock for both
 * panes (navigation is synced, and the plan follows the scene's "Colour by").
 */
export function SceneDock({ interactive }: { interactive: boolean }) {
  const commands = useCommands();
  const projection = useSpatial((s) => s.projection);
  const labels = useSpatial((s) => s.labels);
  const tier = useSpatial(effectiveTier);
  const followAgent = useSpatial((s) => s.followAgent);
  const hudOpen = useSpatial((s) => s.hudOpen);
  const split = useViewLayout((s) => s.split);
  return (
    <Anchored
      id="dock"
      className={`transition-opacity duration-150 ${visibilityClass(interactive ? "shown" : "faded")}`}
    >
      <FloatingDock label={t("spatial.dock")}>
        <DockCommand
          commands={commands}
          id="camera.projection"
          active={projection === "orthographic"}
        />
        <DockCommand commands={commands} id="camera.topView" />
        <DockCommand commands={commands} id="camera.orbitLeft" />
        <DockCommand commands={commands} id="camera.orbitRight" />
        <DockCommand commands={commands} id="camera.fitScene" />
        <DockCommand commands={commands} id="camera.frameSelection" />
        <DockSeparator />
        <DockCommand commands={commands} id="movement.run" />
        <ColourByMenu canvas="scene" />
        <DockCommand commands={commands} id="view.labels" active={labels} />
        <DockCommand commands={commands} id="view.quality" active={tier === "high"} />
        <DockCommand commands={commands} id="camera.followAgent" active={followAgent} />
        <DockSeparator />
        <DockCommand commands={commands} id="view.split" active={split} />
        <DockCommand commands={commands} id="view.shortcuts" active={hudOpen} />
      </FloatingDock>
    </Anchored>
  );
}
