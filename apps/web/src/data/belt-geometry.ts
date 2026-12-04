import type { Belt } from "@torvel/contracts";
import type { XY } from "./types.ts";

/**
 * Points along a drawn belt's centre line, in plan metres, about every `step` metres along
 * curves (a straight gives its end). Floating-point trigonometry: for pictures only. The model
 * takes a drawn belt's length from `beltLength` in contracts, which needs none.
 */
export function beltPolyline(belt: Pick<Belt, "start" | "heading" | "pieces">, step = 0.25): XY[] {
  const rad = Math.PI / 180;
  let { x, y } = belt.start;
  let heading = belt.heading;
  const out: XY[] = [{ x, y }];
  for (const p of belt.pieces) {
    if (p.kind === "straight") {
      x += p.length * Math.cos(heading * rad);
      y += p.length * Math.sin(heading * rad);
      out.push({ x, y });
      continue;
    }
    const sign = Math.sign(p.angle);
    // The arc's centre lies on the side the belt turns toward.
    const cx = x - sign * p.radius * Math.sin(heading * rad);
    const cy = y + sign * p.radius * Math.cos(heading * rad);
    const n = Math.max(2, Math.ceil((p.radius * Math.abs(p.angle) * rad) / step));
    const from = heading;
    for (let i = 1; i <= n; i++) {
      const h = from + (p.angle * i) / n;
      x = cx + sign * p.radius * Math.sin(h * rad);
      y = cy - sign * p.radius * Math.cos(h * rad);
      out.push({ x, y });
    }
    heading = from + p.angle;
  }
  return out;
}

/** The outline of a belt's running surface, `margin` metres wider each side: a closed polygon. */
export function beltOutline(
  belt: Pick<Belt, "start" | "heading" | "pieces" | "width">,
  margin = 0,
): XY[] {
  const line = beltPolyline(belt);
  const half = belt.width / 2 + margin;
  const side = (sign: number) =>
    line.map((p, i) => {
      const a = line[Math.max(0, i - 1)] ?? p;
      const b = line[Math.min(line.length - 1, i + 1)] ?? p;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return {
        x: p.x - (sign * half * (b.y - a.y)) / len,
        y: p.y + (sign * half * (b.x - a.x)) / len,
      };
    });
  return [...side(1), ...side(-1).reverse()];
}
