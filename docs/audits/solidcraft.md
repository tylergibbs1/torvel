# SolidCraft: what Torvel should adopt

SolidCraft (github.com/tangency-labs/solidcraft, MIT OR Apache-2.0 code, separate brand licence) is a Rust parametric CAD app. It is clean-room, aimed at people who know Fusion, and built for agents first: everything is a command, and agents drive it over MCP and a CLI. It is the closest exemplar to Torvel's position. This audit reads its agent surface, legal structure, repository hygiene and UX conventions, and compares each with Torvel as of 2026-12-03.

Studied at commit `63cb5ee5c2b767b3231ecc96c9984316e891821c` (sparse, blobless clone). Permalinks below use `SC/` for `https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/`. Clean-room note: SolidCraft is permissively licensed, but this audit takes only structure and policy. No code or text is copied into Torvel. If a check script is ported, write it fresh.

Status: **ADOPT** (Torvel lacks it), **PARTIAL** (Torvel has part of it), **DONE** (Torvel already does it, sometimes better), **SKIP** (does not fit Torvel).

## Ranked adoptions

### 1. Checks built into write and run calls: `expect` and newly failing items (ADOPT)

**SolidCraft.** `batch` and `execute` take `expect: {volume_mm3, tol, bodies, bbox}`. After the call, the server measures. A mismatch sets `isError: true`, puts the mismatch text first and keeps the design as built. A batch whose steps all succeed but leave a feature failing that did not fail before adds `failing: [{id, name, error, new_feature}]` and is also flagged `isError`. `dry_run: true` runs every step, evaluates `expect`, then restores the checkpoint. `report: true` lists what changed. The skills repeat the reason: "`ok: true` alone proves nothing: a cut that leaves the volume unchanged has missed." Sources: [SC/docs/mcp.md#L652](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L652) (batch row), [#L672](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L672) (`expect`), [#L944](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L944) (dry run pattern), tests `a_batch_with_a_wrong_expected_volume_is_flagged_and_the_design_kept` and `a_batch_that_leaves_a_feature_failing_is_an_error_that_names_it` in [SC/crates/mcp/src/tests.rs#L1668](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tests.rs#L1668).

**Why it matters for Torvel.** The DES version of "a cut that missed" is an edit that runs fine but does not move the KPI. Examples: raising capacity on a station that is not the bottleneck, or a router edit that sends nothing down the new branch. Today `model_apply` returns `ok` and the agent has to run, read results and compare on its own. `model_validate` exists, but `model_apply` does not report issues that the edit created.

**Change.**

- `packages/commands/src/commands/model.ts`: after `model.apply` commits, run validation on the new document and compare it with the issues before the edit. Return `newIssues: [{objectId, field, message}]`. When any exist, the MCP layer sets `isError: true` and leads with "applied, but N new validation issues: …", with `applied: true` in the error so the agent does not retry.
- `simulation.start` and `experiment.run` input: optional `expect: {metric: {objectId, name}, min?, max?, ciExcludes?}[]` (zod-typed in `packages/contracts`). Evaluate it against the finished run. On a mismatch, return `expectation: {ok: false, measured, expected, mismatch: [...]}` and `isError: true`. The run is kept.
- `model.diff` already previews edits. Document it as the `dry_run` equivalent in the MCP instructions so agents don't look for one.

**Guard.** `apps/mcp/test/agent-ux.test.ts`: (a) an apply that disconnects a Sink's input comes back `isError` with `applied: true` and names the object; (b) `simulation_start {wait: true, expect: [{metric: throughput, min: 1e9}]}` is `isError`, and `results_list` still shows the run; (c) a matching `expect` passes without `isError`. Add one eval task to `tools/agent-evals` where the obvious edit does not move the KPI. It passes only if the agent notices.

### 2. Bundled agent skills, served by `skill_reference`, with worked examples run in CI (ADOPT)

**SolidCraft.** It has two skill sets. The first is `.agents/skills/`, for contributors, with `.claude/skills` as a symlink to it. The second is `skills/`, for agents that use the product: modelling, editing, checking, mechanisms, sheet metal and reporting. The product skills are compiled into the MCP server, and the `skill_reference {skill, file?}` tool returns them, so an agent without file access can still read them. The server instructions say to call it first. CI builds each worked example and checks the documented volume. `skills_name_only_real_tools_and_commands` fails when a skill names a tool or command that no longer exists. Sources: [SC/skills/README.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/skills/README.md), [SC/skills/solidcraft-modeling/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/skills/solidcraft-modeling/SKILL.md), [SC/crates/mcp/src/skill_reference.rs](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/skill_reference.rs), [SC/crates/mcp/src/tests.rs#L3588](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tests.rs#L3588) (example builds as documented), [#L3949](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tests.rs#L3949) (skills name only real tools).

**Why it matters for Torvel.** Torvel's users bring their own agent, so the agent knows nothing about Torvel beyond the 5-line `INSTRUCTIONS` and four prompts. Each modelling skill pairs a workflow (plan the numbers, build in a few calls, verify each stage) with a list of known traps. That list is where most of the token savings come from, and Torvel has no equivalent. Examples of Torvel traps: durations are `{value, unit}`, `lognormal` takes mean and sd, warm-up is excluded from run length, and capacity on a station that is not the bottleneck does nothing.

**Change.**

- New `skills/torvel-modeling/` (build a line from a description: objects, connections, distributions, validate), `skills/torvel-experiments/` (scenarios, paired comparisons, Holm verdicts, how to read `vsBaseline.judged`) and `skills/torvel-reporting/` (see item 15). Each one is a `SKILL.md` with `name` and `description` front matter plus a `reference.md`.
- `apps/mcp/src/skills.ts`: import the files at build time, with a closed list of names. Add a read-only `skill_reference {skill, file?}` tool. Refuse unknown names and list the valid ones. Paths are never read from the filesystem.
- `apps/mcp/src/server.ts` `INSTRUCTIONS`: "For anything beyond one edit, call `skill_reference {"skill":"torvel-modeling"}` first."
- `apps/cli`: `torvel skill <name> [file]` prints the same text for shell-only agents.

**Guard.** `apps/mcp/test/skills.test.ts`: (a) each worked example in `reference.md`, extracted from a fenced `json` block of tool calls, runs against a local session and reaches the documented throughput within its CI; (b) every backticked `snake_case {…}` call and every `"command":"x.y"` in every skill is a listed tool or registry command; (c) `skill_reference` is annotated read-only and makes no backend call.

### 3. A licence gate on dependencies (ADOPT)

**SolidCraft.** AGENTS.md hard rule: "No GPL/LGPL/AGPL code, not even reading it", enforced by `cargo xtask licences --check`. `deny.toml` denies unknown registries and git sources, and every ignored advisory carries a written reason. `THIRD-PARTY-LICENSES.txt` is generated on `main` and never edited in a PR. Sources: [SC/AGENTS.md#L11](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/AGENTS.md#L11), [SC/deny.toml](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/deny.toml), [SC/CONTRIBUTING.md#L185](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/CONTRIBUTING.md#L185).

**Why it matters for Torvel.** `check-clean-room.mjs` covers assets, trademarks and formats, and `provenance.json` `bundled` lists the font and icon packages. But nothing checks the licences of the npm dependency tree that ships in the Electron app. One transitive GPL or AGPL package undermines Apache-2.0 distribution, and nothing would flag it today.

**Change.**

- `scripts/check-licences.mjs`: read `pnpm licenses list --json --prod` and allow MIT, ISC, BSD-2/3, Apache-2.0, 0BSD, OFL-1.1, CC0, BlueOak and Unlicense. Fail on anything else unless the package is in an `allow` list in the script, with a reason line. Like the clean-room allowlist, an entry that matches nothing fails.
- Add it to `pnpm check`.
- Generate `THIRD-PARTY-NOTICES` for shipped dependencies from the same data (`pnpm gen:notices`), with a `--check` mode, the same way `gen:design-md` works.

**Guard.** A self-test probe like the clean-room one: plant a fake `node_modules/.probe-gpl/package.json` with `"license": "GPL-3.0"` in a temp fixture and assert that the script reports it. Run it in `pnpm check`.

### 4. The user's selection in every reply, plus the backend line (PARTIAL)

**SolidCraft.** Every tool reply except `pending` and `running` ends with one more text block, `[Selected in SolidCraft right now: N item(s). …]`, using the names and indices the tools take. Nothing is added when nothing is selected. The instructions say: "when they say 'this', 'these' or 'the selected', use it." The instructions end with `Backend: headless …` or `Backend: connected to the SolidCraft app …`, so the agent knows whether a person is watching. Sources: [SC/docs/mcp.md#L670](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L670), [SC/crates/mcp/src/server.rs#L396](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/server.rs#L396), [#L443](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/server.rs#L443).

**Torvel today.** The GUI publishes its selection (`packages/commands/src/workspace.ts`, `selection: string[]`), and agents can call `workspace_get`. But the agent has to know to ask, and it can't tell "these two stations" from nothing. `INSTRUCTIONS` is static and doesn't say whether the agent is on a local session or connected to the open GUI.

**Change.** In `apps/mcp/src/server.ts`, after each `tools/call` except job-status polls and errors with `retry_later`, read `workspace.get` from the same caller. When `selection` is non-empty, append a text block: `[Selected in Torvel right now: Cutting (proc_cutting), Buffer 2 (q_buf2)]`. Names go next to ids, with a cap of 32 and the rest counted. Append `Backend: local session (nobody is watching)` or `Backend: connected to <url> (the user sees your edits live)` to `INSTRUCTIONS`, taken from `CommandBackend`. Add `describe(): string` to the interface in `apps/mcp/src/backend.ts`.

**Guard.** `agent-ux.test.ts`: publish a selection through `workspace.publish`, call `model_inspect` and assert that the last content block names both objects. With an empty selection, assert there is no extra block. `initialize` instructions contain `Backend: local session` for `localBackend`.

### 5. A small core tool list: `find_commands` plus `call_command` (ADOPT; already on Torvel's remaining-work list)

**SolidCraft.** By default the server lists eight tools: `find_commands`, `call_command`, `batch`, `measure`, `inspect_design`, `body_topology`, `skill_reference` and `pending`. Every other tool still answers when called by name. `--all-tools` lists everything. Measured in Claude Code, the listing and its instructions cost about 6.8k tokens, against 18.9k for the full list. `find_commands {query}` ranks commands and gives each one's parameters as a short signature (`{height: LengthExpr, corner?: PointExpr3}`) plus a `types` legend. `call_command` checks the parameters against the schema before anything runs. Source: [SC/docs/mcp.md#L381](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L381).

**Torvel today.** 42 tools and about 25.9k definition tokens per request (`docs/audits/tool-design.md`, remaining work 1).

**Change.**

- `apps/mcp/src/tools.ts`: a `core` list of `find_commands`, `call_command`, `model_inspect`, `model_apply`, `simulation_start`, `results_get`, `skill_reference` and `job_status`, the merged status tool that remaining work 1 already proposes.
- `find_commands` builds its signature from the registry's zod schemas through the existing schema summariser.
- `--all-tools` (and `TORVEL_MCP_ALL_TOOLS=1`) keeps today's listing.
- `INSTRUCTIONS` gets a core variant that names only core tools.

**Guard.** `agent-ux.test.ts`: the core listing has at most 10 tools and stays under a token budget (count characters as a proxy and pin the ceiling). An unlisted tool called by name still works. Rerun `tools/agent-evals` live and record before and after in `tool-design.md`. Accept the change only if 12/12 still pass.

### 6. AGENTS.md as an enforced router, with CLAUDE.md importing it (ADOPT)

**SolidCraft.** `AGENTS.md` is 62 lines. It has a "Hard rules (what enforces each)" list, where every rule names the check that enforces it, and a skill router table (skill path to "when"). `CLAUDE.md` is two lines: `@AGENTS.md` and "edit that file only". `cargo xtask skills` fails when AGENTS.md or a SKILL.md names a path, xtask command or skill that doesn't exist, when the router table and the skill folders disagree, or when AGENTS.md grows past 5,600 characters or a new skill past 3,600. Sources: [SC/AGENTS.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/AGENTS.md), [SC/CLAUDE.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/CLAUDE.md), [SC/xtask/src/skills.rs](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/xtask/src/skills.rs), [SC/.agents/skills/README.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/README.md).

**Torvel today.** `CLAUDE.md` and `AGENTS.md` are byte-identical copies, so they will drift. They hold only the clean-room rules. Binding rules elsewhere don't appear in them: UI-ARCHITECTURE "everything is a command", layers, shadcn-first, no raw `<button>`, and units and expressions. There is no contributor skill set and no check that the paths agents are sent to still exist. Several agents edit this repo at once, and this file is the shared contract they all read.

**Change.**

- Replace `CLAUDE.md` with `@AGENTS.md` and one line.
- Rewrite `AGENTS.md` as: start here; hard rules, each followed by its enforcer (`pnpm check:clean-room`, `check:layers`, `check:ui-discipline`, `check:components`, `check:lint-guards`, `tsc -b`); then a router table.
- Move the long forms into `.agents/skills/torvel-{clean-room,commands,ui,tests,ui-text}/SKILL.md`, with `.claude/skills` as a relative symlink to `../.agents/skills`.
- Add `scripts/check-agents.mjs` to `pnpm check`. It checks that every backticked path and every `pnpm <script>` in AGENTS.md and SKILL.md files exists, that the table equals the folders, and that each file stays under its size cap.

**Guard.** The script plants its own probes (a SKILL.md naming a missing path, and a table row with no folder) and fails unless both are reported, the same self-test pattern as `check-clean-room.mjs`.

### 7. Harden the agent's file scope (PARTIAL)

**SolidCraft.** The folder the server starts in doesn't count by itself. The project's folder counts only when it is strictly inside home or tmp and not hidden. Hidden files inside an allowed folder (`.env`, `.git`) are out of reach unless the folder was named with `--allow-path`. Home, `/` and drive roots are never roots. A folder named with `--allow-path` that doesn't exist is dropped with a stderr note, and `--require-allow-path` makes that fatal. The refusal tells the user which client config line to add. SECURITY.md says plainly that the allowed folders guard against accidents and are not a security boundary. Sources: [SC/docs/mcp.md#L267](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L267), [SC/SECURITY.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/SECURITY.md).

**Torvel today.** `packages/commands/src/paths.ts` `resolveUserPath` resolves real paths and refuses paths outside the roots, which is good. But `apps/mcp/src/main.ts` defaults `--root` to `process.cwd()`. An agent started in a repo or in `~` can then read and write `.env`, `.git/` and dotfiles.

**Change.**

- `apps/mcp/src/main.ts`: default roots become the open project's folder plus a private scratch folder (`mkdtemp`), not cwd. Refuse `/`, home and drive roots as roots. Drop missing `--root`s with a stderr line, and add `--require-root`.
- `paths.ts`: refuse any path with a dot-segment below a root that was not given explicitly.
- Error `next` text: "add `--root <dir>` to the server args in your MCP client config and restart".

**Guard.** Extend the `paths.ts` tests:

- `<root>/.env` and `<root>/.git/config` are refused for MCP actors under a project root but allowed under an explicit `--root`;
- `--root /` and `--root ~` fail at startup;
- a symlink from the root to `~/.ssh` is refused.

### 8. SECURITY.md and DISCLAIMER.md (ADOPT)

**SolidCraft.** SECURITY.md has supported versions and private reporting through GitHub advisories. It also says what counts as a vulnerability: a file that runs code, a website reaching the app, "an agent gets past a prompt that promised to ask you first", and tokens leaking. It says what doesn't: needing the control token already, or getting around MCP allowed folders. It asks reporters to run the problem and to confirm scanner or AI findings first. DISCLAIMER.md covers no warranty, results that "can be wrong" and must be checked by a qualified person, no liability, no indemnity, harmful use, no endorsement, and that the licence governs. Sources: [SC/SECURITY.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/SECURITY.md), [SC/DISCLAIMER.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/DISCLAIMER.md).

**Why it matters for Torvel.** Torvel has an approval queue, human-presence proofs (`presence.ts`) so that an agent cannot approve itself, agent tokens and a server mode. A bypass of any of these is exactly the class SolidCraft lists, and there is nowhere to report one. DES results feed capacity and staffing decisions, so "results can be wrong; check them" belongs in a top-level file, not only in Apache §7.

**Change.** Write both files in our own words (do not copy SolidCraft's text):

- `SECURITY.md` scope: an agent bypassing approvals or presence, a project file that runs code or escapes its folder, a website reaching the local server, agent-token leaks, and update tampering. Not in scope: MCP roots (accident guard only) and anything that needs a local process already running as the user.
- `DISCLAIMER.md`: simulation results are model outputs, not guarantees; validate the model before acting on them.
- Link both from `README.md` and from the desktop About pane.

**Guard.** Add both files to the `check-agents.mjs` "must exist and be linked from README" list.

### 9. "Changes a default" is declared, and old projects keep their results (ADOPT)

**SolidCraft.** The PR template has a required line, `Changes a default: no|yes — <what>, old behaviour kept behind <name>`. A changed default keeps old designs on the old behaviour through a legacy value in the file format. Runtime choices go in the tool's options, not in Preferences, and "don't add a preference to paper over a problem." Sources: [SC/.github/pull_request_template.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.github/pull_request_template.md), [SC/.agents/skills/solidcraft-shared-controls/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-shared-controls/SKILL.md), [SC/AGENTS.md#L25](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/AGENTS.md#L25).

**Why it matters for Torvel.** In DES, a changed engine default silently changes the numbers of every saved project. Examples are a queue discipline, a tie-break, a warm-up convention or a seed derivation. Reproducible results are a PRD goal ("Trust the simulation").

**Change.**

- `CONTRIBUTING.md` checklist: add `Changes a default: no` as a required line.
- `packages/persistence/src/migrations.ts`: when a default that affects results changes, the migration writes the old value explicitly into older projects, so they keep it.
- Add a `packages/engine/test/golden-runs.test.ts` snapshot of the two samples' headline KPIs at fixed seeds. A change to the snapshot needs a `Test change:` reason line in the PR, the same way SolidCraft handles kernel expectations.

**Guard.** The golden-runs test. A migration test that opens a fixture saved before the default changed and gets the old KPI.

### 10. Errors suggest the closest name (ADOPT)

**SolidCraft.** An unknown command id in `execute`, `batch` or `describe_command` gets `closest: \`solid.box\``. It also maps verbs (`note.create`suggests`note.add`) and explains packed params (`"solid.box(20)"`gets "command ids have no parameters; pass them in`params`"). Sources: [SC/crates/mcp/src/tools.rs#L1198](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tools.rs#L1198), tests at [SC/crates/mcp/src/tests.rs#L2286](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tests.rs#L2286).

**Torvel today.** `RECOVERY.unknown_command.next` says "catalog.list lists every command", which costs a 15k-character call to recover from a typo. Unknown object kinds and unknown fields have no suggestion either.

**Change.** In `packages/commands/src/registry.ts` (dispatch): on `unknown_command`, add `closest` (edit distance over names and tool names, ignoring case and `_` versus `.`) to the message. In `ops.ts` and the zod error formatting: for an unknown key in `model.apply` ops or an unknown object kind, name the closest field or kind, including labels and aliases from `object-labels.ts`.

**Guard.** A table test over `model.inspct`, `MODEL_INSPECT`, `model-inspect`, `model.inspect {}` and `kind: "Servce"`. Each error contains the right `closest`, both in MCP and in CLI JSON.

### 11. A hostile-argument sweep over every tool (ADOPT)

**SolidCraft.** `hostile_arguments_never_panic` puts every hostile value (null, ±1e308, `"../../../x"`, `"1/0"`, nested junk) into every property of every tool's input schema and asserts a well-formed JSON-RPC reply each time. Source: [SC/crates/mcp/src/tests.rs#L2444](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/crates/mcp/src/tests.rs#L2444).

**Change.** `apps/mcp/test/hostile.test.ts`: enumerate `listTools()`. For each property and each hostile value, call the tool and assert one of two outcomes: a result with `isError` and a `code` from `ErrorCode`, or a protocol error `-32602`. A thrown exception or an `internal` code fails the test. Skip `path` on writing tools, or point roots at a tmp dir.

**Guard.** The test itself. Its count must stay above (number of tools × 5) so it can't pass by enumerating nothing.

### 12. Pending files for lists that many changes add to (ADOPT)

**SolidCraft.** New UI strings go in `assets/locales/pending/<slug>.json` and new attribution rows in `attribution/pending/<slug>.md`, never into the sorted catalogs directly. A job on `main` folds them in, and a check refuses duplicate ids. Two PRs therefore never conflict on one sorted file. Sources: [SC/xtask/src/pending.rs](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/xtask/src/pending.rs), [SC/.agents/skills/solidcraft-ui-text/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-ui-text/SKILL.md).

**Why it matters for Torvel.** Several agents edit Torvel at once. `apps/web/src/locales/en.json` (sorted), `provenance.json` and `THIRD-PARTY-NOTICES.md` are the merge hot spots.

**Change.**

- Add `apps/web/src/locales/pending/*.json`. `gen:messages` merges them into the typed catalog, so `t()` sees them at once. `pnpm fold:pending` folds them on main.
- Do the same for `provenance.pending/*.json`, which `check-clean-room.mjs` reads together with `provenance.json`.

**Guard.** `check-clean-room` and the messages generator fail on an id that is in both a pending file and the catalog, or in two pending files.

### 13. A plain "still running" contract (PARTIAL)

**SolidCraft.** A call that outlives the wait returns an error starting with `still running:`. It says what will still happen (the change will apply, the file will be written, or nothing changes) and tells the agent not to send it again but to call `pending`. Any other call first waits up to 60 s for the earlier one, so nothing queues up to apply where the agent can't see it. MCP `notifications/cancelled` is honoured out of band. The docs give the client timeout needed (330 s). Source: [SC/docs/mcp.md#L865](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L865), [#L917](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L917).

**Torvel today.** Progress, cancel-on-abort and an approval heartbeat exist (`apps/mcp/src/calls.ts`), which is better than most servers. But a client that times out on `wait: true` sees only its own timeout, while the job keeps running.

**Change.** In `calls.ts`, cap `wait: true` at a stated limit (for example 240 s). Past it, return `isError` with code `still_running`, `retry: "retry_later"`, `applied: "will apply on completion"`, `jobId`, and `next: "Don't start it again; call job_status {jobId}"`. Add `still_running` to `RECOVERY`, where the type forces the entry. State the limit in `INSTRUCTIONS`.

**Guard.** `agent-ux.test.ts` with a fake slow job and a 50 ms cap: the call returns `still_running` with `jobId`, a second `simulation_start` is not queued twice, and `job_status` later returns the result.

### 14. A `version` tool with commit and mode (ADOPT)

**SolidCraft.** `version {}` returns `{version, commit, mode: app|headless}`, read-only and refused inside batches. Bug reports start from it. Source: [SC/docs/mcp.md#L646](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L646).

**Change.**

- Inject the git commit at build time into `apps/mcp` and `apps/server`.
- Add a `system.version` command whose `mode` is `local` or `connected`.
- In a connected session, report the server's version as well as the MCP version.
- Replace the hard-coded `"0.1.0"` in `server.ts`.

**Guard.** A test that `version` is read-only, has a non-empty `commit` in CI, and has `mode: "local"` for `localBackend`.

### 15. A bug-reporting skill for the user's agent (ADOPT)

**SolidCraft.** `skills/solidcraft-reporting`:

- gather the version and the exact error text;
- reproduce the problem in a fresh design;
- minimise it to a script by dropping steps until it passes;
- check the numbers against hand values;
- strip private paths and names, and never attach the user's design without asking;
- search existing issues, then file only after the user approves.

Source: [SC/skills/solidcraft-reporting/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/skills/solidcraft-reporting/SKILL.md).

**Change.** `skills/torvel-reporting/SKILL.md` and `reference/report-template.md`, in our words. Reproduce with `project_new` plus one `model_apply`, at a fixed seed and the minimum replications that still show the problem. Include the `audit_list` excerpt. Never attach the user's project or data CSVs.

**Guard.** It is covered by item 2's "skills name only real tools" test.

### 16. One-command client setup (ADOPT)

**SolidCraft.** `solidcraft-cli mcp setup` writes the client config, and the app has Help › Connect AI assistants…. The docs show the exact `mcpServers` block, including how to add `--allow-path`. Source: [SC/docs/mcp.md#L515](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L515). The Pascal editor exemplar has the same pattern.

**Change.**

- `apps/cli`: `torvel mcp setup <claude-code|claude-desktop|cursor|codex> [--root DIR] [--connect]` writes or merges the client's config.
- Desktop: Help › Connect an AI agent…, which shows the command and copies it. This is the BYO-agent onboarding path.

**Guard.** A CLI test writes into a temp HOME, then reads the config back. Running it twice is idempotent and leaves other servers alone.

### 17. Every toolbar command ships with help text, enforced by a test (ADOPT)

**SolidCraft.** A command on the ribbon needs `help.<command id>` ("what it does, then when to use it") and an entry in `DOCUMENTED`. A test fails without them. Source: [SC/.agents/skills/solidcraft-commands/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-commands/SKILL.md) (step 7).

**Torvel today.** `CommandSpec` has `use` text for agents, but toolbar tooltips show only the label and key. Nothing requires help text for the GUI.

**Change.** Add `help.<id>` keys to `en.json` for every spec with `ui.toolbar`. `CommandButton.tsx` shows them as the tooltip body. A test in `apps/web/test/vocabulary.test.ts` asserts that every toolbar command has one and that no unused `help.*` keys remain.

**Guard.** That test.

### 18. One shared set of controls, and options live in the tool (ADOPT as written policy)

**SolidCraft.** It uses one selection model, one keymap and one tool lifecycle (start, options, picks, apply or cancel, Esc leaves). Every page with a camera calls `navigation::handle`, and `hand_rolled_camera_input_is_rejected` enforces it. "A control that works differently in one place is a bug, however good the idea." A choice people switch while they work goes in the tool's options panel. Preferences hold settings people set once. Sources: [SC/.agents/skills/solidcraft-shared-controls/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-shared-controls/SKILL.md), [SC/.agents/skills/solidcraft-ui/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-ui/SKILL.md).

**Torvel today.** There are three canvases: Process (React Flow), Layout and 3D (`CameraRig.tsx`, `camera-bus.ts`). No rule or check says they share zoom, pan, selection and Delete behaviour.

**Change.** Add UI-ARCHITECTURE §11, "Shared controls", listing the one selection store, the one keymap, and the zoom and pan helper every canvas uses. Add a `check-ui-discipline` rule that rejects `onWheel` and `addEventListener('wheel'` outside that helper.

**Guard.** That rule, plus a probe file that the rule must flag.

### 19. An action matrix over the sample corpus (ADOPT, later)

**SolidCraft.** Every ordinary action is tried on every face, edge and body of a corpus of real designs, and what works is recorded. `baseline.json` is a ratchet: an action that used to pass and now fails is a regression. CI runs a stable 1-in-40 sample, and the full matrix runs nightly in shards. Source: [SC/docs/action-matrix.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/action-matrix.md).

**Change.** `tools/action-matrix`: for each sample and each object, apply each applicable edit through `model.apply`, then validate and run 1 short replication. The edits are delete, duplicate, rename, change capacity, swap the distribution and reconnect. Record pass or fail in `baseline.json`. `--bless` accepts newly passing actions.

**Guard.** A vitest project, `heavy`, fails when any action in the baseline regresses.

### 20. Ratchets, area test files and pending scenarios (DONE)

**SolidCraft.**

- Lists that may only shrink: `schema/unconverted.txt`, `tests/KNOWN_FAILING_TESTS`, `mesh-decisions`.
- A regression test goes into its area's existing file, never a per-bug file.
- A UI scenario can carry `{"pending": "why"}` until the fix lands.

Source: [SC/.agents/skills/solidcraft-tests/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-tests/SKILL.md).

**Torvel today.** The clean-room allowlist already fails on stale entries, which is a ratchet. UI-ARCHITECTURE §8 describes JSON e2e scenarios, but no `apps/web/e2e/scenarios/` directory exists yet.

**Change.**

- When e2e scenarios land, support `pending` and fail a scenario that is marked pending but passes.
- Add "regression tests go in the area's existing test file" to the tests skill from item 6.

**Guard.** A scenario runner test with one pending scenario that passes, which must fail.

**Done.** `tools/scenarios` runs JSON scenarios (a sample, then commands through the registry as the GUI or an agent, each with its expected reply) as a Vitest project. Eight are seeded from the agent-eval tasks that need no model call. `pending.json` may only shrink against the committed copy, and `test/runner.test.ts` proves that a pending scenario that passes fails. The one pending scenario, `bottleneck-evidence`, waits on per-station blocked and starved shares.

### 21. Split the brand licence from the code licence (decision needed)

**SolidCraft.** The code is MIT OR Apache-2.0. The name, logo, app icon and interface icon masters are under `LICENSE-BRAND` (LicenseRef). Using them is free as part of SolidCraft, forks may not ship under the name, and Apache §6 is cited. `NOTICE` states the split, the third-party pieces and the trademark lines. `ATTRIBUTION.md` has one row per file, and each row names the licence. Sources: [SC/LICENSE-BRAND](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/LICENSE-BRAND), [SC/NOTICE](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/NOTICE), [SC/ATTRIBUTION.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/ATTRIBUTION.md).

**Torvel today.** Everything is Apache-2.0, including the logo geometry (`packages/ui/src/logo-geometry.ts`) and the rendered icons. Apache §6 already withholds trademark rights. But the logo artwork is freely reusable, and the repo has no `NOTICE` file, which Apache-2.0 §4(d) expects downstream redistributors to carry forward.

**Change.** Add a short `NOTICE` now: copyright, Apache-2.0, a pointer to `THIRD-PARTY-NOTICES.md` and the trademark disclaimer. The maintainer decides whether brand artwork gets a separate licence. If it does, add `LICENSE-BRAND` and a `licence` field on `provenance.json` `original` entries.

**Guard.** `check-clean-room.mjs`: `NOTICE` exists, and every `original` entry has a `licence` once the field is added.

### 22. A clear line on reading GPL code (decision needed)

**SolidCraft.** It does not read, copy or link OpenCASCADE, FreeCAD, SolveSpace and others, and "not even reading" them. Running such a tool as a separate program to get reference values is allowed. Source: [SC/.agents/skills/solidcraft-ground-rules/SKILL.md](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/.agents/skills/solidcraft-ground-rules/SKILL.md).

**Torvel today.** CLEAN-ROOM.md "Permitted sources" says incompatibly licensed code "may be read but not copied". That is defensible, but weaker evidence if a clean-room claim is ever challenged.

**Change.** A maintainer decision: either keep it as is, or move to "GPL, LGPL and AGPL simulation code may be run as a separate program for reference values but not read". Record the choice and its reason in CLEAN-ROOM.md. Name the GPL DES and queueing tools agents are likely to meet.

**Guard.** None beyond the policy text. This rule is about provenance, so a machine cannot check it.

### 23. Fix the SolidCraft reference in our own docs (ADOPT, trivial)

`docs/DESIGN.md` ("Like SolidCraft did for SolidWorks") and `docs/UI-ARCHITECTURE.md` ("familiar to SolidWorks users") describe SolidCraft's target audience wrongly. It is aimed at Fusion users: its asset policy bans Autodesk material specifically ([SC/ATTRIBUTION.md#L7](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/ATTRIBUTION.md#L7)), and NOTICE lists Fusion first. Change both to "Fusion". Guard: none needed.

## Already done in Torvel

| SolidCraft practice                                          | Torvel                                                                                       | Where                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Everything is a command; GUI, CLI and MCP share one registry | DONE                                                                                         | `packages/commands`, UI-ARCHITECTURE §1                     |
| Honest tool annotations                                      | DONE, typed (a missing effect declaration is a type error)                                   | `command.ts`, `tool-design.md`                              |
| Errors as prompts                                            | DONE, better: total `RECOVERY` table with `retry` and `next` on every error                  | `errors.ts`                                                 |
| Concise replies by default                                   | DONE (`responseFormat`, `agentDefaults`, measured savings)                                   | `concise.ts`                                                |
| Structured results                                           | DONE (`structuredContent` plus a text mirror)                                                | `apps/mcp/src/tools.ts`                                     |
| Progress notifications and cancellation                      | DONE                                                                                         | `calls.ts`                                                  |
| Atomic multi-edit with rollback                              | DONE for edits (`model.apply` ops are one undoable step); `model.diff` is the dry run        | `commands/model.ts`                                         |
| Safe repeats                                                 | DONE, better: `expectedRevision` conflicts; SolidCraft has nothing comparable for MCP writes | `command.ts`                                                |
| Prompts name only real tools                                 | DONE for prompts; item 2 extends it to instructions and skills                               | `agent-ux.test.ts`                                          |
| Resources and templates                                      | DONE                                                                                         | `resources.ts`                                              |
| Approvals stay with the person                               | DONE, better: presence proofs, so an agent cannot approve itself                             | `presence.ts`                                               |
| Path scope with real-path resolution                         | DONE; item 7 hardens the defaults                                                            | `paths.ts`                                                  |
| Agent evals with state verifiers                             | DONE, better: SolidCraft tests tool behaviour but has no live task evals                     | `tools/agent-evals`                                         |
| Clean-room policy, nominative vendor names, trademark lines  | DONE, better: self-testing guard, label `basis` required by type                             | `CLEAN-ROOM.md`, `check-clean-room.mjs`, `object-labels.ts` |
| Every asset has provenance                                   | DONE (folder-level; SolidCraft is per-file)                                                  | `provenance.json`                                           |
| Layer check                                                  | DONE                                                                                         | `scripts/check-layers.mjs`                                  |
| UI kit discipline, one container, tokens only                | DONE                                                                                         | `check-ui-discipline`, `check-components`                   |
| Colour-vision-safe data colour                               | DONE                                                                                         | DESIGN.md tokens                                            |
| Sorted message catalog, typed `t()`                          | DONE; item 12 adds pending files                                                             | UI-ARCHITECTURE §4                                          |

## Not adopting

- **In-app agent chat and the "delegate to the per-tab Assistant" tools** (`assistant_send` and the rest, [SC/docs/mcp.md#L445](https://github.com/tangency-labs/solidcraft/blob/63cb5ee5c2b767b3231ecc96c9984316e891821c/docs/mcp.md#L445)). Torvel is BYO agent: MCP and CLI only, no harness in the app.
- **Agent cursor** (`agent_cursor`, an animated pointer while an agent drives the window). Torvel shows agent work as reviewable diffs and an activity feed, which reads better for model edits than a moving pointer. Reconsider only if users ask to watch an agent at work.
- **`compare_picture` and the screenshot-centric verification.** CAD needs a silhouette check. DES verification is numeric (KPIs with CIs), which item 1 covers.
- **Plugin tools.** Torvel has no plugin system.
- **The `--param-check off|warn|strict` levels.** Torvel parses every input with zod at the boundary already, which amounts to strict.

## Order of work

Items 3, 6, 8, 10 and 23 are small and independent; do them first. Items 1, 2, 4 and 5 change the agent surface. Do them in that order, and rerun `tools/agent-evals` after each, recording the numbers in `tool-design.md`. Items 9 and 12 change how contributors work and need a CONTRIBUTING.md note in the same change.
