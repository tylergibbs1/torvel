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
- **A viewer-mode project changes.** A project opened read-only (`project.open` with `readOnly`) is edited, saved, or has files written into its folder.

## Remote workers

`torvel worker` runs replications for a coordinator (`workers.connect`) on another machine. The transport is a security boundary:

- **Authenticated both ways.** Both sides hold the same key file (`torvel worker key <file>`, 32 random bytes, written owner-only). Every request is signed with HMAC-SHA256 over its method, path, time, a fresh nonce and body hash; the worker refuses a bad signature, a time more than two minutes from its own clock, or a nonce it has seen. Every reply is signed over the request's nonce and the reply body, and the coordinator ignores replies that are not, so a worker without the key never receives a model and never gets a result counted. The key is read from the file by path; it never appears in command inputs, outputs, the audit log or errors.
- **Only data crosses.** The coordinator sends the project and layout JSON, the run settings and the arm's scenario patches, parsed on the worker by the same schemas as project files, plus seeds and metric names. The worker compiles the model itself, checks that its compiled model matches the coordinator's (a fingerprint), and refuses a different Torvel build at connect time. No code, compiled model or expression is sent or evaluated.
- **Not encrypted.** Signing stops tampering and impersonation, not reading. The worker listens on 127.0.0.1 by default; reach it through an SSH tunnel (`ssh -L 7341:127.0.0.1:7341 host`) or another encrypted channel. Anyone who can read the traffic can read the model.

Out of scope: a key holder using a worker's CPU (it is their compute), and what the person running a worker can see of the models sent to it.

## What we do not treat as a vulnerability

- **The MCP file roots.** `--root` and the default project-plus-scratch roots stop an agent from wandering into `.env`, `.git` or your home folder by accident. They are a guard against mistakes, not a sandbox against a hostile agent you chose to run.
- **Attacks that already need a process running as you.** Anything that can already read your files or memory can read a token or drive the app; that is outside what Torvel can defend.
- Denial of service by a local user against their own session, and findings in dependencies that Torvel does not use in a reachable way.

## Disclosure

We fix confirmed problems in private, publish an advisory with the fix, and credit the reporter unless they ask us not to.
