// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { playWhenVisible } from "../src/demos/stage.ts";

type Seen = (entries: { isIntersecting: boolean }[]) => void;

/** A root with one visible stage, and a handle to tell it when it scrolls in or out of view. */
function setup() {
  let seen: Seen = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: Seen) {
        seen = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  document.body.innerHTML = `<div id="root"><div class="fx-stage" data-w="400" data-h="300"><svg class="fx-cursor"></svg></div></div>`;
  const root = document.getElementById("root") as HTMLElement;
  const stage = root.querySelector(".fx-stage") as HTMLElement;
  Object.defineProperty(stage, "offsetParent", { get: () => document.body });
  return { root, stage, view: (on: boolean) => seen([{ isIntersecting: on }]) };
}

afterEach(() => vi.unstubAllGlobals());

describe("a demo that stops playing", () => {
  test("goes back to its poster frame instead of freezing mid-beat", async () => {
    const { root, stage, view } = setup();
    playWhenVisible(root, {
      async script(a) {
        a.set("beat", "empty pane");
        await a.wait(60_000);
      },
      poster(s) {
        s.dataset.beat = "finished step";
      },
    });
    view(true);
    await Promise.resolve();
    expect(stage.dataset.beat).toBe("empty pane");
    view(false);
    expect(stage.dataset.beat).toBe("finished step");
    expect(stage.querySelector(".fx-cursor")?.hasAttribute("data-on")).toBe(false);
  });
});
