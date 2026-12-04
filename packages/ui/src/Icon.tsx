import type { SVGProps } from "react";
import { cx } from "./cx.ts";
import { type Glyph, ICONS, type IconName } from "./icon-paths.ts";

/** Icon sizes, in px. 12 sits beside 11–12 px text, 16 beside 13–15 px text and in buttons. */
export type IconSize = 12 | 16 | 20;

/** The box class for each size, shared with BrandLogo so logos sit in icon rows. */
export const ICON_BOX: Readonly<Record<IconSize, string>> = {
  12: "size-3",
  16: "size-4",
  20: "size-5",
};
/**
 * Stroke weight on screen, in px. Strokes do not scale with the box (`non-scaling-stroke`), so a
 * 12 px icon keeps a full pixel instead of thinning to 0.75, and a 20 px one gains only a quarter.
 */
const WEIGHT: Readonly<Record<IconSize, number>> = { 12: 1, 16: 1, 20: 1.25 };

/** What the set decides (box, paint, accessible name) is not a prop; event and focus props pass through. */
type Owned =
  | "children"
  | "viewBox"
  | "width"
  | "height"
  | "fill"
  | "stroke"
  | "role"
  | `aria-${string}`;

/** Paint shared by every stroked path; on the paths themselves so the tree stays one level deep. */
const LINE = {
  stroke: "currentColor",
  strokeLinecap: "square",
  strokeLinejoin: "round",
  vectorEffect: "non-scaling-stroke",
} as const;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, Owned> {
  name: IconName;
  size?: IconSize;
  /** Names the icon for assistive tech. Without it the icon is decorative and hidden. */
  label?: string;
}

/** One of Torvel's interface icons (icon-paths.ts), drawn in `currentColor`. */
export function Icon({ name, size = 16, label, className, ...rest }: IconProps) {
  const def = ICONS[name];
  const g: Glyph = size === 12 && "small" in def ? def.small : def;
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      data-glyph={name}
      {...rest}
      className={cx(ICON_BOX[size], "shrink-0", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {g.fill && <path d={g.fill} fill="currentColor" />}
      {g.stroke && <path d={g.stroke} {...LINE} strokeWidth={WEIGHT[size]} />}
      {g.dash && (
        <path
          d={g.dash}
          {...LINE}
          strokeWidth={WEIGHT[size]}
          strokeLinecap="butt"
          strokeDasharray="1.5 2"
        />
      )}
    </svg>
  );
}
