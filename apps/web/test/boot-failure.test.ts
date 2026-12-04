import { describe, expect, it } from "vitest";
import { type BootPhase, bootReducer } from "../src/boot/boot-phase.ts";
import { ServerError } from "../src/data/server/client.ts";

const connecting: BootPhase = { kind: "connecting", wait: "status" };
const fail = (stage: "project" | "app", error: unknown) =>
  bootReducer(connecting, { type: "load-failed", stage, error }, "127.0.0.1:4100");

describe("boot failures name what actually failed", () => {
  it("a missing module is the app failing to load, not the project", () => {
    // What Vite throws when a lazily imported workspace module has a broken import.
    const error = new SyntaxError(
      "The requested module '/src/workspace/canvas/overlays.tsx' does not provide an export named 'OverlayBand'",
    );
    expect(fail("app", error)).toMatchObject({ kind: "failed", failure: { kind: "app-failed" } });
  });

  it("nothing answering is unreachable", () => {
    expect(fail("project", new ServerError("timeout", "no answer"))).toMatchObject({
      failure: { kind: "unreachable" },
    });
  });

  it("an error answer from the server is the server's error", () => {
    expect(fail("project", new ServerError("internal", "boom"))).toMatchObject({
      failure: { kind: "server-error", message: "boom" },
    });
  });

  it("anything else while reading the project is the project failing to open", () => {
    expect(fail("project", new Error("bad layout"))).toMatchObject({
      failure: { kind: "load-failed", message: "bad layout" },
    });
  });
});
