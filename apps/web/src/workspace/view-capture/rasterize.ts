/**
 * Draws a laid-out element into an offscreen canvas, without touching the window: the element
 * is cloned with its computed styles inlined, canvases become images of their pixels, and the
 * clone is rendered as an SVG foreignObject image. Only what is inside the element is drawn,
 * so a capture can never show other windows, dialogs or the desktop.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

/** Default computed styles per element type, read once from an unstyled frame. */
class Defaults {
  private readonly frame: HTMLIFrameElement;
  private readonly cache = new Map<string, Map<string, string>>();

  constructor() {
    this.frame = document.createElement("iframe");
    this.frame.setAttribute("aria-hidden", "true");
    this.frame.tabIndex = -1;
    this.frame.style.cssText =
      "position:fixed;left:-10000px;top:0;width:100px;height:100px;border:0;visibility:hidden";
    document.body.append(this.frame);
  }

  of(el: Element): Map<string, string> {
    const key = `${el.namespaceURI} ${el.localName}`;
    let found = this.cache.get(key);
    if (found) return found;
    found = new Map();
    const doc = this.frame.contentDocument;
    if (doc?.body) {
      const host = el.namespaceURI === SVG ? doc.createElementNS(SVG, "svg") : doc.body;
      if (host !== doc.body) doc.body.append(host);
      const probe = doc.createElementNS(el.namespaceURI ?? XHTML, el.localName);
      host.append(probe);
      const cs = doc.defaultView?.getComputedStyle(probe);
      for (let i = 0; cs && i < cs.length; i++) {
        const p = cs.item(i);
        found.set(p, cs.getPropertyValue(p));
      }
      (host === doc.body ? probe : host).remove();
    }
    this.cache.set(key, found);
    return found;
  }

  dispose(): void {
    this.frame.remove();
  }
}

/**
 * Widths that compute to 0 while their style is none, so they match the default even when the
 * page set them; written always, or a style that is copied would draw a default-width line.
 */
const ALWAYS = /^(border-(top|right|bottom|left)-width|outline-width|column-rule-width)$/;

/** Only the properties that differ from the element type's default, so the image stays small. */
function styleText(source: Element, defaults: Defaults): string {
  const cs = getComputedStyle(source);
  const base = defaults.of(source);
  let text = "";
  for (let i = 0; i < cs.length; i++) {
    const p = cs.item(i);
    const v = cs.getPropertyValue(p);
    if (base.get(p) !== v || ALWAYS.test(p)) text += `${p}:${v};`;
  }
  return text;
}

const fontCache = new Map<string, Promise<string | null>>();

async function dataUrl(url: string): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * The page's Latin font faces as inline CSS: an SVG image cannot load the app's font files, and
 * a fallback font would wrap and clip text differently from what the user sees.
 */
async function fontFaces(): Promise<string> {
  const faces: Promise<string | null>[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const range = rule.style.getPropertyValue("unicode-range");
      if (range !== "" && !/U\+0+-F?FF\b/i.test(range)) continue;
      const src = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      if (!src) continue;
      const url = new URL(src, sheet.href ?? document.baseURI).href;
      let cached = fontCache.get(url);
      if (!cached) {
        cached = dataUrl(url);
        fontCache.set(url, cached);
      }
      const css = rule.cssText.replace(/src:[^;]+;/, "");
      faces.push(cached.then((d) => (d === null ? null : css.replace("{", `{src:url("${d}");`))));
    }
  }
  return (await Promise.all(faces)).filter((f) => f !== null).join("\n");
}

function canvasImage(canvas: HTMLCanvasElement, pixels: (c: HTMLCanvasElement) => string | null) {
  const img = document.createElementNS(XHTML, "img") as HTMLImageElement;
  const url = pixels(canvas);
  if (url !== null) img.setAttribute("src", url);
  return img;
}

/** A same-origin image as a data URL (the SVG image cannot load URLs); null when it cannot. */
function imageData(img: HTMLImageElement): string | null {
  if (!img.complete || img.naturalWidth === 0) return null;
  try {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")?.drawImage(img, 0, 0);
    return c.toDataURL("image/png");
  } catch {
    return null;
  }
}

/** Clones `source` with inline styles; scrolled boxes keep showing what the user scrolled to. */
function cloneStyled(
  source: Element,
  defaults: Defaults,
  pixels: (c: HTMLCanvasElement) => string | null,
): Element {
  const clone =
    source instanceof HTMLCanvasElement
      ? canvasImage(source, pixels)
      : (source.cloneNode(false) as Element);
  if (source instanceof HTMLImageElement) {
    const url = imageData(source);
    if (url !== null) clone.setAttribute("src", url);
    clone.removeAttribute("srcset");
  }
  if (source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement) {
    clone.setAttribute("value", source.value);
  }
  clone.setAttribute("style", styleText(source, defaults));
  const scrolled = source.scrollLeft !== 0 || source.scrollTop !== 0;
  for (const child of source.childNodes) {
    if (child instanceof Element) {
      const c = cloneStyled(child, defaults, pixels);
      if (scrolled) {
        c.setAttribute(
          "style",
          `${c.getAttribute("style") ?? ""}translate:${-source.scrollLeft}px ${-source.scrollTop}px;`,
        );
      }
      clone.append(c);
    } else if (child.nodeType === Node.TEXT_NODE) {
      clone.append(child.cloneNode(false));
    }
  }
  return clone;
}

/** The colour behind the element: its own background, else the nearest painted ancestor's. */
function backdrop(el: HTMLElement): string {
  for (let e: HTMLElement | null = el; e !== null; e = e.parentElement) {
    const bg = getComputedStyle(e).backgroundColor;
    if (bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  return "white";
}

function load(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "sync";
  img.src = url;
  return img.decode().then(() => img);
}

/**
 * The part `crop` (in the element's CSS pixels) of `root`, drawn `width` × `height` pixels.
 * `pixels` gives a canvas's current picture (a WebGL canvas must render first).
 */
export async function rasterize(
  root: HTMLElement,
  crop: Rect,
  size: { readonly width: number; readonly height: number },
  pixels: (c: HTMLCanvasElement) => string | null,
): Promise<HTMLCanvasElement> {
  const box = root.getBoundingClientRect();
  const defaults = new Defaults();
  let clone: Element;
  try {
    clone = cloneStyled(root, defaults, pixels);
  } finally {
    defaults.dispose();
  }
  // The root sits at the image's origin at its laid-out size.
  clone.setAttribute(
    "style",
    `${clone.getAttribute("style") ?? ""}position:relative;left:0;top:0;right:auto;bottom:auto;margin:0;transform:none;translate:none;width:${box.width}px;height:${box.height}px;`,
  );
  const scale = Math.min(4, Math.max(1, size.width / crop.width));
  const style = document.createElementNS(SVG, "style");
  style.textContent = await fontFaces();
  const svg = `<svg xmlns="${SVG}" width="${box.width * scale}" height="${box.height * scale}" viewBox="0 0 ${box.width} ${box.height}">${new XMLSerializer().serializeToString(style)}<foreignObject x="0" y="0" width="${box.width}" height="${box.height}">${new XMLSerializer().serializeToString(clone)}</foreignObject></svg>`;
  const image = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const out = document.createElement("canvas");
  out.width = size.width;
  out.height = size.height;
  const ctx = out.getContext("2d");
  if (ctx === null) throw new Error("No 2D canvas to draw the view into.");
  ctx.fillStyle = backdrop(root);
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(
    image,
    crop.x * scale,
    crop.y * scale,
    crop.width * scale,
    crop.height * scale,
    0,
    0,
    size.width,
    size.height,
  );
  return out;
}
