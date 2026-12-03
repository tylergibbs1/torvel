import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { cx, FloatingCard, IconButton, StatusDot } from "@unbuilt/ui";
import { Copy, Focus, Trash2, Workflow } from "lucide-react";
import { useRef } from "react";
import * as THREE from "three";
import { BLOCK_LABEL, type ModelDocument } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useBlockLive } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { cameraCommands } from "../canvas/camera-bus.ts";
import { floorToWorld, menuScale } from "./framing.ts";
import { machineHeight } from "./machine-parts.ts";

const HALO = {
  textShadow: "0 0 2px var(--bg), 0 0 3px var(--bg), 0 0 4px var(--bg), 0 0 6px var(--bg)",
};

/** Callouts and the popover never rise above app chrome (the canvas wrapper is isolated). */
const Z: [number, number] = [9, 0];

/**
 * Machine names as callouts: a dot on the machine top, a hairline up, and the name with a
 * text halo (no boxed labels). Their visibility follows the overlay policy through the
 * canvas wrapper's `data-labels` attribute, so an interaction never re-renders them.
 */
export function Callouts({ doc, selected }: { doc: ModelDocument; selected: ReadonlySet<string> }) {
  return (
    <>
      {doc.order.map((id) => {
        const fp = doc.layout.footprints[id];
        const b = doc.blocks[id];
        if (!fp || !b) return null;
        const [x, , z] = floorToWorld(doc.layout, fp);
        const on = selected.has(id);
        return (
          <Html
            key={id}
            position={[x, machineHeight(b) + 0.15, z]}
            zIndexRange={Z}
            pointerEvents="none"
            className="pointer-events-none"
          >
            <div
              className={cx(
                "flex -translate-x-1/2 -translate-y-full flex-col items-center transition-opacity duration-150 ease-out select-none",
                "group-data-[labels=hidden]/scene:opacity-0 group-data-[labels=faded]/scene:opacity-35",
              )}
              data-handle={`3d:callout:${id}`}
            >
              <span
                className={cx(
                  "text-12 leading-4 font-medium whitespace-nowrap",
                  on ? "text-accent-ink" : "text-fg",
                )}
                style={HALO}
              >
                {b.name}
              </span>
              <span className={cx("h-4 w-px", on ? "bg-accent" : "bg-line-strong")} />
              <span className={cx("size-1.5 rounded-full", on ? "bg-accent" : "bg-fg")} />
            </div>
          </Html>
        );
      })}
    </>
  );
}

const anchor = new THREE.Vector3();

/**
 * Contextual popover above a single selected machine: live state and quick actions. Its size
 * follows distance (½–1×), written to the DOM in useFrame so camera moves never re-render it.
 */
export interface PopoverAction {
  readonly label: string;
  readonly run: () => void;
}

/**
 * drei renders Html into its own React root, so app contexts do not reach it: actions that
 * need the command list arrive as plain callbacks.
 */
export function ContextPopover({
  doc,
  id,
  duplicate,
  remove,
}: {
  doc: ModelDocument;
  id: string;
  duplicate: PopoverAction;
  remove: PopoverAction;
}) {
  const fp = doc.layout.footprints[id];
  const b = doc.blocks[id];
  const inner = useRef<HTMLDivElement>(null);
  const [x, , z] = fp ? floorToWorld(doc.layout, fp) : [0, 0, 0];
  const y = b ? machineHeight(b) + 1.1 : 0;
  useFrame(({ camera }) => {
    const el = inner.current;
    if (!el) return;
    anchor.set(x, y, z);
    const s = (camera as THREE.OrthographicCamera).isOrthographicCamera
      ? menuScale({ zoom: (camera as THREE.OrthographicCamera).zoom })
      : menuScale({ distance: camera.position.distanceTo(anchor) });
    el.style.transform = `translateY(-50%) scale(${s.toFixed(3)})`;
  });
  if (!fp || !b) return null;
  return (
    <Html position={[x, y, z]} center zIndexRange={Z}>
      <div
        ref={inner}
        className="origin-bottom transition-opacity duration-150 group-data-[popover=hidden]/scene:pointer-events-none group-data-[popover=hidden]/scene:opacity-0 group-data-[popover=faded]/scene:pointer-events-none group-data-[popover=faded]/scene:opacity-35"
      >
        <PopoverBody
          id={id}
          name={b.name}
          kind={BLOCK_LABEL[b.kind]}
          duplicate={duplicate}
          remove={remove}
        />
      </div>
    </Html>
  );
}

function PopoverBody({
  id,
  name,
  kind,
  duplicate,
  remove,
}: {
  id: string;
  name: string;
  kind: string;
  duplicate: PopoverAction;
  remove: PopoverAction;
}) {
  const state = useBlockLive(id, (l) => l.state);
  const busy = useBlockLive(id, (l) => l.stateTime.busy);
  const queued = useBlockLive(id, (l) => l.queued);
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
          <div className="flex flex-col">
            <dd className="font-mono tnum">{fmt((busy ?? 0) * 100, 0)}%</dd>
            <dt className="text-11 text-muted-foreground">{t("spatial.utilisation")}</dt>
          </div>
          <div className="flex flex-col">
            <dd className="font-mono tnum">{queued ?? 0}</dd>
            <dt className="text-11 text-muted-foreground">{t("spatial.queued")}</dt>
          </div>
        </dl>
      ) : (
        <p className="mt-1.5 text-11 text-muted-foreground">{t("spatial.noRun")}</p>
      )}
      <div className="mt-2 flex items-center gap-0.5 border-t border-line pt-1.5">
        <IconButton
          size="sm"
          label={t("cmd.camera.frameSelection")}
          icon={<Focus />}
          onClick={() => cameraCommands.emit({ type: "frame-ids", ids: [id] })}
        />
        <IconButton
          size="sm"
          label={t("spatial.showProcess")}
          icon={<Workflow />}
          onClick={() => useUi.getState().setTab("process")}
        />
        <IconButton size="sm" label={duplicate.label} icon={<Copy />} onClick={duplicate.run} />
        <IconButton
          size="sm"
          label={remove.label}
          icon={<Trash2 />}
          className="ml-auto"
          onClick={remove.run}
        />
      </div>
    </FloatingCard>
  );
}
