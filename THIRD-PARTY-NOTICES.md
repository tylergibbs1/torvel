# Third-party notices

## Pascal editor — design tokens and UI patterns

Torvel's Graphite design tokens (surfaces, elevation scale, radius, accent) and several canvas overlay/interaction patterns are adapted from Pascal editor (https://github.com/pascalorg/editor). Re-implemented from its behaviour at commit 9c00a41 (no code copied; see `docs/audits/pascal-gaps.md`): clearance dimensions on the plan, arrow-key nudge that stops flush, quarter-turn keys with rigid group rotation, snap hysteresis, the footprint overlap check, the size in the hover pill, and selection and hover outlines that keep drawing (dimmed) through what covers them.

MIT License

Copyright (c) 2026 Pascal Group Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## React Flow (@xyflow/react) — process flowchart canvas

The Process view is built on React Flow (https://reactflow.dev), MIT License, Copyright (c) 2019-2025 webkid GmbH. The in-canvas attribution badge is hidden to keep the canvas calm; this notice is its credit.

## Inter typeface

The UI typeface, bundled from `@fontsource-variable/inter`. Source: https://github.com/rsms/inter. Copyright (c) 2016 The Inter Project Authors. Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).

## JetBrains Mono typeface

The monospace typeface for values, bundled from `@fontsource-variable/jetbrains-mono`. Source: https://github.com/JetBrains/JetBrainsMono. Copyright 2020 The JetBrains Mono Project Authors. Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).

## Third-party product logos

The agent connection setup shows the logos of the MCP clients `torvel mcp setup` configures, in `packages/ui/assets/brand-logos/` and drawn by `packages/ui/src/brand-logos.ts`. Each SVG was fetched unchanged from svgl (https://github.com/pheralb/svgl, MIT for the collection's code): https://svgl.app/library/claude-code.svg, https://svgl.app/library/claude-ai-icon.svg, https://svgl.app/library/cursor_light.svg, https://svgl.app/library/cursor_dark.svg, https://svgl.app/library/codex_light.svg and https://svgl.app/library/codex_dark.svg. The logos are not licensed by that MIT licence: each remains a trademark of its owner and appears only to name that product. Torvel's interface icons are its own (`packages/ui/src/icon-paths.ts`, Apache-2.0).

## t3code — test and lint tooling

`scripts/lib/cli-test-files.ts` (targeted test runs set up only the projects that own the named files) is adapted from t3code (https://github.com/pingdotgg/t3code). The shared Vitest settings (`retry: 0`, `allowOnly`, the fake-timer list in `vitest.shared.ts`), the knip ratchet and the staged pre-commit checks follow its configuration.

MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## solid-glass — agent activity interaction patterns

The agent supervision components in `packages/ui` (StepGroup, AskCard, ChangeDiff, TaskNotice and Working) follow interaction patterns from solid-glass (https://github.com/deeplethe/solid-glass, commit 6e8903e): tool calls folded into one line that opens to each step, a decision with its choices as buttons, a diff that colours only what was added or removed, a one-line completion notice with an outcome mark, and three dots lighting in turn. They are re-implemented in Torvel's own tokens and kit components; no code, styles or text were copied. Credited under its licence:

MIT License

Copyright (c) 2026 DeepLethe

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## NVIDIA SimReady Assets — 3D models

The 3D view's tote, carton, pallet and forklift meshes (`apps/web/src/workspace/three/assets/`) are adapted from NVIDIA SimReady Assets, https://huggingface.co/datasets/nvidia/simready-assets, revision f62cf2a912bab5c01111dc44f18edb72e889340f (assets `warehouse_klt_small_a01`, `box_cardboard_a01`, `pallet_block_a01`, `vehicle_forklift_orange_a01`). © NVIDIA Corporation. Licensed under the Creative Commons Attribution 4.0 International licence (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/.

Changes: converted from OpenUSD to glTF by `tools/mesh-pack/convert.py`; meshes merged, welded and decimated; textures, decals and UV coordinates removed; materials replaced by two surface roles; re-centred. NVIDIA does not endorse Torvel. The licence offers the material as-is, without warranties.

## Trademarks

AnyLogic is a trademark of The AnyLogic Company. FlexSim is a trademark of FlexSim Software Products, Inc. Plant Simulation is a trademark of Siemens. Arena is a trademark of Rockwell Automation. Simio is a trademark of Simio LLC. AutoMod is a trademark of its owner. Eclipse is a trademark of the Eclipse Foundation. Claude and Claude Code are trademarks of Anthropic, PBC. Cursor is a trademark of Anysphere, Inc. Codex and OpenAI are trademarks of OpenAI. Torvel is not affiliated with, endorsed by or sponsored by any of them; the names appear only to describe familiarity or comparison.
