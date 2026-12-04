import type { Speed } from "../../units.ts";

// Preset data lives in a `presets` folder, so check:clean-room requires its provenance entry.

export const VEHICLE_PRESETS = ["forklift", "agv", "amr"] as const;
export type VehiclePresetName = (typeof VEHICLE_PRESETS)[number];

/** Speeds in m/s, rates in m/s2: round numbers invented for Torvel, not any maker's data sheet. */
export const VEHICLE_PRESET_NUMBERS: Readonly<
  Record<VehiclePresetName, { speed: Speed["value"]; acceleration: number; deceleration: number }>
> = {
  forklift: { speed: 2.5, acceleration: 0.8, deceleration: 1 },
  agv: { speed: 1, acceleration: 0.25, deceleration: 0.5 },
  amr: { speed: 1.5, acceleration: 0.5, deceleration: 0.75 },
};
