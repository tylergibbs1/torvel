/**
 * What the in-page collector (collect.ts) records for one visible element: computed styles as
 * Chrome serialises them, plus the role facts the rules need. Plain JSON, so it crosses CDP.
 */
export interface ElementSample {
  /** Stable, index-free path: nearest `[data-handle]` ancestor, then up to three tag/slot steps. */
  readonly selector: string;
  readonly tag: string;
  /** The nearest `[data-theme]` (docks are dark-scoped inside a light page). */
  readonly theme: "dark" | "light";
  /** The element's own text (direct text nodes, or an input's value/placeholder), ≤ 80 chars. */
  readonly text: string | null;
  /** True when `text` is an input placeholder (its colour is `placeholderColor`). */
  readonly placeholder: boolean;
  readonly width: number;
  readonly height: number;
  /**
   * On-screen size per CSS pixel (a zoomed canvas: React Flow scales its viewport). Lengths
   * that are tokens on screen, like a port radius written as `2px / zoom`, pass.
   */
  readonly scale: number;
  readonly svgShape: boolean;
  readonly roles: SampleRoles;
  readonly style: SampleStyle;
  /**
   * Background colours from the element outward to the page (the last is the page colour).
   * `"image"` marks a gradient, image or canvas: contrast is not judged through one.
   */
  readonly backdrop: readonly string[];
  /** Product of ancestors' and own opacity. */
  readonly opacity: number;
  /** Text clipped by ellipsis or line-clamp (scroll size larger than the box). */
  readonly truncated: boolean;
  /** A title, aria-label, aria-description or aria-describedby on the element or a near ancestor. */
  readonly hasFullText: boolean;
}

export interface SampleRoles {
  /** aria-selected/checked/pressed/current, data-selected/checked/active/highlighted/popup-open. */
  readonly selected: boolean;
  /** Matches :focus-visible, or contains the :focus-visible element (input groups). */
  readonly focus: boolean;
  /** data-primary, or an explicit `data-accent-role` opt-in. */
  readonly primary: boolean;
  /** Inside the Run control (toolbar run.toggle, experiments run, or `data-run-role`). */
  readonly run: boolean;
  /** disabled / aria-disabled on itself or an ancestor: exempt from contrast (WCAG 1.4.3). */
  readonly disabled: boolean;
  /**
   * Inside the Logo's `[data-brand-mark]` root: its outlined module is violet by design (DESIGN.md
   * "Logo"), the one brand use of the accent. Exempt from accent-role only.
   */
  readonly brand: boolean;
  /**
   * Inside a `BrandLogo` (`[data-third-party-logo]`): another product's logo keeps its owner's
   * colours, which are not Torvel tokens. Exempt from colour-token only.
   */
  readonly thirdPartyLogo: boolean;
  /** An `aria-invalid` control, or a frame around one: its frame may be `danger`. */
  readonly invalid: boolean;
}

export interface SampleStyle {
  readonly color: string;
  readonly placeholderColor: string;
  readonly backgroundColor: string;
  /** top, right, bottom, left. */
  readonly borderColor: readonly [string, string, string, string];
  readonly borderWidth: readonly [number, number, number, number];
  readonly borderStyle: readonly [string, string, string, string];
  readonly outlineColor: string;
  readonly outlineStyle: string;
  readonly outlineWidth: number;
  readonly fill: string;
  readonly stroke: string;
  readonly boxShadow: string;
  /** top-left, top-right, bottom-right, bottom-left, as computed (px or %). */
  readonly radius: readonly [string, string, string, string];
  readonly fontSize: number;
  readonly fontWeight: number;
  /** px; 0 for `normal`. */
  readonly letterSpacing: number;
  readonly textTransform: string;
  readonly fontFamily: string;
  /** top, right, bottom, left (px). */
  readonly padding: readonly [number, number, number, number];
  /** row-gap, column-gap (px), null for `normal` or when not a flex/grid container. */
  readonly gap: readonly [number | null, number | null];
}
