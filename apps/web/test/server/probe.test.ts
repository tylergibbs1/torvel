import { afterEach, describe, expect, it, vi } from "vitest";
import { type ProbeHost, probeServer } from "../../src/data/server/probe.ts";

const endpoint = { url: "http://127.0.0.1:4100", token: "t".repeat(43) };

/** A WebSocket stand-in that opens, closes or hangs as told, a tick after it is made. */
function host(socket: "open" | "close" | "hang", health: "up" | "down"): ProbeHost {
  class FakeSocket {
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    constructor() {
      queueMicrotask(() => {
        if (socket === "open") this.onopen?.();
        if (socket === "close") this.onclose?.();
      });
    }
    close() {
      queueMicrotask(() => this.onclose?.());
    }
  }
  return {
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    fetch: (() =>
      health === "up"
        ? Promise.resolve(new Response())
        : Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("probeServer", () => {
  it("is ok when the socket opens", async () => {
    expect(await probeServer(endpoint, host("open", "up"))).toBe("ok");
  });

  it("calls a refused socket on a live server a refused token", async () => {
    expect(await probeServer(endpoint, host("close", "up"))).toBe("unauthorized");
  });

  it("calls a refused socket with no server behind it unreachable", async () => {
    expect(await probeServer(endpoint, host("close", "down"))).toBe("unreachable");
  });

  it("keeps waiting on a port that holds the connection without answering", async () => {
    vi.useFakeTimers();
    const result = probeServer(endpoint, host("hang", "up"), 4000);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await result).toBe("silent");
  });
});
