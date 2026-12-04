import { type KeyboardEvent, useState } from "react";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { drawnRefs, refId } from "../movement/edit.ts";
import { blockName, useLiveStates } from "./accessible-names.ts";
import type { CanvasId } from "./spatial-store.ts";

/**
 * The plan's and the 3D view's objects as a visually hidden listbox, so screen readers and
 * OS-accessibility agents (agent-desktop) can find and select what the WebGL canvas draws.
 * It mirrors the scene (every placed block, by name, kind and live state, then the walls, areas
 * and roads drawn for people and vehicles) and selecting an
 * option selects the object, the same selection the canvas shows. Arrow keys move, Enter or
 * Space selects (Shift adds), Escape clears.
 */
export function ObjectList({ canvas, doc }: { canvas: CanvasId; doc: ModelDocument }) {
  const selection = useUi((s) => s.selection);
  const states = useLiveStates();
  const drawn = new Map(drawnRefs(doc.movement).map((ref) => [refId(ref), ref]));
  const items: readonly string[] = [
    ...doc.order.filter((id) => doc.blocks[id] && doc.layout.footprints[id]),
    ...drawn.keys(),
  ];
  const [active, setActive] = useState<string | null>(null);
  const current = active && items.includes(active) ? active : (items[0] ?? null);
  const optionId = (id: string) => `${canvas}-object-${id}`;
  const pick = (id: string, additive: boolean) => {
    const ui = useUi.getState();
    if (additive) ui.toggleSelected(id);
    else ui.select([id]);
    setActive(id);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = current ? items.indexOf(current) : -1;
    const move = (to: number) => {
      const id = items[Math.max(0, Math.min(items.length - 1, to))];
      if (id) setActive(id);
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(items.length - 1);
    else if ((e.key === "Enter" || e.key === " ") && current) pick(current, e.shiftKey);
    else if (e.key === "Escape") useUi.getState().select([]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      role="listbox"
      aria-label={canvas === "plan" ? t("a11y.planObjects") : t("a11y.sceneObjects")}
      aria-multiselectable
      tabIndex={0}
      {...(current ? { "aria-activedescendant": optionId(current) } : {})}
      onKeyDown={onKeyDown}
      className="sr-only"
      data-handle={`${canvas}:objects`}
    >
      {items.map((id) => {
        const block = doc.blocks[id];
        const ref = drawn.get(id);
        const name = block
          ? blockName(block, states.get(id))
          : ref
            ? t("a11y.block", {
                name: ref.kind === "wall" ? t("movement.wallName", { n: ref.index + 1 }) : ref.id,
                kind: t(`movement.kind.${ref.kind}`),
              })
            : null;
        if (name === null) return null;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the listbox handles keys (aria-activedescendant); a click is what assistive tech sends to an option
          <div
            key={id}
            tabIndex={-1}
            id={optionId(id)}
            role="option"
            aria-selected={selection.includes(id)}
            onClick={(e) => pick(id, e.shiftKey || e.metaKey || e.ctrlKey)}
          >
            {name}
          </div>
        );
      })}
    </div>
  );
}
