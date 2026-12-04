# Third-party notices

## Pascal editor — design tokens and UI patterns

Torvel's Graphite design tokens (surfaces, elevation scale, radius, accent) and several canvas overlay/interaction patterns are adapted from Pascal editor (https://github.com/pascalorg/editor).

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

## Lucide icons

Toolbar, panel and menu icons come from `lucide-react` (flowchart block icons are our own, `apps/web/src/workspace/BlockIcon.tsx`). Source: https://github.com/lucide-icons/lucide. ISC License, Copyright (c) 2026 Lucide Icons and Contributors.

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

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

AnyLogic is a trademark of The AnyLogic Company. FlexSim is a trademark of FlexSim Software Products, Inc. Plant Simulation is a trademark of Siemens. Arena is a trademark of Rockwell Automation. Simio is a trademark of Simio LLC. AutoMod is a trademark of its owner. Eclipse is a trademark of the Eclipse Foundation. Torvel is not affiliated with, endorsed by or sponsored by any of them; the names appear only to describe familiarity or comparison.
