/**
 * Text on a canvas reads against the stage, not a box: a soft halo in the stage colour (`--bg`)
 * keeps it legible over lines and grid. Shared by 3D callouts and flowchart branch labels; the
 * plan draws the same halo as an SVG stroke.
 */
export const TEXT_HALO = {
  textShadow: "0 0 2px var(--bg), 0 0 3px var(--bg), 0 0 4px var(--bg), 0 0 6px var(--bg)",
} as const;
