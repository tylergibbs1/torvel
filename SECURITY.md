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

## What we do not treat as a vulnerability

- **The MCP file roots.** `--root` and the default project-plus-scratch roots stop an agent from wandering into `.env`, `.git` or your home folder by accident. They are a guard against mistakes, not a sandbox against a hostile agent you chose to run.
- **Attacks that already need a process running as you.** Anything that can already read your files or memory can read a token or drive the app; that is outside what Torvel can defend.
- Denial of service by a local user against their own session, and findings in dependencies that Torvel does not use in a reachable way.

## Disclosure

We fix confirmed problems in private, publish an advisory with the fix, and credit the reporter unless they ask us not to.
