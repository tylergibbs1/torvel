# Security policy

## Supported versions

Torvel is in early development. Only the latest release and the `main` branch get security fixes.

## How to report

Report a vulnerability privately through GitHub: **Security › Report a vulnerability** on [the repository](https://github.com/tylergibbs1/torvel/security/advisories/new). Do not open a public issue for it.

Please include the version (the About pane, or `system.version` from an agent), your operating system, and the smallest set of steps that shows the problem. If a scanner or an AI tool found it, reproduce it yourself first and tell us what you saw happen; we cannot act on an unconfirmed report. We aim to reply within a week.

## What we treat as a vulnerability

Torvel lets an AI agent act on your models, and the person at the keyboard is meant to stay in charge. The things below break that promise or reach past the project folder, so they are in scope:

- **An agent gets past the approval queue or a presence check.** Examples: an agent applies an edit, run or export that its scopes say must wait for approval, approves its own request, forges or replays a human-presence proof (Touch ID, Windows Hello), or gains a scope its token was not given.
- **A project file does more than describe a model.** Opening a project, sample or imported file runs code, or reads or writes outside the folder it was opened from.
- **A website reaches the local server.** A page in your browser can call the server's commands, read its responses or open its WebSocket without being an allowed origin.
- **Agent tokens leak.** A token appears in logs, autosave or recovery files, error messages, exported reports or anything an agent can read back.
- **Updates or downloads can be tampered with**, so that you run something other than what was published.
- **A remote worker or its coordinator can be driven without the key** (see below), a worker runs anything other than a model document, or a coordinator accepts results the worker did not sign.
- **An imported spreadsheet or CSV gets past the import limits.** A file is untrusted input: importing one (`data.import_table`, the table editor's Import) must stay within the limits below, run no formula and fetch nothing.
- **A viewer-mode project changes.** A project opened read-only (`project.open` with `readOnly`) is edited, saved, or has files written into its folder.

## Remote workers

`torvel worker` runs replications for a coordinator (`workers.connect`) on another machine. The transport is a security boundary:

- **Authenticated both ways.** Both sides hold the same key file (`torvel worker key <file>`, 32 random bytes, written owner-only). Every request is signed with HMAC-SHA256 over its method, path, time, a fresh nonce and body hash; the worker refuses a bad signature, a time more than two minutes from its own clock, or a nonce it has seen. Every reply is signed over the request's nonce and the reply body, and the coordinator ignores replies that are not, so a worker without the key never receives a model and never gets a result counted. The key is read from the file by path; it never appears in command inputs, outputs, the audit log or errors.
- **Only data crosses.** The coordinator sends the project and layout JSON, the run settings and the arm's scenario patches, parsed on the worker by the same schemas as project files, plus seeds and metric names. The worker compiles the model itself, checks that its compiled model matches the coordinator's (a fingerprint), and refuses a different Torvel build at connect time. No code, compiled model or expression is sent or evaluated.
- **Encrypted, with the worker's certificate pinned.** A worker speaks TLS 1.3 with its own identity (`torvel worker identity <file>`: an Ed25519 key that never leaves the worker and a self-signed certificate). No certificate authority is trusted: the user copies the certificate's SHA-256 fingerprint from the worker to `workers.connect` when pairing them. The coordinator opens a TLS connection, compares the certificate with the pin and sends nothing until it matches; every later request trusts that one certificate alone. A wrong or missing fingerprint is refused before any byte of a model or the request signature is sent.
- **Plaintext only on loopback.** `torvel worker --insecure-local` serves without TLS, but always bound to 127.0.0.1, it takes no `--host`, and it drops any peer that is not loopback. The coordinator refuses an `http://` worker URL whose host is not loopback. That mode is for the far end of an SSH tunnel or a test on one machine. Tests: `packages/experiments/test/remote.test.ts` ("refuse plaintext from a non-loopback address", "send nothing to a worker whose certificate is not the pinned one") and `apps/cli/test/remote-worker.test.ts`.

Out of scope: a key holder using a worker's CPU (it is their compute), and what the person running a worker can see of the models sent to it.

## Imported spreadsheets and CSV

CSV, tab-separated and `.xlsx` files are checked at the boundary, before a cell is parsed, by one set of limits in `packages/model/src/import-limits.ts` (`IMPORT_LIMITS`), the same in the CLI, MCP and the editor. Each refusal is an `ImportLimitError` (`too_large`) that names the limit it broke:

| Limit               | Value   | What it bounds                                                         |
| ------------------- | ------- | ---------------------------------------------------------------------- |
| `fileBytes`         | 16 MiB  | the file as given, checked from its size before it is read             |
| `uncompressedBytes` | 64 MiB  | all parts of an `.xlsx` together, counted while each part inflates     |
| `zipEntries`        | 1,000   | parts in an `.xlsx` zip                                                |
| `rows`              | 200,000 | rows of a CSV or a sheet, header included (a table then holds 100,000) |
| `columns`           | 256     | columns of a CSV or a sheet                                            |

A zip may lie about its sizes, so every part is inflated once with a running count that stops at the limit (a zip bomb is refused after at most one 16 KiB compressed slice past it), before the workbook reader sees the file. Formula cells import as the value saved with them, or empty when none was saved; no formula is evaluated and no link is followed. Tests: `packages/persistence/test/import-limits.test.ts` (an 80 MiB zip bomb that claims 1 KiB, too many parts, an oversized CSV, too many rows and columns, a formula) and `apps/web/test/table-import-limits.test.ts`.

## What we do not treat as a vulnerability

- **The MCP file roots.** `--root` and the default project-plus-scratch roots stop an agent from wandering into `.env`, `.git` or your home folder by accident. They are a guard against mistakes, not a sandbox against a hostile agent you chose to run.
- **Attacks that already need a process running as you.** Anything that can already read your files or memory can read a token or drive the app; that is outside what Torvel can defend.
- Denial of service by a local user against their own session, and findings in dependencies that Torvel does not use in a reachable way.

## Disclosure

We fix confirmed problems in private, publish an advisory with the fix, and credit the reporter unless they ask us not to.
