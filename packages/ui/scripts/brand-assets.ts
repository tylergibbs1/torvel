/**
 * Every raster and icon file of the Torvel logo, built from the mark geometry in `src/logo-geometry.ts`.
 * `pnpm gen:brand` writes them; `pnpm gen:brand --check` fails when one is stale. Rasterised with
 * resvg (pinned devDependency) so the bytes are the same on every machine.
 *
 * Outputs (paths relative to the repo root):
 * - Web: favicon.svg (follows the browser theme), favicon-32.png, apple-touch-icon.png.
 * - macOS: icon.icns, a squircle tile on Apple's 1024 grid (824 body, 100 margin for the shadow).
 * - Windows: icon.ico. Linux: icons/<n>x<n>.png. icon.png is the window icon for both.
 */
import { Resvg } from "@resvg/resvg-js";
import { GRID, MARK, type MarkDrawing } from "../src/logo-geometry.ts";
import { colors } from "../src/tokens.ts";

const INK = colors.dark.text;
const ACCENT = colors.dark.accent;
const TILE_TOP = "#2a2a2f";
const TILE_BOTTOM = "#121214";

/** A macOS-style continuous-corner tile: superellipse |x|^5 + |y|^5 = a^5 around (c, c). */
function squircle(c: number, a: number): string {
  const steps = 256;
  const points: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (2 * Math.PI * i) / steps;
    const x = c + a * Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** 0.4;
    const y = c + a * Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** 0.4;
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `M${points.join("L")}Z`;
}

function markGroup(drawing: MarkDrawing, x: number, y: number, scale: number): string {
  const m = MARK[drawing];
  return (
    `<g transform="translate(${x} ${y}) scale(${scale})">` +
    `<path d="${m.built}" fill="${INK}"/>` +
    `<path d="${m.open}" fill="${ACCENT}" fill-rule="evenodd"/></g>`
  );
}

const gradient =
  `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="${TILE_TOP}"/><stop offset="1" stop-color="${TILE_BOTTOM}"/>` +
  `</linearGradient>`;

/**
 * Tiles up to 48 px draw the small mark, enlarged so it survives 16 px; from 64 px the mark is
 * 32 px or more and the seven modules read.
 */
const SMALL_TILE_MAX = 48;
const markShare = (px: number) => (px <= SMALL_TILE_MAX ? 0.625 : 0.5);
const tileDrawing = (px: number): MarkDrawing => (px <= SMALL_TILE_MAX ? "small" : "modules");

/** macOS app icon: squircle body 824/1024 with a hairline rim and a soft drop shadow. */
export function macTileSvg(px: number): string {
  const body = squircle(512, 412);
  const share = markShare(px);
  const size = 1024 * share;
  const scale = size / GRID;
  const offset = (1024 - size) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${px}" height="${px}">` +
    `<defs>${gradient}<filter id="s" x="-10%" y="-10%" width="120%" height="125%">` +
    `<feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.3"/></filter></defs>` +
    `<path d="${body}" fill="url(#g)" filter="url(#s)"/>` +
    `<path d="${body}" fill="none" stroke="#fff" stroke-opacity="0.12" stroke-width="4"/>` +
    markGroup(tileDrawing(px), offset, offset, scale) +
    `</svg>`
  );
}

/** Windows, Linux and web tiles: a rounded square. `bleed` fills the canvas (iOS masks it). */
export function squareTileSvg(px: number, bleed = false): string {
  const inset = bleed ? 0 : 64;
  const side = 1024 - 2 * inset;
  const radius = bleed ? 0 : 0.2 * side;
  const share = markShare(px);
  const size = 1024 * share;
  const offset = (1024 - size) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${px}" height="${px}">` +
    `<defs>${gradient}</defs>` +
    `<rect x="${inset}" y="${inset}" width="${side}" height="${side}" rx="${radius}" fill="url(#g)"/>` +
    markGroup(tileDrawing(px), offset, offset, size / GRID) +
    `</svg>`
  );
}

/** Browser-tab icon: the small mark, dark ink on light browser chrome and light ink on dark. */
export function faviconSvg(): string {
  const m = MARK.small;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID} ${GRID}"><title>Torvel</title>` +
    `<style>.b{fill:${colors.light.text}}@media (prefers-color-scheme:dark){.b{fill:${INK}}}</style>` +
    `<path class="b" d="${m.built}"/>` +
    `<path d="${m.open}" fill="${ACCENT}" fill-rule="evenodd"/></svg>\n`
  );
}

export function png(svg: string): Buffer {
  return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
}

export function rgba(svg: string): Buffer {
  return Buffer.from(new Resvg(svg, { font: { loadSystemFonts: false } }).render().pixels);
}

/** Apple's icns run-length coding of one channel: runs of 3–130 equal bytes, else literals. */
function packChannel(bytes: Uint8Array): Buffer {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let run = 1;
    while (i + run < bytes.length && run < 130 && bytes[i + run] === bytes[i]) run++;
    if (run >= 3) {
      out.push(0x80 + run - 3, bytes[i] ?? 0);
      i += run;
      continue;
    }
    const start = i;
    while (i < bytes.length && i - start < 128) {
      if (i + 2 < bytes.length && bytes[i] === bytes[i + 1] && bytes[i] === bytes[i + 2]) break;
      i++;
    }
    out.push(i - start - 1, ...bytes.subarray(start, i));
  }
  return Buffer.from(out);
}

/** An ic04/ic05 payload: "ARGB", then each channel run-length coded (as iconutil writes them). */
function argb(pixels: Buffer): Buffer {
  const n = pixels.length / 4;
  const channels = [3, 0, 1, 2].map((c) => {
    const plane = new Uint8Array(n);
    for (let p = 0; p < n; p++) plane[p] = pixels[p * 4 + c] ?? 0;
    return packChannel(plane);
  });
  return Buffer.concat([Buffer.from("ARGB", "ascii"), ...channels]);
}

/**
 * ICNS with every iconset size, 16–512 at 1x and 2x. 16 and 32 at 1x are ARGB (macOS does not
 * read PNG in those slots); the rest are PNG.
 */
export function icns(svgFor: (px: number) => string): Buffer {
  const entries: [string, number, "argb" | "png"][] = [
    ["ic04", 16, "argb"],
    ["ic05", 32, "argb"],
    ["ic11", 32, "png"],
    ["ic12", 64, "png"],
    ["ic07", 128, "png"],
    ["ic13", 256, "png"],
    ["ic08", 256, "png"],
    ["ic14", 512, "png"],
    ["ic09", 512, "png"],
    ["ic10", 1024, "png"],
  ];
  const chunks = entries.map(([type, px, format]) => {
    const data = format === "png" ? png(svgFor(px)) : argb(rgba(svgFor(px)));
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([head, data]);
  });
  const header = Buffer.alloc(8);
  header.write("icns", 0, "ascii");
  header.writeUInt32BE(8 + chunks.reduce((n, c) => n + c.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

/** ICO with PNG payloads (Windows Vista and later read PNG entries at every size). */
export function ico(images: readonly { px: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const dir = images.map(({ px, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(px >= 256 ? 0 : px, 0);
    e.writeUInt8(px >= 256 ? 0 : px, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...dir, ...images.map((i) => i.data)]);
}

const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512] as const;
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

/** Every generated file, keyed by its path from the repo root. */
export function brandAssets(): Map<string, Buffer | string> {
  const square = new Map<number, Buffer>();
  const squarePng = (px: number) => {
    const hit = square.get(px) ?? png(squareTileSvg(px));
    square.set(px, hit);
    return hit;
  };
  const out = new Map<string, Buffer | string>();
  out.set("apps/web/public/favicon.svg", faviconSvg());
  out.set("apps/web/public/favicon-32.png", squarePng(32));
  out.set("apps/web/public/apple-touch-icon.png", png(squareTileSvg(180, true)));
  out.set("apps/desktop/build/icon.icns", icns(macTileSvg));
  out.set("apps/desktop/build/dock.png", png(macTileSvg(1024)));
  out.set("apps/desktop/build/icon.ico", ico(ICO_SIZES.map((px) => ({ px, data: squarePng(px) }))));
  for (const px of LINUX_SIZES) out.set(`apps/desktop/build/icons/${px}x${px}.png`, squarePng(px));
  out.set("apps/desktop/build/icon.png", squarePng(512));
  return out;
}
