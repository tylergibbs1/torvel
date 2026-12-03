import { cx, ResizableHandle, ResizablePanel } from "@unbuilt/ui";
import type { ReactNode } from "react";
import { PANEL_REGISTRY, type PanelId, panelSize } from "../state/panels.ts";
import { useUi } from "../state/ui-store.ts";

/**
 * A shadcn ResizablePanel whose pixel size is owned by the panels reducer: it starts at the
 * persisted size, honours the registry's min/max, and reports drags back to the reducer.
 */
export function RegisteredPanel({
  id,
  children,
  className,
}: {
  id: PanelId;
  children: ReactNode;
  className?: string;
}) {
  const spec = PANEL_REGISTRY.find((p) => p.id === id);
  const size = useUi.getState().panels;
  const dispatch = useUi((s) => s.dispatchPanels);
  return (
    <ResizablePanel
      id={id}
      defaultSize={panelSize(size, id)}
      {...(spec ? { minSize: spec.min, maxSize: spec.max } : {})}
      onResize={(s) => dispatch({ type: "resize", id, size: s.inPixels })}
      {...(className ? { className } : {})}
    >
      {children}
    </ResizablePanel>
  );
}

/**
 * A workspace panel drawn as a Graphite card on the canvas. The inset leaves room for the card's
 * ring and drop shadow, which the resizable panel would otherwise clip, and makes the gutter
 * between neighbouring cards. The stage (centre workspace) gets the 16 px top-left corner.
 */
export function PanelCard({ children, stage = false }: { children: ReactNode; stage?: boolean }) {
  return (
    <div className="h-full p-0.75">
      <div
        className={cx(
          "h-full overflow-hidden surface-card squircle",
          stage && "rounded-tl-stage bg-bg",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function PanelHandle({ panel, label }: { panel: PanelId; label: string }) {
  return (
    <ResizableHandle
      aria-label={label}
      data-handle={`splitter:${panel}`}
      className="bg-transparent transition-colors duration-150 hover:bg-accent/60 focus-visible:bg-accent data-[separator=active]:bg-accent"
    />
  );
}
