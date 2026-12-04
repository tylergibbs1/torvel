import { describe, expect, it } from "vitest";
import { resolveSourceChoice } from "../../src/data/server/connection.ts";
import { sourceFor } from "../../src/data/server/select.ts";
import { serverConnection } from "../../src/data/server/server-source.ts";
import { createMockSource } from "../../src/data/source.ts";

const TOKEN = "t".repeat(43);

function host(search: string, torvel?: unknown) {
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
    ...(torvel === undefined ? {} : { torvel }),
  };
}

describe("resolveSourceChoice", () => {
  it("prefers the desktop bridge", () => {
    const h = host("", {
      server: { url: "http://127.0.0.1:4100", token: TOKEN },
      version: "0.1.0",
    });
    expect(resolveSourceChoice(h)).toEqual({
      kind: "server",
      endpoint: { url: "http://127.0.0.1:4100", token: TOKEN },
    });
  });

  it("reads ?server=&token= and moves the token out of the address bar", () => {
    const h = host(`?server=4100&token=${TOKEN}&x=1`);
    expect(resolveSourceChoice(h)).toEqual({
      kind: "server",
      endpoint: { url: "http://127.0.0.1:4100", token: TOKEN },
    });
    expect(h.urls).toEqual(["/?server=4100&x=1"]);
    // A reload (token gone from the URL) still connects.
    const reloaded = { ...h, location: { ...h.location, search: "?server=4100&x=1" } };
    expect(resolveSourceChoice(reloaded)).toMatchObject({ kind: "server" });
  });

  it("opens the sample only when asked, or when nothing names a server", () => {
    expect(resolveSourceChoice(host("?sample"))).toEqual({ kind: "sample", why: "requested" });
    expect(resolveSourceChoice(host(`?sample&server=4100&token=${TOKEN}`))).toEqual({
      kind: "sample",
      why: "requested",
    });
    expect(resolveSourceChoice(host(""))).toEqual({ kind: "sample", why: "no-server" });
  });

  // The bug: each of these used to resolve to "no server" and silently open the sample.
  it("says why a server it was given cannot be used, instead of opening the sample", () => {
    expect(resolveSourceChoice(host("?server=4100"))).toEqual({
      kind: "misconfigured",
      problem: "token-missing",
      server: "http://127.0.0.1:4100",
    });
    expect(resolveSourceChoice(host("?server=4100&token=short"))).toEqual({
      kind: "misconfigured",
      problem: "token-invalid",
      server: "http://127.0.0.1:4100",
    });
    expect(resolveSourceChoice(host(`?server=http://example.com&token=${TOKEN}`))).toEqual({
      kind: "misconfigured",
      problem: "address-invalid",
      server: "http://example.com",
    });
    expect(resolveSourceChoice(host("", { server: { url: "http://example.com" } }))).toMatchObject({
      kind: "misconfigured",
    });
  });
});

describe("sourceFor", () => {
  it("gives a misconfigured window a source that fails loudly, not sample data", () => {
    const source = sourceFor(
      { kind: "misconfigured", problem: "token-missing", server: "http://127.0.0.1:1" },
      () => createMockSource(),
    );
    expect(() => source.loadProject()).toThrow(/token-missing/);
  });
});

describe("serverConnection", () => {
  it("maps the client's socket state to what the status strip shows", () => {
    expect(serverConnection("open")).toBe("connected");
    expect(serverConnection("connecting")).toBe("reconnecting");
    expect(serverConnection("reconnecting")).toBe("reconnecting");
    expect(serverConnection("closed")).toBe("offline");
    expect(createMockSource().subscribeConnection).toBeTypeOf("function");
  });
});
