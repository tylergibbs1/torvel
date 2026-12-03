import { Button, cx, FloatingCard, FloatingPill, IconButton, Kbd } from "@unbuilt/ui";
import { Magnet, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { HoverValue } from "../colour-by/ColourBy.tsx";
import type { Interaction } from "./interaction-state.ts";
import { type OverlayPolicy, type OverlayVisibility, overlayPolicy } from "./overlay-policy.ts";
import { type CanvasId, useSpatial } from "./spatial-store.ts";

/**
 * The overlay band: a pointer-transparent layer above an `isolate`d canvas wrapper. Only
 * controls inside it take pointer events back (`pointer-events-auto`), so the canvas keeps the
 * wheel and drags everywhere else, and nothing the canvas draws can rise above app chrome.
 */
export function OverlayBand({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none absolute inset-0 z-10">{children}</div>;
}

/** Opacity and pointer events for an overlay at a policy visibility. */
export function visibilityClass(v: OverlayVisibility): string {
  return v === "shown"
    ? "opacity-100"
    : v === "faded"
      ? "opacity-35 pointer-events-none"
      : "opacity-0 pointer-events-none";
}

export function useInteraction(canvas: CanvasId): Interaction {
  return useSpatial((s) => s.interaction[canvas]);
}

export function usePolicy(canvas: CanvasId): OverlayPolicy {
  return overlayPolicy(useInteraction(canvas));
}

/** Bottom-centre name of what a click would select, shown only while hovering. */
export function HoverPill({ canvas, doc }: { canvas: CanvasId; doc: ModelDocument }) {
  const s = useInteraction(canvas);
  const id = s.kind === "hovering" ? s.id : null;
  const block = id ? doc.blocks[id] : undefined;
  return (
    <div
      className={cx(
        "absolute bottom-16 left-1/2 -translate-x-1/2 transition-opacity duration-150 ease-out",
        block ? "opacity-100" : "opacity-0",
      )}
      aria-live="polite"
    >
      {block && (
        <FloatingPill
          className="flex items-center gap-2 font-medium whitespace-nowrap"
          data-handle={`${canvas}:hover-pill`}
        >
          {block.name}
          {id && <HoverValue canvas={canvas} doc={doc} id={id} />}
        </FloatingPill>
      )}
    </div>
  );
}

/** Snapping step while moving or placing; Shift cycles it, Alt frees the move. */
export function SnapChip({ canvas }: { canvas: CanvasId }) {
  const policy = usePolicy(canvas);
  const step = useSpatial((s) => s.snap);
  const bypass = useSpatial((s) => s.snapBypass);
  if (policy.snapChip !== "shown") return null;
  return (
    <div className="absolute top-3 left-1/2 -translate-x-1/2" role="status">
      <FloatingPill
        className="flex items-center gap-2 whitespace-nowrap"
        data-handle={`${canvas}:snap-chip`}
      >
        <Magnet className={cx("size-3.5", bypass ? "text-faint" : "text-accent-ink")} aria-hidden />
        <span className="font-mono tnum">
          {bypass ? t("spatial.free") : t("spatial.snap", { n: step })}
        </span>
        <span className="text-11 text-muted-foreground">{t("spatial.snapHint")}</span>
      </FloatingPill>
    </div>
  );
}

/**
 * While moving or placing, a tap of Shift cycles the snap step and holding Alt bypasses
 * snapping. Listens only while `active`, so Shift-click selection elsewhere is untouched.
 */
export function useSnapKeys(active: boolean) {
  useEffect(() => {
    const s = () => useSpatial.getState();
    if (!active) {
      s().setSnapBypass(false);
      return;
    }
    let shiftAlone = false;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") s().setSnapBypass(true);
      if (e.key === "Shift") shiftAlone = !e.repeat;
      else shiftAlone = false;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Alt") s().setSnapBypass(false);
      if (e.key === "Shift" && shiftAlone) s().cycleSnap();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [active]);
}

/** Keys held right now, normalised like the keymap ("Shift", "Alt", "Space", "F"). */
function usePressedKeys(enabled: boolean): ReadonlySet<string> {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!enabled) return;
    const name = (e: KeyboardEvent) =>
      e.code === "Space" ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
    const down = (e: KeyboardEvent) =>
      setKeys((k) => (k.has(name(e)) ? k : new Set(k).add(name(e))));
    const up = (e: KeyboardEvent) =>
      setKeys((k) => {
        if (!k.has(name(e))) return k;
        const next = new Set(k);
        next.delete(name(e));
        return next;
      });
    const clear = () => setKeys(new Set());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, [enabled]);
  return keys;
}

type HudLabel =
  | "spatial.doSelect"
  | "spatial.doAddSelect"
  | "spatial.doMove"
  | "spatial.doOrbit"
  | "spatial.doPan"
  | "spatial.doZoom"
  | "spatial.doCycleSnap"
  | "spatial.doFree"
  | "spatial.doCancel"
  | "cmd.camera.frameSelection"
  | "cmd.camera.fitScene"
  | "cmd.camera.topView"
  | "cmd.camera.orbitLeft"
  | "cmd.camera.orbitRight"
  | "cmd.camera.projection"
  | "cmd.view.labels";
type Gesture = "spatial.click" | "spatial.drag" | "spatial.rightDrag" | "spatial.wheel";

interface HudRow {
  readonly keys: readonly (string | Gesture)[];
  readonly label: HudLabel;
}

function hudRows(canvas: CanvasId, s: Interaction): HudRow[] {
  if (s.kind === "moving" || s.kind === "placing")
    return [
      { keys: ["Shift"], label: "spatial.doCycleSnap" },
      { keys: ["Alt"], label: "spatial.doFree" },
      { keys: ["Escape"], label: "spatial.doCancel" },
    ];
  const common: HudRow[] = [
    { keys: ["spatial.click"], label: "spatial.doSelect" },
    { keys: ["Shift", "spatial.click"], label: "spatial.doAddSelect" },
    { keys: ["spatial.drag"], label: "spatial.doMove" },
    { keys: ["F"], label: "cmd.camera.frameSelection" },
    { keys: ["Home"], label: "cmd.camera.fitScene" },
    { keys: ["L"], label: "cmd.view.labels" },
  ];
  if (canvas === "plan")
    return [
      ...common,
      { keys: ["spatial.rightDrag"], label: "spatial.doPan" },
      { keys: ["spatial.wheel"], label: "spatial.doZoom" },
    ];
  return [
    ...common,
    { keys: ["spatial.rightDrag"], label: "spatial.doOrbit" },
    { keys: ["Space", "spatial.drag"], label: "spatial.doPan" },
    { keys: ["spatial.wheel"], label: "spatial.doZoom" },
    { keys: ["T"], label: "cmd.camera.topView" },
    { keys: ["Q"], label: "cmd.camera.orbitLeft" },
    { keys: ["E"], label: "cmd.camera.orbitRight" },
    { keys: ["P"], label: "cmd.camera.projection" },
  ];
}

const isGesture = (k: string): k is Gesture => k.startsWith("spatial.");

/** Compact, context-aware shortcut card (`?`); held keys light up. */
export function ShortcutHud({ canvas }: { canvas: CanvasId }) {
  const open = useSpatial((s) => s.hudOpen);
  const interaction = useInteraction(canvas);
  const pressed = usePressedKeys(open);
  if (!open) return null;
  return (
    <FloatingCard
      className="pointer-events-auto absolute bottom-3 left-3 w-64 p-2"
      data-handle={`${canvas}:shortcut-hud`}
    >
      <div className="flex items-center justify-between pb-1 pl-1">
        <span className="text-12 font-medium">{t("spatial.hud")}</span>
        <IconButton
          size="sm"
          label={t("spatial.hudClose")}
          icon={<X />}
          onClick={() => useSpatial.getState().toggleHud()}
        />
      </div>
      <ul className="flex flex-col">
        {hudRows(canvas, interaction).map((row) => (
          <li key={row.label} className="flex h-6 items-center justify-between gap-2 px-1 text-12">
            <span className="truncate text-muted-foreground">{t(row.label)}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              {row.keys.map((k) => (
                <Kbd
                  key={k}
                  className={cx(
                    "px-1 transition-colors duration-100",
                    pressed.has(k) && "bg-accent text-accent-fg",
                  )}
                >
                  {isGesture(k) ? t(k) : k === "Escape" ? "Esc" : k}
                </Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <Button
        variant="ghost"
        size="sm"
        className="mt-1 w-full justify-start text-accent-ink"
        onClick={() => useUi.getState().setShortcutsOpen(true)}
      >
        {t("spatial.hudAll")}
      </Button>
    </FloatingCard>
  );
}
