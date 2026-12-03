/**
 * Chrome that floats over a canvas (Process, Layout, 3D): docks, chips, pills, cards and the
 * contextual popover. One recipe for all of them (adopted from Pascal editor, MIT): a ≈92%
 * background fill, 14px backdrop blur, a 1px 6% ring in light, a soft drop below, and in dark an
 * inset top highlight. Pair it with `rounded-full` for pills and docks, `rounded-xl` for cards.
 */
export const floatingSurface =
  "bg-background/92 backdrop-blur-[14px] shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_8px_22px_-10px_rgba(0,0,0,0.22)] dark:shadow-[0_8px_22px_-8px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.06)]";

/** The raised item inside floating chrome: the active tool, view or toggle. */
export const floatingActive = "bg-raised text-foreground dark:bg-selected";

/**
 * The bottom-centre canvas dock: a dark pill of 28px round buttons. It is always dark-scoped
 * (`data-theme="dark"` on the element), so it reads the same over a light or a dark scene.
 */
export const dockClass = `pointer-events-auto flex items-center gap-0.5 rounded-full p-1 text-foreground ${floatingSurface}`;

/** A 28px round icon button inside a dock. */
export const dockButtonClass =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 ease-out hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-40 [&_svg]:size-4";

/** A thin divider between dock groups. */
export const dockSeparatorClass = "mx-1 h-4 w-px shrink-0 bg-border";

/** A small floating pill (hover name, snapping chip, run banner). */
export const floatingPill = `rounded-full px-2.5 py-1 text-12 text-foreground ${floatingSurface}`;

/** A floating card (shortcut HUD, legend, contextual popover). */
export const floatingCard = `rounded-xl text-foreground ${floatingSurface}`;
