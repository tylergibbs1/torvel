import { controlHeight, cx, ResizableHandle, ResizablePanel } from "@torvel/ui";
import type { ReactNode } from "react";
import { PANEL_REGISTRY, type PanelId, panelSize, userResizes } from "../state/panels.ts";
import { useUi } from "../state/ui-store.ts";

/** Each registered panel's latest pixel size, as the library last reported it. */
const latestPx = new Map<string, number>();

/**
 * `onLayoutChanged` for every group holding registered panels: persists the sizes of a finished
 * separator drag, and nothing else (see `userResizes`).
 */
export function persistUserLayout(
  layout: Readonly<Record<string, number>>,
  meta: { isUserInteraction: boolean },
): void {
  const sizes = Object.fromEntries(
    Object.keys(layout).flatMap((id) => {
      const px = latestPx.get(id);
      return px === undefined ? [] : [[id, px] as const];
    }),
  );
  const dispatch = useUi.getState().dispatchPanels;
  for (const action of userResizes(sizes, meta)) dispatch(action);
}

/**
 * A shadcn ResizablePanel whose pixel size is owned by the panels reducer: it starts at the
 * persisted size, honours the registry's min/max, and keeps its pixel size when the window
 * resizes. Its group must pass `persistUserLayout` as `onLayoutChanged`.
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
  return (
    <ResizablePanel
      id={id}
      defaultSize={panelSize(size, id)}
      {...(spec ? { minSize: spec.min, maxSize: spec.max } : {})}
      groupResizeBehavior="preserve-pixel-size"
      onResize={(s) => latestPx.set(id, s.inPixels)}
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
export const CARD_INSET_PX = 3;

export function PanelCard({ children, stage = false }: { children: ReactNode; stage?: boolean }) {
  return (
    <div className="h-full" style={{ padding: CARD_INSET_PX }}>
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

/** Height of a folded panel: one 32px header row plus the PanelCard inset. */
export const FOLDED_BAR_PX = controlHeight.header + 2 * CARD_INSET_PX;

/**
 * A panel folded to one row (Palette header, run strip). One height for every folded panel so
 * gutters line up across columns; a folded panel's header fills the row, without its hairline.
 */
export function CollapsedPanelBar({ children }: { children: ReactNode }) {
  return (
    <div
      className="shrink-0 [&_header]:h-full [&_header]:shadow-none [&_section]:h-full"
      style={{ height: FOLDED_BAR_PX }}
    >
      <PanelCard>{children}</PanelCard>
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
