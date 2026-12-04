// Loaded only with TORVEL_FAKE_TIMERS=1 (vitest.shared.ts): every test starts on fake clocks.
import { afterEach, beforeEach, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});
