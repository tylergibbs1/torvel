<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img alt="Torvel" src="docs/media/wordmark-light.svg" width="196">
  </picture>
</p>

<p align="center"><strong>Run it before you build it.</strong></p>

<p align="center">
Torvel is an open-source simulation workbench for the engineers who plan factories and warehouses. Draw the line, run it, and find the bottleneck before you buy a machine or move a wall.
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#use-it-with-your-agent">Use it with your agent</a> ·
  <a href="packages/fixtures/samples">Sample models</a> ·
  <a href="docs/PRD.md">Roadmap</a>
</p>

<p align="center">
  <img alt="Licence: Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-blue">
  <img alt="Status: early development" src="https://img.shields.io/badge/status-early%20development-orange">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/run-dark.gif">
    <img alt="A production line running in 3D at peak demand. Assembly stays busy, the assembly buffer fills with parts, cutting turns blocked and raw stock piles up, while work in progress climbs from 9 to 35 in the run strip." src="docs/media/run-light.gif" width="900">
  </picture>
</p>

## How it works

1. **Model the flow.** Place blocks (Source, Queue, Service, Delay, Select Output, Sink) and connect them. Give each a distribution such as `triangular(2, 3, 5) min`.
2. **Lay it out.** Put stations on the floor plan to scale, and see the same model in 3D.
3. **Run it.** Watch every block go busy, blocked or starved, scrub back through time, and read throughput, utilization and cycle time.
4. **Compare scenarios.** Run replications of each scenario and get verdicts that say whether a change really helps, with confidence intervals and the comparison count corrected for.

Your project is a plain folder you can keep in git. Details: [project format](docs/project-format.md).

## Features

- 🧭 **Familiar if you know AnyLogic.** The same panel layout, block vocabulary and run controls, with a faster, calmer surface. Built clean-room: see [CLEAN-ROOM.md](docs/CLEAN-ROOM.md).
- 🗺️ **One model, three views.** The flowchart, the floor plan and the 3D scene are the same model, so an edit in one shows everywhere.
- 📈 **Results you can trust.** Confidence intervals on every number, paired comparisons against the baseline and Holm-adjusted verdicts. Noise is shown as noise.
- ✅ **A verified engine.** The engine is tested against exact answers (M/M/1, M/G/1, M/M/c/K, machine-repair loops, lines with blocking) and cross-checked against the independent [Ciw](https://github.com/CiwPython/Ciw) simulator. Same seed, same results. [How it's checked](docs/simulation-semantics.md).
- 🤖 **Bring your own agent.** Every action is a command your agent can call over MCP or the CLI. When an agent works on the model open in the app, its edits can wait for your approval, which the desktop app confirms with Touch ID or Windows Hello.
- 🔒 **Local-first.** No account and no cloud. Your models and results stay on your machine.

<table>
  <tr>
    <td><img alt="The 3D view of the line seven hours in: cutting is down, raw stock is piled with parts and the assembly buffer is full." src="docs/media/3d-dark.png"></td>
    <td><img alt="An experiment's result: the third assembly station raises throughput by 3.6 parts an hour (95% CI ± 0.2), Holm-adjusted, and cuts mean work in progress by 27 parts." src="docs/media/results-dark.png"></td>
  </tr>
</table>

## Get started

Requires Node 24 and pnpm (via corepack).

```sh
git clone https://github.com/tylergibbs1/torvel.git && cd torvel
corepack pnpm install
corepack pnpm desktop                 # the desktop app
```

Or run it in the browser:

```sh
corepack pnpm --filter @torvel/web build
corepack pnpm torvel serve --prod --project packages/fixtures/samples/production-line
# prints {"port":…,"token":…}; open http://127.0.0.1:<port>/?server=<port>&token=<token>
```

Or from the terminal, no UI at all:

```sh
corepack pnpm torvel run packages/fixtures/samples/production-line --replications 10 --json
```

## Use it with your agent

Torvel has no built-in chatbot. Connect the agent you already use through MCP:

```json
{
  "mcpServers": {
    "torvel": {
      "command": "node",
      "args": ["/path/to/torvel/apps/cli/bin/torvel.js", "mcp", "--allow", "write,run"]
    }
  }
}
```

To work on the model open in the app, create an agent token in the app and run `torvel mcp --connect <url> --token <token>`. With the token's default settings, every edit the agent proposes shows up for you to approve. `torvel catalog` lists every command.

<p align="center">
  <img alt="An agent proposes a scenario with a third assembly station. The app shows the change waiting for approval; it is accepted, the agent runs a 50-replication experiment, and the app opens the Holm-adjusted verdict: throughput up 3.6 parts an hour." src="docs/media/agent-dark.gif" width="900">
</p>

## Contributing

We want a welcoming, rigorous project: small, verified changes, honest results and no copied material.

- AI coding agents start at [AGENTS.md](AGENTS.md).
- Read [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and the provenance checklist.
- The [code of conduct](CODE_OF_CONDUCT.md) is the Contributor Covenant 2.1: be kind, criticise work rather than people, and report unacceptable behaviour privately to the maintainers.
- `corepack pnpm check` runs every check: formatting, lint guards, types and tests.
- Issues labelled [good first issue](https://github.com/tylergibbs1/torvel/labels/good%20first%20issue) are a good place to start.
- Architecture: [packages](docs/packages.md), [packaging the CLI](docs/PACKAGING.md), [design system](docs/DESIGN.md), [UI architecture](docs/UI-ARCHITECTURE.md).

## Licence

[Apache-2.0](LICENSE), with the attribution notice in [NOTICE](NOTICE). Third-party notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and every shipped npm dependency with its licence in [THIRD-PARTY-DEPENDENCIES.md](THIRD-PARTY-DEPENDENCIES.md). AnyLogic is a trademark of its owner; Torvel is not affiliated with it.

Simulation results are model outputs: validate the model against the real system before acting on them. See [DISCLAIMER.md](DISCLAIMER.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md).
