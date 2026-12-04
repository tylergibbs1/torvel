/**
 * Runs inside the page (serialised with `Function.prototype.toString` and evaluated over CDP), so
 * it must not reference anything outside its own body. Walks every visible element and returns
 * an ElementSample for each; the rules judge them in Node.
 */
import type { ElementSample } from "./sample.ts";

export interface CollectOptions {
  /** Elements inside a match are the Run control (green allowed). */
  readonly runSelector: string;
  /** Hard cap so a runaway DOM cannot stall the scan. */
  readonly maxElements: number;
}

export function collectSamples(options: CollectOptions): ElementSample[] {
  const SKIP = new Set([
    "SCRIPT",
    "STYLE",
    "HEAD",
    "META",
    "LINK",
    "TITLE",
    "NOSCRIPT",
    "TEMPLATE",
    "BR",
    "WBR",
  ]);
  const SELECTED =
    '[aria-selected="true"],[aria-checked="true"],[aria-pressed="true"],[aria-current]:not([aria-current="false"]),[data-selected],[data-checked],[data-active],[data-highlighted],[data-popup-open],[data-state="checked"],[data-state="active"],[data-state="on"]';
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const opacityCache = new Map<Element, number>();
  const opacityOf = (el: Element | null): number => {
    if (!el) return 1;
    const hit = opacityCache.get(el);
    if (hit !== undefined) return hit;
    const own = Number.parseFloat(getComputedStyle(el).opacity || "1");
    const value = own * opacityOf(el.parentElement);
    opacityCache.set(el, value);
    return value;
  };
  const scaleCache = new Map<Element, number>();
  /** Product of the x-scale of every transform from the element up (a zoomed canvas viewport). */
  const scaleOf = (el: Element | null): number => {
    if (!el) return 1;
    const hit = scaleCache.get(el);
    if (hit !== undefined) return hit;
    const t = getComputedStyle(el).transform;
    const own = t && t !== "none" ? Math.hypot(new DOMMatrix(t).a, new DOMMatrix(t).b) : 1;
    const value = own * scaleOf(el.parentElement);
    scaleCache.set(el, value);
    return value;
  };
  /** Nearest match among the element and its `depth` closest ancestors. */
  const near = (el: Element, selector: string, depth: number): boolean => {
    let cur: Element | null = el;
    for (let i = 0; cur && i <= depth; i++, cur = cur.parentElement)
      if (cur.matches(selector)) return true;
    return false;
  };
  const focused = document.querySelector(":focus-visible");
  const focusDepth = (el: Element): boolean => {
    if (!focused) return false;
    let cur: Element | null = focused;
    for (let i = 0; cur && i <= 3; i++, cur = cur.parentElement) if (cur === el) return true;
    return false;
  };
  const step = (el: Element) => {
    const slot = el.getAttribute("data-slot");
    const role = el.getAttribute("role");
    return `${el.tagName.toLowerCase()}${slot ? `[data-slot=${slot}]` : role ? `[role=${role}]` : ""}`;
  };
  const selectorOf = (el: Element): string => {
    const anchor = el.closest("[data-handle]");
    const steps: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== anchor && steps.length < 3) {
      steps.unshift(step(cur));
      cur = cur.parentElement;
    }
    const head = anchor ? `[data-handle="${anchor.getAttribute("data-handle")}"]` : "body";
    if (anchor === el) return head;
    return `${head}${cur && cur !== anchor ? " …" : ""} ${steps.join(" > ")}`;
  };
  const ownText = (el: Element): { text: string | null; placeholder: boolean } => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (
        el instanceof HTMLInputElement &&
        ["checkbox", "radio", "range", "hidden", "color"].includes(el.type)
      )
        return { text: null, placeholder: false };
      if (el.value) return { text: el.value.slice(0, 80), placeholder: false };
      if (el.placeholder) return { text: el.placeholder.slice(0, 80), placeholder: true };
      return { text: null, placeholder: false };
    }
    let text = "";
    for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) text += n.textContent ?? "";
    text = text.replace(/\s+/g, " ").trim();
    return { text: text ? text.slice(0, 80) : null, placeholder: false };
  };
  const backdropOf = (el: Element): string[] => {
    const out: string[] = [];
    let cur: Element | null = el;
    while (cur && out.length < 60) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage !== "none" || cur.tagName === "CANVAS" || cur.tagName === "IMG")
        out.push("image");
      out.push(cs.backgroundColor);
      cur = cur.parentElement;
    }
    return out;
  };
  const px = (v: string) => {
    const n = Number.parseFloat(v);
    return Number.isNaN(n) ? 0 : n;
  };

  const samples: ElementSample[] = [];
  const all = document.body.querySelectorAll("*");
  for (const el of all) {
    if (samples.length >= options.maxElements) break;
    if (SKIP.has(el.tagName) || el.closest("canvas,svg defs,clipPath,mask,pattern")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== "visible" || cs.display === "none" || cs.display === "contents") continue;
    const opacity = opacityOf(el);
    if (opacity < 0.05) continue;
    const svgShape =
      el instanceof SVGGeometryElement || el.tagName === "text" || el.tagName === "tspan";
    if (el instanceof SVGElement && !svgShape && el.tagName !== "svg") continue;
    const { text, placeholder } = ownText(el);
    const clamp = cs.getPropertyValue("-webkit-line-clamp");
    const clipped = cs.textOverflow === "ellipsis" || (clamp !== "" && clamp !== "none");
    const html = el as HTMLElement;
    const truncated =
      text !== null &&
      clipped &&
      (html.scrollWidth > html.clientWidth + 1 || html.scrollHeight > html.clientHeight + 1);
    const flexOrGrid = /flex|grid/.test(cs.display);
    const gap = (v: string) => (flexOrGrid && v !== "normal" ? px(v) : null);
    const ls = cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing);
    samples.push({
      selector: selectorOf(el),
      tag: el.tagName.toLowerCase(),
      theme: el.closest("[data-theme]")?.getAttribute("data-theme") === "light" ? "light" : "dark",
      text: svgShape && el.tagName !== "text" && el.tagName !== "tspan" ? null : text,
      placeholder,
      width: rect.width,
      scale: Math.round(scaleOf(el) * 1000) / 1000,
      height: rect.height,
      svgShape,
      roles: {
        selected: near(el, SELECTED, 3),
        focus: el.matches(":focus-visible") || focusDepth(el),
        primary: near(el, "[data-primary],[data-accent-role]", 3),
        run: el.closest(options.runSelector) !== null,
        disabled: el.closest('[disabled],[aria-disabled="true"],[data-disabled]') !== null,
        brand: el.closest("[data-brand-mark]") !== null,
        thirdPartyLogo: el.closest("[data-third-party-logo]") !== null,
        invalid: el.matches(
          '[aria-invalid="true"],:has(> [aria-invalid="true"], > * > [aria-invalid="true"])',
        ),
      },
      style: {
        color: cs.color,
        placeholderColor: placeholder ? getComputedStyle(el, "::placeholder").color : cs.color,
        backgroundColor: cs.backgroundColor,
        borderColor: [
          cs.borderTopColor,
          cs.borderRightColor,
          cs.borderBottomColor,
          cs.borderLeftColor,
        ],
        borderWidth: [
          px(cs.borderTopWidth),
          px(cs.borderRightWidth),
          px(cs.borderBottomWidth),
          px(cs.borderLeftWidth),
        ],
        borderStyle: [
          cs.borderTopStyle,
          cs.borderRightStyle,
          cs.borderBottomStyle,
          cs.borderLeftStyle,
        ],
        outlineColor: cs.outlineColor,
        outlineStyle: cs.outlineStyle,
        outlineWidth: px(cs.outlineWidth),
        fill: cs.fill,
        stroke: cs.stroke,
        boxShadow: cs.boxShadow,
        radius: [
          cs.borderTopLeftRadius,
          cs.borderTopRightRadius,
          cs.borderBottomRightRadius,
          cs.borderBottomLeftRadius,
        ],
        fontSize: px(cs.fontSize),
        fontWeight: Number(cs.fontWeight),
        letterSpacing: ls,
        textTransform: cs.textTransform,
        fontFamily: cs.fontFamily,
        padding: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
        gap: [gap(cs.rowGap), gap(cs.columnGap)],
      },
      backdrop: text === null ? [] : backdropOf(el),
      opacity,
      truncated,
      hasFullText: near(
        el,
        "[title]:not([title='']),[aria-label],[aria-description],[aria-describedby],[data-slot=tooltip-trigger]",
        4,
      ),
    });
  }
  return samples;
}
