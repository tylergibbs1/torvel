import { COMMANDS } from "@torvel/commands";
import { isIconName } from "@torvel/ui";
import { describe, expect, it } from "vitest";

/**
 * The command catalog names its icon as a string (packages/commands cannot import the UI kit), so
 * this is where a name that is not in the kit's icon set fails.
 */
describe("command catalog icons", () => {
  it("names an icon from the kit's set for every command", () => {
    const unknown = COMMANDS.filter((c) => !isIconName(c.ui.icon)).map(
      (c) => `${c.name}: ${c.ui.icon}`,
    );
    expect(unknown).toEqual([]);
  });
});
