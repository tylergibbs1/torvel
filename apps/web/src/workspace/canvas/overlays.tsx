import { Button, cx, FloatingCard, FloatingPill, Icon, IconButton, Kbd } from "@torvel/ui";
import { useEffect, useState } from "react";
import type { ModelDocument } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { HoverValue } from "../colour-by/ColourBy.tsx";
import { GESTURE_KEY_VARS, GESTURE_KEYS, keyCap } from "./gesture-keys.ts";
import type { Interaction } from "./interaction-state.ts";
import { Anchored } from "./OverlayLayout.tsx";
import { type OverlayPolicy, type OverlayVisibility, overlayPolicy } from "./overlay-policy.ts";
import { type CanvasId, type InteractionCanvas, useSpatial } from "./spatial-store.ts";
import { toolHint } from "./tool-hint.ts";

/** Opacity and pointer events for an overlay at a policy visibility. */
export function visibilityClass(v: OverlayVisibility): string {
  return v === "shown"
    ? "opacity-100"
    : v === "faded"
      ? "opacity-35 pointer-events-none"
      : "opacity-0 pointer-events-none";
}

export function useInteraction(canvas: InteractionCanvas): Interaction {
  return useSpatial((s) => s.interaction[canvas]);
}

export function usePolicy(canvas: InteractionCanvas): OverlayPolicy {
  return overlayPolicy(useInteraction(canvas));
}

/**
 * Bottom-centre name of what a click would select, shown only while hovering, with its footprint
 * size: a measurement at a glance without a tool (Pascal editor's quick measure, MIT).
 */
export function HoverPill({ canvas, doc }: { canvas: CanvasId; doc: ModelDocument }) {
  const s = useInteraction(canvas);
  const id = s.kind === "hovering" ? s.id : null;
  const block = id ? doc.blocks[id] : undefined;
  const fp = id ? doc.layout.footprints[id] : undefined;
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {block?.name}
      </span>
      {block && id && (
        <Anchored id="hover-pill" aria-hidden>
          <FloatingPill
            className="flex items-center gap-2 font-medium whitespace-nowrap"
            data-handle={`${canvas}:hover-pill`}
          >
            {block.name}
            {fp && (
              <span className="font-mono text-11 text-muted-foreground tnum">
                {t("props.footprintSize", { w: fmt(fp.w, 1), d: fmt(fp.d, 1) })}
              </span>
            )}
            <HoverValue canvas={canvas} doc={doc} id={id} />
          </FloatingPill>
        </Anchored>
      )}
    </>
  );
}

/** One calm line above the dock saying what the current drag does and how to leave it. */
export function ToolHint({
  canvas,
  idle = null,
}: {
  canvas: InteractionCanvas;
  /** What to say when no gesture has a hint (the flowchart's overview: zoom in to read names). */
  idle?: string | null;
}) {
  const hint = toolHint(canvas, useInteraction(canvas));
  const text = hint ? t(hint, GESTURE_KEY_VARS) : idle;
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {text}
      </span>
      {text && (
        <Anchored id="tool-hint" aria-hidden>
          <span
            className="block text-12 whitespace-nowrap text-muted-foreground"
            data-handle={`${canvas}:tool-hint`}
          >
            {text}
          </span>
        </Anchored>
      )}
    </>
  );
}

/** Snapping step while moving or placing; Shift cycles it, Alt frees the move. */
export function SnapChip({ canvas }: { canvas: CanvasId }) {
  const policy = usePolicy(canvas);
  const step = useSpatial((s) => s.snap);
  const bypass = useSpatial((s) => s.snapBypass);
  if (policy.snapChip !== "shown") return null;
  return (
    <GestureChip
      canvas={canvas}
      free={bypass}
      value={bypass ? t("spatial.free") : t("spatial.snap", { n: step })}
      hint={t("spatial.snapHint", GESTURE_KEY_VARS)}
    />
  );
}

/**
 * The chip at top-centre during a gesture: what the gesture snaps to (or "Free"), and the keys
 * that change it. Process, Layout and 3D moves, and Layout rotation, all use this one chip.
 */
export function GestureChip({
  canvas,
  free,
  value,
  hint,
}: {
  canvas: InteractionCanvas;
  free: boolean;
  value: string;
  hint: string;
}) {
  return (
    <Anchored id="snap-chip" role="status">
      <FloatingPill
        className="flex items-center gap-2 whitespace-nowrap"
        data-handle={`${canvas}:snap-chip`}
      >
        <Icon name="snap" className={free ? "text-faint" : "text-foreground"} />
        <span className="font-mono tnum">{value}</span>
        <span className="text-11 text-muted-foreground">{hint}</span>
      </FloatingPill>
    </Anchored>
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
  | "spatial.doNudge"
  | "spatial.doTurn"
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
      { keys: [GESTURE_KEYS.cycleStep], label: "spatial.doCycleSnap" },
      { keys: [GESTURE_KEYS.bypass], label: "spatial.doFree" },
      { keys: [GESTURE_KEYS.cancel], label: "spatial.doCancel" },
    ];
  const common: HudRow[] = [
    { keys: ["spatial.click"], label: "spatial.doSelect" },
    { keys: ["Shift", "spatial.click"], label: "spatial.doAddSelect" },
    { keys: ["spatial.drag"], label: "spatial.doMove" },
    { keys: ["R"], label: "spatial.doTurn" },
    { keys: ["F"], label: "cmd.camera.frameSelection" },
    { keys: ["Home"], label: "cmd.camera.fitScene" },
    { keys: ["L"], label: "cmd.view.labels" },
  ];
  if (canvas === "plan")
    return [
      ...common,
      { keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"], label: "spatial.doNudge" },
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
    <Anchored id="hud">
      {({ maxHeight }) => (
        <FloatingCard
          className="pointer-events-auto flex w-72 flex-col p-2"
          style={{ maxHeight }}
          data-handle={`${canvas}:shortcut-hud`}
        >
          <div className="flex shrink-0 items-center justify-between pb-1 pl-1">
            <span className="text-12 font-medium">{t("spatial.hud")}</span>
            <IconButton
              size="sm"
              label={t("spatial.hudClose")}
              icon={<Icon name="close" />}
              onClick={() => useSpatial.getState().toggleHud()}
            />
          </div>
          <ul className="flex min-h-0 flex-col overflow-y-auto">
            {hudRows(canvas, interaction).map((row) => (
              <li
                key={row.label}
                className="flex h-6 shrink-0 items-center justify-between gap-2 px-1 text-12"
              >
                <span className="min-w-0 text-muted-foreground">{t(row.label)}</span>
                <span className="flex shrink-0 items-center gap-0.5">
                  {row.keys.map((k) => (
                    <Kbd
                      key={k}
                      className={cx(
                        "px-1 transition-colors duration-150 ease-out",
                        pressed.has(k) && "bg-selected text-foreground",
                      )}
                    >
                      {isGesture(k) ? t(k) : keyCap(k)}
                    </Kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full shrink-0 justify-start text-muted-foreground"
            onClick={() => useUi.getState().setShortcutsOpen(true)}
          >
            {t("spatial.hudAll")}
          </Button>
        </FloatingCard>
      )}
    </Anchored>
  );
}
