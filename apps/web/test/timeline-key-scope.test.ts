// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { controlOwnsKey, keyScope, keySurface, scopesAt } from "../src/workspace/key-scope.ts";
import { commandAt, KEYMAPS } from "../src/workspace/keymap.ts";

function el(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

describe("key scopes", () => {
  it("resolves timeline keys first inside the timeline, workspace keys elsewhere", () => {
    const attr = Object.entries(keyScope("timeline"))[0] ?? ["", ""];
    const root = el(
      `<section ${attr[0]}="${attr[1]}"><div id="in"></div></section><div id="out"></div>`,
    );
    expect(scopesAt(root.querySelector("#in"))).toEqual(["timeline", "workspace"]);
    expect(scopesAt(root.querySelector("#out"))).toEqual(["workspace"]);
  });

  it("leaves Space and the arrows to a focused tab or button, not to the lanes", () => {
    const surface = Object.keys(keySurface)[0] ?? "";
    const root = el(
      `<div role="tab" id="tab"></div><button id="btn"></button><div ${surface} role="slider" id="ruler"></div><div id="lanes" ${surface} tabindex="0"></div>`,
    );
    expect(controlOwnsKey(root.querySelector("#tab"), "ArrowLeft")).toBe(true);
    expect(controlOwnsKey(root.querySelector("#btn"), "Space")).toBe(true);
    expect(controlOwnsKey(root.querySelector("#btn"), "J")).toBe(false);
    expect(controlOwnsKey(root.querySelector("#ruler"), "ArrowLeft")).toBe(false);
    expect(controlOwnsKey(root.querySelector("#lanes"), "Space")).toBe(false);
  });

  it("a focused list, tree or tab keeps its arrows: workspace arrow commands only fire elsewhere", () => {
    const root = el(`<div role="treeitem" id="row"></div><div id="plain"></div>`);
    const keymap = KEYMAPS.torvel;
    expect(commandAt(keymap, "ArrowLeft", root.querySelector("#row"))).toBeNull();
    expect(commandAt(keymap, "ArrowLeft", root.querySelector("#plain"))).toBe("edit.nudgeLeft");
    expect(commandAt(keymap, "R", root.querySelector("#row"))).toBe("edit.rotateClockwise");
  });
});
