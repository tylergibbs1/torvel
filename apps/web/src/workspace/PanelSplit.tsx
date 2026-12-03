import { ResizableHandle, ResizablePanel } from "@unbuilt/ui";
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

export function PanelHandle({ panel, label }: { panel: PanelId; label: string }) {
  return (
    <ResizableHandle
      aria-label={label}
      data-handle={`splitter:${panel}`}
      className="hover:bg-primary focus-visible:bg-primary data-[separator=active]:bg-primary"
    />
  );
}
