import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { type BlockState, STATE_LABEL, STATE_SHAPE, type StateShape } from "./states.ts";

export {
  BLOCK_STATES,
  type BlockState,
  STATE_LABEL,
  STATE_SHAPE,
  STATE_TOKEN,
  type StateShape,
} from "./states.ts";

const stateText: Record<BlockState, string> = {
  busy: "text-busy",
  idle: "text-idle",
  blocked: "text-blocked",
  starved: "text-starved",
  down: "text-down",
  setup: "text-setup",
  offShift: "text-off-shift",
};

/** 10×10 glyphs drawn in currentColor. Hollow shapes use a 1.5 stroke so they hold 3:1 at 10 px. */
const glyph: Record<StateShape, ReactNode> = {
  disc: <circle cx="5" cy="5" r="4" fill="currentColor" />,
  ring: <circle cx="5" cy="5" r="3.25" fill="none" stroke="currentColor" strokeWidth="1.5" />,
  square: <rect x="1.5" y="1.5" width="7" height="7" rx="0.5" fill="currentColor" />,
  triangle: (
    <path
      d="M1.5 2.25h7L5 8.25z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  ),
  cross: <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />,
  diamond: <path d="M5 0.75L9.25 5 5 9.25 0.75 5z" fill="currentColor" />,
  bar: <rect x="1" y="3.75" width="8" height="2.5" rx="0.5" fill="currentColor" />,
};

/** A block's live state as a coloured shape with an accessible name. */
export function StatusDot({
  state,
  label = STATE_LABEL[state],
  pulse = false,
  className,
}: {
  state: BlockState;
  /** Localised state name; read by screen readers and shown on hover. */
  label?: string;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-state={state}
      className={cx("relative inline-grid size-2.5 shrink-0", stateText[state], className)}
    >
      {pulse && (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full bg-current opacity-40 motion-safe:animate-ping"
        />
      )}
      <svg viewBox="0 0 10 10" className="relative size-full" aria-hidden>
        {glyph[STATE_SHAPE[state]]}
      </svg>
    </span>
  );
}

/**
 * The same state glyph inside an SVG (the floor plan), centred on `cx, cy`, `size` px across,
 * with a halo ring in `halo` so it reads on any floor. Colour never carries the state alone.
 */
export function StateGlyph({
  state,
  cx: x,
  cy: y,
  size = 10,
  label = STATE_LABEL[state],
  halo = "var(--bg)",
}: {
  state: BlockState;
  cx: number;
  cy: number;
  size?: number;
  label?: string;
  halo?: string;
}) {
  return (
    <svg
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      viewBox="-1 -1 12 12"
      overflow="visible"
      className={stateText[state]}
      data-state={state}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <circle cx="5" cy="5" r="6" fill={halo} opacity={0.85} />
      {glyph[STATE_SHAPE[state]]}
    </svg>
  );
}

/** Key for every surface that shows block states: shape, colour and name side by side. */
export function StateLegend({
  states,
  label,
  className,
}: {
  states: readonly BlockState[];
  /** Localised state name. */
  label: (state: BlockState) => string;
  className?: string;
}) {
  return (
    <ul
      className={cx(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-11 text-muted-foreground",
        className,
      )}
    >
      {states.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <StatusDot state={s} label={label(s)} />
          <span aria-hidden>{label(s)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Where a simulation run is. Deliberately not a block state: a paused run is not a blocked
 * machine, so run status has its own glyphs and never borrows StatusDot's shapes.
 */
export type RunGlyph = "starting" | "running" | "paused" | "finished" | "stopped" | "failed";

export const RUN_GLYPHS = [
  "starting",
  "running",
  "paused",
  "finished",
  "stopped",
  "failed",
] as const satisfies readonly RunGlyph[];

/** Media-control shapes: ▶ running, ‖ paused, ✓ finished, ■ stopped, ! failed, an arc starting. */
const runGlyph: Record<RunGlyph, ReactNode> = {
  starting: (
    <path
      d="M5 1.25a3.75 3.75 0 1 1-3.75 3.75"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  ),
  running: <path d="M2.75 1.5v7l6-3.5z" fill="currentColor" strokeLinejoin="round" />,
  paused: (
    <>
      <rect x="2" y="1.5" width="2.25" height="7" rx="0.5" fill="currentColor" />
      <rect x="5.75" y="1.5" width="2.25" height="7" rx="0.5" fill="currentColor" />
    </>
  ),
  finished: (
    <path
      d="M1.5 5.25l2.25 2.25L8.5 2.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  stopped: <rect x="2" y="2" width="6" height="6" rx="0.75" fill="currentColor" />,
  failed: (
    <>
      <path d="M5 1.25v4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="5" cy="8.25" r="1.05" fill="currentColor" />
    </>
  ),
};

/**
 * A running run takes the busy state colour (green is the Run button's alone), a failed one the
 * danger role; the rest stay neutral.
 */
const runText: Record<RunGlyph, string> = {
  starting: "text-muted-foreground motion-safe:animate-spin motion-safe:[animation-duration:1.2s]",
  running: "text-busy",
  paused: "text-fg",
  finished: "text-muted-foreground",
  stopped: "text-faint",
  failed: "text-danger",
};

/** A run's status as a 10 px media glyph with an accessible name. */
export function RunStatusGlyph({
  status,
  label,
  className,
}: {
  status: RunGlyph;
  /** Localised status name; read by screen readers and shown on hover. */
  label: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-run-status={status}
      className={cx("inline-grid size-2.5 shrink-0", runText[status], className)}
    >
      <svg viewBox="0 0 10 10" className="size-full" aria-hidden>
        {runGlyph[status]}
      </svg>
    </span>
  );
}
