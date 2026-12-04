import { useFrame, useThree } from "@react-three/fiber";
import { cx, FloatingCard, Icon, IconButton, StatusDot, Tooltip } from "@torvel/ui";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { BLOCK_LABEL, type ModelDocument } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useBlockLive, useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { SELECTION } from "../canvas/accent.ts";
import { cameraCommands } from "../canvas/camera-bus.ts";
import {
  type Box,
  boxAt,
  overlaps,
  type PlacedLabel,
  PRIORITY_TIER,
  placePopover,
  placeScreenLabels,
  type ScreenLabel,
} from "../canvas/label-policy.ts";
import { TEXT_HALO } from "../canvas/text-halo.ts";
import { summary } from "../process/BlockNode.tsx";
import { floorToWorld } from "./framing.ts";
import { machineHeight } from "./machine-parts.ts";

/**
 * Machine names and the selection popover are plain DOM in the canvas overlay band, positioned
 * from the scene camera every rendered frame (no React renders, no extra React roots). The
 * projector inside the canvas and the layer outside it meet in a `LabelRig`.
 */
export interface LabelRig {
  readonly callouts: Map<string, HTMLElement>;
  popover: HTMLElement | null;
  /** Set by the projector: asks the canvas for a frame after the layer's DOM changes. */
  invalidate: () => void;
}

export function useLabelRig(): LabelRig {
  return useMemo(() => ({ callouts: new Map(), popover: null, invalidate: () => {} }), []);
}

/** Callout: a 16px name line over a hairline (16px, longer when raised) and a 6px dot. */
const NAME_H = 16;
const DOT_H = 6;
const STEM_H = 16 + DOT_H;

const anchor = new THREE.Vector3();
/** Names are re-decided at most this often while the camera moves; between, they ride along. */
const PLACE_EVERY_MS = 80;

/**
 * Who keeps a name when names collide: selected, then hovered (both always shown), then objects
 * busy or blocked in the live run, then the rest; bigger objects first within a tier.
 */
function labelPriority(o: {
  selected: boolean;
  hovered: boolean;
  active: boolean;
  area: number;
}): number {
  const tier = o.selected ? 4 : o.hovered ? 3 : o.active ? 2 : 1;
  return tier * PRIORITY_TIER + Math.min(50, o.area);
}

/**
 * Inside the canvas: projects each machine top to the screen, decides which names show (label
 * policy: hovered and selected always; the rest once zoomed in and only where they do not
 * collide) and places the popover beside the selection, clear of its name.
 */
export function LabelProjector({
  doc,
  rig,
  selected,
  hovered,
  popoverId,
  enabled,
}: {
  doc: ModelDocument;
  rig: LabelRig;
  selected: ReadonlySet<string>;
  hovered: string | null;
  popoverId: string | null;
  enabled: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    rig.invalidate = invalidate;
    invalidate();
  }, [rig, invalidate]);
  // Any new props (selection, hover, the labels toggle) need one frame to re-place names.
  useEffect(() => invalidate());
  const last = useRef<{ at: number; key: string; placed: Map<string, PlacedLabel> }>({
    at: Number.NEGATIVE_INFINITY,
    key: "",
    placed: new Map(),
  });

  useFrame(({ camera, size }) => {
    const view = { w: size.width, h: size.height };
    const toScreen = (v: THREE.Vector3) => {
      const p = v.clone().project(camera);
      return p.z > 1 ? null : { x: ((p.x + 1) / 2) * view.w, y: ((1 - p.y) / 2) * view.h };
    };
    const requests: ScreenLabel[] = [];
    const live = useRun.getState().slow?.blocks;
    const anchors = new Map<string, { x: number; y: number }>();
    for (const id of doc.order) {
      const fp = doc.layout.footprints[id];
      const b = doc.blocks[id];
      const el = rig.callouts.get(id);
      if (!fp || !b || !el) continue;
      const [x, , z] = floorToWorld(doc.layout, fp);
      anchor.set(x, machineHeight(b) + 0.15, z);
      const at = toScreen(anchor);
      if (!at) continue;
      anchors.set(id, at);
      const isSel = selected.has(id);
      const isHover = hovered === id;
      if (!enabled) continue;
      const state = live?.[id]?.state;
      requests.push({
        id,
        at: { x: at.x, y: at.y - STEM_H },
        anchor: at,
        w: el.offsetWidth,
        h: NAME_H,
        forced: isSel || isHover,
        priority: labelPriority({
          selected: isSel,
          hovered: isHover,
          active: state === "busy" || state === "blocked",
          area: fp.w * fp.d,
        }),
      });
    }
    // Decide which names show (with hysteresis) at most every PLACE_EVERY_MS, or at once when the
    // hovered or selected set or the view changes; between decisions names keep their rows.
    const now = performance.now();
    const key = `${view.w}x${view.h}|${requests
      .filter((r) => r.forced)
      .map((r) => r.id)
      .join(",")}`;
    let placed: Map<string, PlacedLabel>;
    if (key === last.current.key && now - last.current.at < PLACE_EVERY_MS) {
      placed = new Map();
      for (const r of requests) {
        const before = last.current.placed.get(r.id);
        if (before) placed.set(r.id, { ...boxAt(r, before.lift), lift: before.lift });
      }
      last.current.placed = placed;
      // The settled placement still needs its frame once the camera stops.
      invalidate();
    } else {
      placed = placeScreenLabels(requests, [], view, last.current.placed);
      last.current = { at: now, key, placed };
    }

    let popoverBox: Box | null = null;
    const pop = rig.popover;
    const popAt = popoverId ? anchors.get(popoverId) : undefined;
    if (pop && popAt) {
      const label = popoverId ? (placed.get(popoverId) ?? null) : null;
      popoverBox = placePopover(popAt, { w: pop.offsetWidth, h: pop.offsetHeight }, label, view);
      pop.style.transform = `translate(${popoverBox.x.toFixed(1)}px, ${popoverBox.y.toFixed(1)}px)`;
      pop.style.visibility = "visible";
    } else if (pop) pop.style.visibility = "hidden";

    for (const [id, el] of rig.callouts) {
      const box = placed.get(id);
      const covered =
        box !== undefined &&
        popoverBox !== null &&
        !selected.has(id) &&
        hovered !== id &&
        overlaps(box, popoverBox);
      const at = anchors.get(id);
      if (!box || covered || !at) {
        el.style.visibility = "hidden";
        continue;
      }
      el.style.visibility = "visible";
      el.style.transform = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
      // A name raised clear of its neighbours keeps its stem down to the machine.
      el.style.setProperty("--stem", `${(at.y - box.y - NAME_H - DOT_H).toFixed(1)}px`);
    }
  });
  return null;
}

/**
 * Outside the canvas, in the overlay band: one callout per machine (hidden until the projector
 * shows it) and the selection popover. Visibility also follows the overlay policy through the
 * wrapper's `data-labels` / `data-popover`, so an interaction never re-renders them.
 */
export function SceneLabelLayer({
  doc,
  rig,
  selected,
  popoverId,
  duplicate,
  remove,
}: {
  doc: ModelDocument;
  rig: LabelRig;
  selected: ReadonlySet<string>;
  popoverId: string | null;
  duplicate: PopoverAction;
  remove: PopoverAction;
}) {
  // New or removed label elements are placed on the next frame.
  useLayoutEffect(() => rig.invalidate());
  const popBlock = popoverId ? doc.blocks[popoverId] : undefined;
  return (
    <>
      {doc.order.map((id) => {
        const b = doc.blocks[id];
        if (!b || !doc.layout.footprints[id]) return null;
        const on = selected.has(id);
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) rig.callouts.set(id, el);
              else rig.callouts.delete(id);
            }}
            className={cx(
              "absolute top-0 left-0 flex flex-col items-center transition-opacity duration-150 ease-out select-none",
              "group-data-[labels=hidden]/scene:opacity-0 group-data-[labels=faded]/scene:opacity-35",
            )}
            style={{ visibility: "hidden" }}
            data-handle={`3d:callout:${id}`}
          >
            <span
              className={cx(
                "text-12 leading-4 font-medium whitespace-nowrap",
                on ? SELECTION.inkClass : "text-fg",
              )}
              style={TEXT_HALO}
            >
              {b.name}
            </span>
            <span
              className={cx("h-(--stem,16px) w-px", on ? SELECTION.fillClass : "bg-line-strong")}
            />
            <span className={cx("size-1.5 rounded-full", on ? SELECTION.fillClass : "bg-fg")} />
          </div>
        );
      })}
      {popoverId && popBlock && (
        <div
          ref={(el) => {
            rig.popover = el;
          }}
          className="pointer-events-auto absolute top-0 left-0 transition-opacity duration-150 group-data-[popover=hidden]/scene:pointer-events-none group-data-[popover=hidden]/scene:opacity-0 group-data-[popover=faded]/scene:pointer-events-none group-data-[popover=faded]/scene:opacity-35"
          style={{ visibility: "hidden" }}
        >
          <PopoverBody
            id={popoverId}
            name={popBlock.name}
            kind={BLOCK_LABEL[popBlock.kind]}
            detail={summary(popBlock)}
            duplicate={duplicate}
            remove={remove}
          />
        </div>
      )}
    </>
  );
}

/** A popover quick action: a 28px round icon button with its name above (UI-ARCHITECTURE §10). */
function PopoverButton({
  label,
  icon,
  className,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  className?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label} side="top">
      <IconButton
        size="md"
        label={label}
        icon={icon}
        className={cx("rounded-full", className)}
        onClick={onClick}
      />
    </Tooltip>
  );
}

export interface PopoverAction {
  readonly label: string;
  readonly run: () => void;
}

function PopoverBody({
  id,
  name,
  kind,
  detail,
  duplicate,
  remove,
}: {
  id: string;
  name: string;
  kind: string;
  /** The block's static parameters, as the flowchart's detail card shows them. */
  detail: string;
  duplicate: PopoverAction;
  remove: PopoverAction;
}) {
  const state = useBlockLive(id, (l) => l.state);
  const busy = useBlockLive(id, (l) => l.stateTime.busy);
  const queued = useBlockLive(id, (l) => l.queued);
  const unit = useBlockLive(id, (l) => l.fluid?.unit);
  const amount = useBlockLive(id, (l) => l.fluid?.amount) ?? 0;
  const rate = useBlockLive(id, (l) => l.fluid?.rate) ?? 0;
  // A fluid object holds and passes litres or kilograms, not entities.
  const cells =
    unit === undefined
      ? [
          { value: `${fmt((busy ?? 0) * 100, 0)}%`, label: t("spatial.utilisation") },
          { value: String(queued ?? 0), label: t("spatial.queued") },
        ]
      : [
          { value: `${fmt(amount, 0)} ${unit}`, label: t("spatial.fluidHeld") },
          { value: `${fmt(rate, 1)} ${unit}/s`, label: t("spatial.fluidRate") },
        ];
  return (
    <FloatingCard
      className="w-56 p-2.5 text-12"
      role="dialog"
      aria-label={t("spatial.popover")}
      data-handle="3d:popover"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium">{name}</span>
        <span className="shrink-0 text-11 text-muted-foreground">{kind}</span>
      </div>
      {state ? (
        <dl className="mt-2 grid grid-cols-3 gap-1.5">
          <div className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 font-medium">
              <StatusDot state={state} label={t(`state.${state}`)} />
              {t(`state.${state}`)}
            </dt>
          </div>
          {cells.map((c) => (
            <div key={c.label} className="flex flex-col">
              <dd className="font-mono tnum">{c.value}</dd>
              <dt className="text-11 text-muted-foreground">{c.label}</dt>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 truncate font-mono text-11 text-muted-foreground tnum">{detail}</p>
      )}
      <div className="mt-2 flex items-center gap-0.5 border-t border-line pt-1.5">
        <PopoverButton
          label={t("cmd.camera.frameSelection")}
          icon={<Icon name="focus" />}
          onClick={() => cameraCommands.emit({ type: "frame-ids", ids: [id] })}
        />
        <PopoverButton
          label={t("spatial.showProcess")}
          icon={<Icon name="flowchart" />}
          onClick={() => useUi.getState().setTab("process")}
        />
        <PopoverButton
          label={duplicate.label}
          icon={<Icon name="copy" />}
          onClick={duplicate.run}
        />
        <PopoverButton
          label={remove.label}
          icon={<Icon name="trash" />}
          className="ml-auto hover:text-danger"
          onClick={remove.run}
        />
      </div>
    </FloatingCard>
  );
}
