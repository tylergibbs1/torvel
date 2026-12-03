import { describe, expect, it } from "vitest";
import { resolveEndpoint } from "../../src/data/server/connection.ts";
import { withFallback } from "../../src/data/server/select.ts";
import { createMockSource, type WorkspaceSource } from "../../src/data/source.ts";
import type { ExperimentProgress } from "../../src/data/types.ts";

const TOKEN = "t".repeat(43);

function host(search: string, unbuilt?: unknown) {
  const store = new Map<string, string>();
  const urls: string[] = [];
  return {
    urls,
    location: { search, pathname: "/", hash: "" },
    history: { replaceState: (_d: unknown, _u: string, url: string) => urls.push(url) },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
    ...(unbuilt === undefined ? {} : { unbuilt }),
  };
}

describe("resolveEndpoint", () => {
  it("prefers the desktop bridge", () => {
    const h = host("", {
      server: { url: "http://127.0.0.1:4100", token: TOKEN },
      version: "0.1.0",
    });
    expect(resolveEndpoint(h)).toEqual({ url: "http://127.0.0.1:4100", token: TOKEN });
  });

  it("reads ?server=&token= and moves the token out of the address bar", () => {
    const h = host(`?server=4100&token=${TOKEN}&x=1`);
    expect(resolveEndpoint(h)).toEqual({ url: "http://127.0.0.1:4100", token: TOKEN });
    expect(h.urls).toEqual(["/?server=4100&x=1"]);
    // A reload (token gone from the URL) still connects.
    const reloaded = { ...h, location: { ...h.location, search: "?server=4100&x=1" } };
    expect(resolveEndpoint(reloaded)?.token).toBe(TOKEN);
  });

  it("never sends the token to a non-loopback host", () => {
    expect(resolveEndpoint(host(`?server=http://example.com&token=${TOKEN}`))).toBeNull();
    expect(resolveEndpoint(host(""))).toBeNull();
  });
});

describe("withFallback", () => {
  it("switches to the fallback when the server cannot load, keeping subscriptions", async () => {
    let push: ((p: ExperimentProgress) => void) | null = null;
    const mock: WorkspaceSource = {
      ...createMockSource(),
      subscribeExperiment: (l) => {
        push = l;
        l({ status: "idle", replications: [] });
        return () => {};
      },
    };
    const failing = { ...createMockSource(), loadProject: () => Promise.reject(new Error("down")) };
    const source = withFallback(failing, () => mock);
    const seen: unknown[] = [];
    source.subscribeExperiment((p) => seen.push(p.status));
    const warn = console.warn;
    console.warn = () => {};
    const loaded = await source.loadProject().finally(() => {
      console.warn = warn;
    });
    expect(loaded.project.name).toBe("Production line");
    (push as ((p: ExperimentProgress) => void) | null)?.({ status: "cancelled", replications: [] });
    expect(seen).toEqual(["idle", "idle", "cancelled"]);
  });
});
