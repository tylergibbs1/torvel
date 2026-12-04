import { z } from "zod";
import { defineCommand } from "../command.ts";
import { DESIGN_MD, DESIGN_TOKENS } from "../design.generated.ts";

export const DesignSpec = z
  .object({
    markdown: z.string().describe("docs/DESIGN.md: YAML token frontmatter plus the prose rules."),
    tokens: z.record(z.string(), z.unknown()).describe("The frontmatter as JSON."),
  })
  .strict();

export const designGet = defineCommand({
  name: "design.get",
  title: "Design system",
  use: "Use before building UI, reports or screenshots that should look native to Torvel.",
  description:
    "Torvel's design system in the Google Labs DESIGN.md format: colour tokens for the dark and light themes, type scale, radii, spacing, elevation, component recipes and colour-by ramps, then the rules for using them. Also served as the MCP resource torvel://design.",
  scope: "read",
  ui: { label: "Design System", icon: "palette" },
  input: {},
  output: DesignSpec,
  examples: [{ title: "Read", input: {} }],
  handler: () => ({ markdown: DESIGN_MD, tokens: DESIGN_TOKENS }),
});
