import { cx } from "@torvel/ui";
import {
  createContext,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type Insets,
  NO_INSETS,
  type OverlayCanvas,
  type OverlayId,
  placeOverlays,
  type Rect,
  takesPointer,
} from "./overlay-layout.ts";

interface Size {
  readonly w: number;
  readonly h: number;
}

interface LayoutContext {
  readonly placed: ReadonlyMap<OverlayId, Rect | null>;
  /** The band's top-left in page pixels, so a nested band can translate these rects. */
  readonly origin: { readonly x: number; readonly y: number };
  report(id: OverlayId, size: Size | null): void;
}

const Context = createContext<LayoutContext | null>(null);

/**
 * The overlay band of one canvas: a pointer-transparent layer above the canvas whose overlays
 * are placed together by `placeOverlays` (overlay-layout.ts), so none covers another. Each
 * overlay in `overlays` is an `Anchored` that reports its size. `children` (the split view's
 * panes) render beside the band and see it: a pane's own band keeps clear of the outer band's
 * overlays (the shared dock and legend). Only
 * overlays whose rule says `controls` take pointer events back, and nothing the canvas draws
 * rises above app chrome.
 */
export function OverlayLayout({
  canvas,
  insets = NO_INSETS,
  overlays,
  children,
}: {
  canvas: OverlayCanvas;
  insets?: Insets;
  overlays: ReactNode;
  children?: ReactNode;
}) {
  const outer = useContext(Context);
  const host = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const [sizes, setSizes] = useState<ReadonlyMap<OverlayId, Size>>(new Map());

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setFrame((f) =>
        f.x === r.left && f.y === r.top && f.w === r.width && f.h === r.height
          ? f
          : { x: r.left, y: r.top, w: r.width, h: r.height },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const report = useCallback((id: OverlayId, size: Size | null) => {
    setSizes((prev) => {
      const old = prev.get(id);
      if (size === null ? old === undefined : old?.w === size.w && old?.h === size.h) return prev;
      const next = new Map(prev);
      if (size === null) next.delete(id);
      else next.set(id, size);
      return next;
    });
  }, []);

  const obstacles = useMemo(() => {
    if (!outer) return [];
    const dx = outer.origin.x - frame.x;
    const dy = outer.origin.y - frame.y;
    return [...outer.placed.values()].flatMap((r) =>
      r ? [{ ...r, x: r.x + dx, y: r.y + dy }] : [],
    );
  }, [outer, frame.x, frame.y]);

  const placed = useMemo(
    () =>
      placeOverlays(
        canvas,
        { w: frame.w, h: frame.h },
        [...sizes].map(([id, s]) => ({ id, ...s })),
        insets,
        obstacles,
      ),
    [canvas, frame.w, frame.h, sizes, insets, obstacles],
  );

  const value = useMemo(
    () => ({ placed, origin: { x: frame.x, y: frame.y }, report }),
    [placed, frame.x, frame.y, report],
  );

  return (
    <Context.Provider value={value}>
      {children}
      <div
        ref={host}
        className="pointer-events-none absolute inset-0 z-10"
        data-overlay-band={canvas}
      >
        {overlays}
      </div>
    </Context.Provider>
  );
}

/**
 * One overlay at the spot its band gives it. It measures its content's natural size (the
 * scroll size, so a shrunk card can grow back) and is hidden until placed, and while no spot
 * is free. `children` may be a function of the height it got, for overlays that scroll.
 */
export function Anchored({
  id,
  className,
  style,
  children,
  ...rest
}: {
  id: OverlayId;
  children: ReactNode | ((box: { maxHeight: number | undefined }) => ReactNode);
} & Omit<HTMLAttributes<HTMLDivElement>, "children" | "id">) {
  const ctx = useContext(Context);
  if (!ctx) throw new Error(`Anchored "${id}" must sit inside an OverlayLayout`);
  const { report } = ctx;
  const inner = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => {
      const child = el.firstElementChild as HTMLElement | null;
      const w = Math.max(el.offsetWidth, child?.scrollWidth ?? 0);
      const h = Math.max(el.offsetHeight, child?.scrollHeight ?? 0);
      report(id, { w, h });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      ro.disconnect();
      report(id, null);
    };
  }, [id, report]);

  const rect = ctx.placed.get(id) ?? null;
  return (
    <div
      className={cx("absolute", className)}
      style={{
        ...style,
        ...(rect
          ? { left: rect.x, top: rect.y, maxWidth: rect.w }
          : { left: 0, top: 0, visibility: "hidden" }),
      }}
      data-overlay={id}
      {...rest}
    >
      <div
        ref={inner}
        className={cx("w-max max-w-full", takesPointer(id) && "pointer-events-auto")}
      >
        {typeof children === "function" ? children({ maxHeight: rect?.h }) : children}
      </div>
    </div>
  );
}
