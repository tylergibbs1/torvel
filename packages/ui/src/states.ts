/**
 * The block-state vocabulary (StatusDot, legends, docs/DESIGN.md). Plain data, no React, so the
 * DESIGN.md generator can read it under node.
 */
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

export const STATE_LABEL: Readonly<Record<BlockState, string>> = {
  busy: "Busy",
  idle: "Idle",
  blocked: "Blocked",
  starved: "Starved",
  down: "Down",
  setup: "Setup",
  offShift: "Off shift",
};
