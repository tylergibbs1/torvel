import { type KeyboardEvent, lazy, type PointerEvent, Suspense, useRef } from "react";
import { t } from "../../locales/t.ts";
import { useDoc } from "../../state/model-store.ts";
import { clampPaneRatio, useViewLayout } from "../../state/view-layout.ts";
import { ColourLegend } from "../colour-by/ColourBy.tsx";
import { PanelBoundary } from "../PanelBoundary.tsx";
import { LayoutSkeleton, ThreeSkeleton } from "../skeletons.tsx";
import { FOCUS } from "./accent.ts";
import { OverlayLayout } from "./OverlayLayout.tsx";
import { usePolicy } from "./overlays.tsx";
import { SceneDock } from "./SceneDock.tsx";

const LayoutView = lazy(() =>
  import("../layout/LayoutView.tsx").then((m) => ({ default: m.LayoutView })),
);
const ThreeView = lazy(() =>
  import("../three/ThreeView.tsx").then((m) => ({ default: m.ThreeView })),
);

function Plan() {
  return (
    <PanelBoundary name="layout">
      <Suspense fallback={<LayoutSkeleton />}>
        <LayoutView />
      </Suspense>
    </PanelBoundary>
  );
}

function Scene() {
  return (
    <PanelBoundary name="3d">
      <Suspense fallback={<ThreeSkeleton />}>
        <ThreeView />
      </Suspense>
    </PanelBoundary>
  );
}

/** Split view's single legend and dock, over both panes. */
function SharedOverlays() {
  const doc = useDoc();
  const scene = usePolicy("scene");
  const plan = usePolicy("plan");
  return (
    <>
      <ColourLegend canvas="scene" doc={doc} />
      <SceneDock interactive={scene.chrome === "shown" && plan.chrome === "shown"} />
    </>
  );
}

/**
 * The Layout and 3D tabs: one view, or the plan beside the 3D scene when split (plan on the
 * left, ratio 0.15–0.85, keyboard-resizable). Both panes share selection and the run clock.
 */
export function SpatialStage({ tab }: { tab: "layout" | "3d" }) {
  const split = useViewLayout((s) => s.split);
  const ratio = useViewLayout((s) => s.ratio);
  const stage = useRef<HTMLDivElement>(null);
  if (!split) return tab === "layout" ? <Plan /> : <Scene />;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = stage.current?.getBoundingClientRect();
    if (r) useViewLayout.getState().setRatio((e.clientX - r.left) / r.width);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === "ArrowLeft") useViewLayout.getState().setRatio(ratio - step);
    else if (e.key === "ArrowRight") useViewLayout.getState().setRatio(ratio + step);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={stage} className="absolute inset-0 flex" data-handle="view:split">
      {/* The panes sit inside the shared band's layout, so their own overlays keep clear of it. */}
      <OverlayLayout canvas="split" overlays={<SharedOverlays />}>
        <div
          className="relative h-full min-w-0"
          style={{ width: `${clampPaneRatio(ratio) * 100}%` }}
        >
          <Plan />
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a vertical window splitter; <hr> cannot take focus or a drag */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("spatial.resize")}
          aria-valuemin={15}
          aria-valuemax={85}
          aria-valuenow={Math.round(ratio * 100)}
          tabIndex={0}
          className={`relative z-20 w-px shrink-0 cursor-col-resize bg-line-strong outline-none after:absolute after:inset-y-0 after:-right-1.5 after:-left-1.5 hover:bg-muted-foreground ${FOCUS.fillClass}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onKeyDown={onKeyDown}
          data-handle="view:split-handle"
        />
        <div className="relative h-full min-w-0 flex-1">
          <Scene />
        </div>
      </OverlayLayout>
    </div>
  );
}
