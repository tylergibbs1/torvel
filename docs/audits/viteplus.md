# Vite+ trial

Trial run on 2026-12-03 in worktree `agent-aee63f714bfe46a89` (base `144829f`, plus one Biome format fix so the baseline passed). Vite+ 1.9.0, Node 24.22.1, pnpm 12.25.1, Bun 1.4.2, Apple M5 Pro (18 cores). The live tree was not touched. The worktree branch holds the finished trial, one commit per step.

## Verdict

**Don't adopt Vite+ now, not even the task cache.** Keep Biome, `tsc -b` and plain Vitest. Revisit when the triggers at the end of this file are met.

The port works. Every Biome guard we rely on has an oxlint version, and `vp run all` is green. But nothing gets faster at this repo's size, and the trial hit three correctness traps that the current setup cannot have:

1. **The task cache returned a stale pass for a type error.** TS 7's `tsc` is a Go binary, and Go skips libc for file reads, so Vite Task's automatic file tracking never sees what `tsc` reads. After adding `const x: number = "x"`, `vp run check:types` reported a cache hit and passed. Plain `tsc -b` failed. The trial fixes this with explicit input globs. That is the kind of hand-kept list that drifts silently.
2. **Parallel tasks poisoned each other's cache keys.** `tsc -b` writes `dist-types/` while `vp lint` and `vp fmt` list directories. The next run missed for both. The fix is negative input globs.
3. **Parallel tasks made the suite flaky on a loaded machine.** Four Vitest files timed out at 5 s when tests ran beside `tsc` and lint. `pnpm check` runs its steps one at a time and never did. A lint-guard probe task also raced `tsc` and Vitest: `tsc` failed on the probe files. A fail-fast kill once left 13 probe files in the tree.

Each trap has a fix in the trial, but each fix is config that someone has to keep correct by hand. That is the opposite of what `pnpm check` is for.

## Versions and stability

| Piece                            | Version                                                                                                                                                                 | Status                                                                                                                                                                             |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vite-plus` (`vp`)               | 1.9.0, published the day of the trial. 1.4 → 1.9 shipped in 6 weeks, about one minor a week.                                                                            | 1.x, but fast-moving. pnpm's release-age gate blocked it, and `pnpm add` added 10 `minimumReleaseAgeExclude` entries.                                                              |
| Bundled Vite                     | `@voidzero-dev/vite-plus-core@8.4.0`, a fork. `vp migrate` replaces `vite` with it through a pnpm override.                                                             | Behind upstream: we are on `vite@8.4.1`.                                                                                                                                           |
| Vitest                           | 5.1.2, upstream                                                                                                                                                         | Same as ours.                                                                                                                                                                      |
| oxlint                           | 1.96.0                                                                                                                                                                  | Stable. **JS plugins are "alpha and not subject to semver"** (oxlint config reference).                                                                                            |
| oxfmt                            | 0.81.0                                                                                                                                                                  | 0.x                                                                                                                                                                                |
| Type-aware lint / `--type-check` | `tsrs` 7.1.0-beta.tsrs7, a Rust port of TS 7.1                                                                                                                          | Beta. **It disagrees with our `tsc` 7.0.2**: it reports TS2883 in `packages/engine/src/nodes/pool.ts`, which `tsc -b` accepts. So `vp check`'s type check cannot replace `tsc -b`. |
| Remote cache                     | Configured in t3code as `run.cache.remote.url`, against a self-hosted server (`infra/task-cache`). Their comment says it works "before its published types include it". | Undocumented for users.                                                                                                                                                            |

Sources: Context7 `/voidzero-dev/vite-plus` (run, cache, check, CI and IDE guides) and `/websites/oxc_rs_guide_usage` (JS plugins, type-aware linting, nested config, oxfmt migration). `vp toolchain` gave the version tree. The exemplar was `pingdotgg/t3code`'s root `vite.config.ts` and `package.json`. One docs drift turned up: the `vp check` RFC lists `--no-type-check`, but the 1.9 CLI rejects it.

## Numbers

The host was shared with other agents the whole time (load average 50–100 on 18 cores). Runs were interleaved A/B, and the figures are medians with ranges. Treat differences under about 30% as noise.

### Full check

|                                      | `pnpm check` (Biome) | `vp run all`                                             |
| ------------------------------------ | -------------------- | -------------------------------------------------------- |
| Cold (no tsbuildinfo, no task cache) | 13.7 s (12.5–18.1)   | 16.6 s (14.1–19.1); 1 of 3 runs failed on a test timeout |
| Warm, nothing changed                | 10.1 s (9.9–14.2)    | **0.7–0.8 s** (8/8 cache hits)                           |
| Cache off (`--no-cache`)             | —                    | 10.9 s (10.3–16.5)                                       |

The warm number is the cache's only clear win, and it applies only when nothing changed. After an edit, the test task dominates, and any source change re-runs it in full. One leaf edit (`packages/ui/src/cx.ts`): `vp run all` took 27.0 s and `pnpm check` 23.2 s. One root edit (`packages/contracts/src/index.ts`): 47.4 s against 38.9 s. Both measured under load.

### Per-package caching

Per-package caching (`vp run -r test`, 13 packages, each running `vp test run` in its own folder) is the granular alternative:

|                         | `vp run -r test`                                     |
| ----------------------- | ---------------------------------------------------- |
| Warm                    | 2.7 s (13/13 hits; the replay alone costs about 2 s) |
| Leaf edit (`ui`)        | 13.5 s (11/13 hits; `ui` and `web` re-ran)           |
| Root edit (`contracts`) | 27.9 s (no hits), with 1 timeout                     |

Any change to the root `package.json` invalidates every package's test cache, because Vitest reads it. Per-package `tsc -b` cannot use automatic tracking at all (see trap 1).

### Lint and format (5 interleaved runs each)

|              | Biome 2.6.9           | Vite+                                                                                                   |
| ------------ | --------------------- | ------------------------------------------------------------------------------------------------------- |
| Lint         | 0.40 s (0.25–1.9)     | `vp lint` with JS plugin and type-aware rules: 2.74 s (1.9–4.9). An earlier quieter run took 0.7–1.4 s. |
| Format check | 0.31 s (0.25–1.0)     | `vp fmt --check`: 1.14 s (0.5–2.4)                                                                      |
| Combined     | `biome check`: 0.35 s | `vp check` (fmt + lint): 3.3 s (2.2–4.3)                                                                |

Biome is already sub-second here. oxlint's speed edge shows on much larger trees; at 440 files the JS plugin host and the tsrs startup cost more than they save.

### Reformat size (oxfmt replacing the Biome formatter)

- **Default oxfmt options:** 269 files, +474/−134 lines. Nearly all of it is blank lines between import groups, plus `package.json` key sorting.
- **Biome-parity options** (`sortImports: { newlinesBetween: false }`, `sortPackageJson: false`, ignore `**/*.md` and `tokens.css`): **8 source files, about 50 lines.** The only real style difference is that oxfmt hugs a typed arrow passed as the last argument, as in `.map((t): T => ({ … }))` and `.catch(…)`. A test with an options-object argument was split differently.

## Lint port: rule-by-rule result

A script read Biome 2.6.9's rule metadata from its source (`declare_lint_rule!` names, `sources`, `recommended`, severity) and matched it against `vp lint --rules --format=json` (886 oxlint rules). The output is `lint/biome-port.ts`: 199 oxlint rules, each commented with the Biome rule it replaces.

| Biome rules we enable                                                                                                          | Count | oxlint result                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ----- | -------------------------------------------------------------------------------------- |
| JS/TS/JSX recommended (non-nursery) and the explicit ones (`noExplicitAny`, `noNonNullAssertion`, `useImportType`, `useConst`) | 229   | **193 mapped** (14 only "inspired by" their ESLint source). 36 unmapped, listed below. |
| CSS                                                                                                                            | 27    | **Lost.** oxlint does not lint CSS (3 files, including Tailwind `styles.css`).         |
| JSON                                                                                                                           | 4     | **Lost**, including `noDuplicateObjectKeys` (43 JSON files).                           |
| HTML                                                                                                                           | 57    | **Lost** (1 file, `index.html`).                                                       |
| GraphQL                                                                                                                        | 9     | Not used.                                                                              |

The 36 unmapped JS/TS rules:

- **Real losses (13):**
  - `noFlatMapIdentity`
  - `noThisInStatic`
  - `noUselessContinue`
  - `noUselessStringRaw`
  - `useSimpleNumberKeys`
  - `noStringCaseMismatch`
  - `noApproximativeNumericConstant`
  - `noDynamicNamespaceImportAccess`
  - `noPrivateImports`
  - `noSvgWithoutTitle`
  - `noComponentHookFactories`
  - `noSuspiciousSemicolonInJsx`
  - `noRedundantUseStrict`
- **Covered by `tsc`, the parser or strict mode (5):** `noDuplicateParameters`, `noOctalEscape`, `noEmptyTypeParameters`, `noVoidTypeReturn`, and in part `noImplicitAnyLet`.
- **Not applicable (18):** framework rules for Vue, Qwik, Playwright, Drizzle, React Native, Solid, Turbo and RSC.

The repo's own guards:

| Guard                                                         | Port                                                                                            | Verified                                                                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Test sleep ban (`noRestrictedGlobals`, override on test dirs) | `eslint/no-restricted-globals` in an `overrides` entry (`files: ["**/test/**"]`), same messages | Fires in all 13 `test/` folders (`scripts/check-lint-guards.mjs`, ported). Breaking the glob makes the script fail. |
| drei `<Html>` ban (`noRestrictedImports`)                     | `eslint/no-restricted-imports` with `paths[].importNames`, same message                         | Probe fires                                                                                                         |
| GritQL `Promise<Promise<…>>` ban                              | `lint/oxlint-plugin-torvel.ts`, a 30-line oxlint JS plugin visiting `TSTypeReference`           | Probe fires. The plugin API is alpha.                                                                               |
| `packages/ui` a11y and `noArrayIndexKey` overrides            | Root `overrides` entry. No nested configs are needed, so the nested-glob bug class goes away.   | —                                                                                                                   |

### Semantic mismatches

Same name, different behaviour. Each was tuned in `vite.config.ts` and commented there:

| Rule                            | Mismatch                                                                                             | Fix in the trial                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `no-redeclare`                  | 128 false positives on the `const X = z…; type X = z.infer<…>` pattern                               | Turned off; `tsc` catches real redeclarations    |
| `no-use-before-define`          | 247 hits; Biome flags only TDZ reads                                                                 | Option set to match Biome                        |
| `eqeqeq`                        | Flags `== null`                                                                                      | `{ null: "ignore" }`                             |
| `prefer-const`                  | Flags a `let` that a closure reads before its single assignment                                      | `ignoreReadBeforeAssign`                         |
| `unicorn/no-useless-undefined`  | Also flags `return undefined`                                                                        | Turned off                                       |
| `jsx-a11y/prefer-tag-over-role` | Rejects `role="img"`, `"status"` and `"meter"` on styled spans                                       | Turned off: a loss against `useSemanticElements` |
| `jsx-a11y/no-autofocus`         | Strictness differs from Biome                                                                        | `ignoreNonDOM`                                   |
| `react/exhaustive-deps`         | Reports on the deps array line, not the hook line, so multi-line `biome-ignore` placements must move | Moved the suppressions                           |

- **Suppressions:** `biome-ignore lint/x/y: reason` must become `oxlint-disable-next-line <rule> -- reason`. A script converts them: 22 in the trial tree, 30 in the live tree. CSS `biome-ignore-start` blocks have no counterpart, since CSS is not linted.
- **What oxlint found that Biome missed:**
  - A real `useCallback`/`useEffect` dependency bug in `LayoutView.tsx` at this commit: `v` was a new object every render. Fixed in the trial; the live tree has since refactored it.
  - The `collab.test.ts` `setTimeout` poll, which Biome's nested-config glob bug hid. Fixed on main already.
  - 3 `prefer-optional-chain` cases that need type information.

## Bun and Effect compatibility

- **Bun:**
  - `bun --bun vp lint`, `vp fmt`, `vp test run` and `bunx --bun vp run all` all work, JS plugin and type-aware rules included.
  - In a Bun workspace (`workspaces` plus `bun.lock`, `packageManager: bun@1.4.2`), `vp run -r` resolves packages and runs them in dependency order.
  - `vp` is a Node-shebang JS launcher over a Rust core. Under Bun, child `vp` commands still start through `node` unless the task says `bun`.
  - Switching runtimes busted the cache (1/8 hits on the first Bun run). Pick one runtime for `vp`.
  - Vite+ can manage Bun itself (`vp env on bun`, `VP_PACKAGE_MANAGER=bun@…`). That overlaps with the Bun plan's own pinning; choose one owner.
- **Effect:**
  - `effect@4.1.7` and `@effect/vitest@4.1.7`, with `it.effect` and `Effect.gen`, pass under `vp test run` beside `vite-plus/test` imports. t3code runs the same stack (`effect` 4.2.0, `@effect/vitest`, `vite-plus`).
  - pnpm ended up with three `vitest@5.1.2` peer variants in the store. That is harmless here, but it is the usual source of "two Vitest instances" bugs.
  - The Effect plan's "ban the `effect` barrel" guard ports one-to-one to `eslint/no-restricted-imports`.
  - Effect-specific lint rules (t3code's `prefer-effect-fn` and others) would be oxlint JS plugins, which are alpha.
  - Effect's TS language service is separate from tsrs, and neither tool affects the other.

## Editor and CI

- **Editor:** Replace the Biome extension with `oxc.oxc-vscode`. Format on save must use `formatOnSaveMode: "file"`, because oxfmt has no range formatting.
  - Biome's editor experience is better here: one extension covers format, lint and import sorting for TS, CSS and JSON.
  - `vite.config.ts` and `lint/*.ts` are in no tsconfig, so `tsc -b` never checks them. The trial found a typing error in the generated rule map only through `vp lint --type-check`.
- **CI:** No workflow exists yet.
  - `voidzero-dev/setup-vp` plus an `actions/cache` step on `node_modules/.vite/task-cache` would carry the cache across runs.
  - The cache is keyed by OS and arch. `VP_REMOTE_CACHE` needs a self-hosted server.
  - Without CI, the cache only helps local reruns, and pre-commit `vp staged` duplicates what `pnpm check` already does.

## What we'd keep from the trial anyway (no Vite+ needed)

1. **Fix the `LayoutView` dependency bug** if it still exists in some other form. Check the live tree after the Graphite restyle.
2. **Add a probe that every guard fires.** Extend `check-lint-guards.mjs` to cover `noRestrictedImports` too; the trial's version probes 3 guards against the live tree's 2.
3. **Put `vite.config.ts` and the scripts under a tsconfig** so `tsc -b` checks tool config.

## Migration steps, if we adopt later

These steps compose with the Bun plan (PR 1–4) and the Effect plan (steps 0–7). Each is one PR with `pnpm check` green.

0. **Prerequisites:**
   - Land Bun PR 3 first, if Bun is adopted. Vite+ then runs on Bun's workspace, and every `pnpm` below becomes `bun`.
   - Land Effect step 1 (guards) before step 3 below, so the barrel ban is ported together with the other bans.
1. **Install, task runner only.** `pnpm add -Dw vite-plus@<x.y.z> --save-exact`. Keep `vite` itself: do not run `vp migrate` yet. Add a root `vite.config.ts` with only `run`:
   - tasks `check:lint-guards`, `check:fmt`, `check:lint`, `check:guards`, `check:types` and `check:tests`, with `all` depending on them;
   - every tree-reading task `dependsOn: ["check:lint-guards"]`;
   - `check:types` with **explicit** `cache.input` globs (`{apps,packages}/*/{src,test,scripts}/**/*.{ts,tsx,json}`, package and tsconfig JSONs, the lockfile) and `output: []`;
   - fmt and lint inputs `[{ auto: true }, "!**/dist-types/**", "!**/*.tsbuildinfo", "!**/dist/**"]`;
   - `check:tests` `dependsOn: ["check:types"]`, so it stays sequential and timeout-safe;
   - root task names must not collide with `package.json` scripts, so `pnpm check` becomes `vp run all`.

   Add a test that edits a file to a type error and asserts that `vp run check:types` fails.
2. **Per-package tests (optional).** Give each package `"test": "vp test run"`, set the root `"test": "vp run -r test"` and `run.cache.scripts: true`. The heavy project in the live tree's `vitest.config.ts` needs its own package-level config.
3. **Lint:**
   - Generate `lint/biome-port.ts` with `map_rules.py` and `gen_rules.py` (scratchpad, `vp/`), rerunning them against the then-current Biome and oxlint.
   - Copy the `lint` block from the trial's `vite.config.ts`, with the bans, the `**/test/**` override, the tuned options, `jsPlugins: ["./lint/oxlint-plugin-torvel.ts"]` and `options.typeAware: true`. Add the Effect barrel ban to `no-restricted-imports.paths`.
   - Convert `biome-ignore` comments with `convert_ignores.py` and move `exhaustive-deps` suppressions onto the deps line.
   - Port `scripts/check-lint-guards.mjs` (trial version).
   - Delete `lint/no-nested-async-promise.grit`.
   - Decide on CSS and JSON lint: keep `biome lint --only=css,json`, or accept the loss.
4. **Format:**
   - `fmt: { printWidth: 100, sortImports: { newlinesBetween: false }, sortPackageJson: false, ignorePatterns: [samples, generated files, "**/*.md", "packages/ui/src/tokens.css"] }`.
   - Run `vp fmt` once in its own commit (about 8 files) and add that commit to `.git-blame-ignore-revs`.
   - Delete the three `biome.json` files and `@biomejs/biome`.
   - Update `AGENTS.md` hard rule 9 ("Biome formats and lints everything") and every skill that names `biome`, so `pnpm check:agents` stays green.
5. **Vitest via Vite+ (optional, last).** `vp migrate --no-interactive --no-agent --no-editor --no-hooks` rewrites `vitest` imports to `vite-plus/test` (66 files), swaps `vite` for `vite-plus-core` through an override, and oxfmt-formats what it touched. Only do this if `vite-plus-core` tracks upstream Vite releases within days.
6. **Editor and CI.** Add `.vscode/settings.json` for `oxc.oxc-vscode`. In CI, add `setup-vp` and the task-cache `actions/cache` step. Pin `vite-plus` exactly and bump it deliberately, as with Bun and Effect.

**Rollback:** each step reverts on its own. Step 4 needs one reformat back with `biome format --write`.

## Revisit when

- `vite-plus-core` ships the same Vite version as upstream, or `vp` works without the override.
- Vite Task tracks Go binaries (TS 7 `tsc`) or documents the limit, so caching `tsc` needs no hand-kept inputs.
- oxlint JS plugins leave alpha, and tsrs agrees with the `tsc` we ship.
- oxlint or oxfmt lints CSS and JSON, or we stop caring about those rules.
- `pnpm check` takes more than about 60 s, or CI exists and would benefit from a shared cache.

## Reproducing

The scratchpad folder `vp/` holds:

- `map_rules.py` (Biome → oxlint mapping; reads a sparse clone of `biomejs/biome@2.6.9` and `vp lint --rules --format=json`), plus `mapping.json` and `oxlint-rules.json`;
- `gen_rules.py` and `convert_ignores.py`;
- `ab.sh` (full check A/B), `single.sh` (one-package change), `lintfmt.sh` (lint and format), and their results in `ab.tsv`, `single.tsv` and `lintfmt.tsv`;
- logs in `logs/`.

The baseline was a detached worktree at `c33b970` (`git worktree add --detach <dir> c33b970`).
