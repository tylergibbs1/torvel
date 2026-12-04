import { Button } from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { findCommand, useCommands } from "../commands.tsx";
import { Anchored } from "./OverlayLayout.tsx";

/**
 * Layout and 3D with no blocks: one line saying where blocks come from, and the way there.
 * The dock stays (its commands disable themselves); the colour legend hides with no objects.
 */
export function EmptyView({ canvas }: { canvas: "plan" | "scene" }) {
  const go = findCommand(useCommands(), "view.process");
  return (
    <Anchored id="empty">
      <div
        className="pointer-events-auto flex flex-col items-center gap-2 text-center"
        data-handle={`${canvas}:empty`}
      >
        <p className="text-13 text-muted-foreground">
          {t(canvas === "plan" ? "spatial.emptyPlan" : "spatial.emptyScene")}
        </p>
        <Button variant="secondary" size="sm" onClick={go.run}>
          {go.label}
        </Button>
      </div>
    </Anchored>
  );
}
