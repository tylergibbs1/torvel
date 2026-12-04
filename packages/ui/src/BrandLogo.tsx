import { BRAND_LOGOS, type BrandName } from "./brand-logos.ts";
import { cx } from "./cx.ts";
import { ICON_BOX, type IconSize } from "./Icon.tsx";

/** The same 1.5-unit margin on a 16 grid that interface icons keep, so a logo sits in their row. */
const MARGIN = 1.5 / 13;

export interface BrandLogoProps {
  product: BrandName;
  size?: IconSize;
  /** True when text beside the logo already names the product, so it is not read twice. */
  decorative?: boolean;
  className?: string;
}

/**
 * Another product's logo in its owner's colours (brand-logos.ts), sized on the icon grid. The
 * theme picks the light or dark variant through `light-dark()` and the surface's color-scheme.
 */
export function BrandLogo({ product, size = 16, decorative = false, className }: BrandLogoProps) {
  const logo = BRAND_LOGOS[product];
  const [x, y, w, h] = logo.viewBox;
  const pad = Math.max(w, h) * MARGIN;
  return (
    <svg
      viewBox={`${x - pad} ${y - pad} ${w + 2 * pad} ${h + 2 * pad}`}
      width={size}
      height={size}
      data-product={product}
      data-third-party-logo=""
      style={{ color: `light-dark(${logo.fill.light}, ${logo.fill.dark})` }}
      className={cx(ICON_BOX[size], "shrink-0", className)}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : logo.name}
      aria-hidden={decorative ? true : undefined}
    >
      <path d={logo.d} fillRule={logo.fillRule} fill="currentColor" />
    </svg>
  );
}
