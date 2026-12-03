import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import type { ColorToken } from "./tokens.ts";

/** Station states the UI can show. `offShift` mirrors the engine's `offShift` station state. */
export const BLOCK_STATES = [
  "busy",
  "idle",
  "blocked",
  "starved",
  "down",
  "setup",
  "offShift",
] as const;
export type BlockState = (typeof BLOCK_STATES)[number];

/** Colour never carries a state alone: each state also has its own shape (WCAG 1.4.1). */
export type StateShape = "disc" | "ring" | "square" | "triangle" | "cross" | "diamond" | "bar";

export const STATE_SHAPE: Readonly<Record<BlockState, StateShape>> = {
  busy: "disc",
  idle: "ring",
  blocked: "square",
  starved: "triangle",
  down: "cross",
  setup: "diamond",
  offShift: "bar",
};

/** The colour token of each state, one name for CSS (`var(--…)`) and canvas/3D lookups alike. */
export const STATE_TOKEN = {
  busy: "state-busy",
  idle: "state-idle",
  blocked: "state-blocked",
  starved: "state-starved",
  down: "state-down",
  setup: "state-setup",
  offShift: "state-off-shift",
} as const satisfies Readonly<Record<BlockState, ColorToken>>;

const stateText: Record<BlockState, string> = {
  busy: "text-busy",
  idle: "text-idle",
  blocked: "text-blocked",
  starved: "text-starved",
  down: "text-down",
  setup: "text-setup",
  offShift: "text-off-shift",
};

export const STATE_LABEL: Readonly<Record<BlockState, string>> = {
  busy: "Busy",
  idle: "Idle",
  blocked: "Blocked",
  starved: "Starved",
  down: "Down",
  setup: "Setup",
  offShift: "Off shift",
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
