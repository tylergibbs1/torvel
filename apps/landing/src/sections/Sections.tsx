import { BrandLogo, type BrandName, Icon, type IconName } from "@torvel/ui";
import { TourStage } from "../demos/TourStage.tsx";

export function Tour() {
  return (
    <section className="section" id="tour" aria-labelledby="tour-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="tour-title">Ask for it. Watch it happen.</h2>
          <p>
            Everything the app does is a command, and your agent calls the same commands. Each call
            below is a real Torvel command with input its schema accepts; the screens beside them
            show what the app draws when it lands.
          </p>
        </div>
      </div>
      <div className="wrap wrap-wide">
        <TourStage />
      </div>
    </section>
  );
}

const CHECKS: readonly { icon: IconName; text: string }[] = [
  {
    icon: "compare",
    text: "Every scenario runs on the same random seeds as the baseline, so each comparison is paired and less noisy.",
  },
  {
    icon: "gauge",
    text: "Confidence intervals on every number, with the level printed beside each one.",
  },
  {
    icon: "shield",
    text: "Holm's adjustment across all candidates, so trying ten ideas does not hand you a lucky winner.",
  },
  {
    icon: "check",
    text: "An engine tested against exact queueing results (M/M/1, M/G/1, M/M/c/K) and cross-checked with the independent Ciw simulator.",
  },
];

export function Experiments() {
  return (
    <section className="section" id="experiments" aria-labelledby="experiments-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="experiments-title">Know when a change is real</h2>
          <p>
            One run of a model with random breakdowns is one roll of the dice. Torvel runs each
            scenario many times and only calls a change better when the interval around the
            difference clears zero. When it doesn't, the result says so.
          </p>
        </div>
        <figure className="shot">
          <img
            src="/media/results-dark-800.webp"
            srcSet="/media/results-dark-800.webp 800w, /media/results-dark-1400.webp 1400w"
            sizes="(min-width: 1100px) 1040px, 100vw"
            width={1400}
            height={420}
            loading="lazy"
            decoding="async"
            alt="Torvel's Results view: best observed on throughput is the third assembly station, +3.6 an hour against the baseline (95% CI ± 0.2), Holm-adjusted across 1 comparison, from 50 replications of 2 scenarios. Mean WIP falls by 27.3 entities."
          />
        </figure>
        <ul className="checks">
          {CHECKS.map((c) => (
            <li key={c.icon}>
              <Icon name={c.icon} size={16} />
              <span>{c.text}</span>
            </li>
          ))}
        </ul>
        <p className="fine">
          Results are model outputs, not guarantees. Check the model against what you measure on the
          floor before you buy, hire or move anything on the strength of it.
        </p>
      </div>
    </section>
  );
}

const CLIENTS: readonly { product: BrandName; name: string; setup: string }[] = [
  { product: "claude", name: "Claude Code", setup: "claude-code" },
  { product: "claude", name: "Claude Desktop", setup: "claude-desktop" },
  { product: "cursor", name: "Cursor", setup: "cursor" },
  { product: "codex", name: "Codex", setup: "codex" },
];

export function Agents() {
  return (
    <section className="section" id="agents" aria-labelledby="agents-title">
      <div className="wrap agents">
        <div className="section-head">
          <h2 id="agents-title">Bring your own agent</h2>
          <p>
            Torvel has no chatbot of its own. It runs an MCP server and a command line over the same
            commands as the app, so the agent you already use can build, run and compare models. By
            default, its edits to the model you have open wait for you to accept them, and the
            desktop app can confirm with Touch ID or Windows Hello.
          </p>
        </div>
        <div className="agents-grid">
          <ul className="clients" aria-label="MCP clients Torvel can set up">
            {CLIENTS.map((c) => (
              <li key={c.setup}>
                <BrandLogo product={c.product} size={20} decorative />
                <span className="client-name">{c.name}</span>
                <code>{c.setup}</code>
              </li>
            ))}
          </ul>
          <pre className="terminal">
            <span className="t-dim"># add Torvel to an agent client's MCP config</span>
            {"\n"}
            <span className="t-prompt">$</span> torvel mcp setup claude-code{"\n\n"}
            <span className="t-dim"># or skip the agent: run a sample from the shell</span>
            {"\n"}
            <span className="t-prompt">$</span> torvel run ./production-line --replications 10
            --json{"\n\n"}
            <span className="t-dim"># a JSON list of commands, run in one session</span>
            {"\n"}
            <span className="t-prompt">$</span> torvel script plan.json
          </pre>
        </div>
        <p className="fine">
          Claude, Cursor and Codex are trademarks of their owners, named here only to say which MCP
          clients <code>torvel mcp setup</code> configures. Torvel is not affiliated with them.
        </p>
      </div>
    </section>
  );
}

const OPEN: readonly { icon: IconName; title: string; text: string }[] = [
  {
    icon: "code",
    title: "Apache-2.0",
    text: "The source opens with the first release. Use it, change it and ship it inside your own tools; every dependency carries a licence that allows that.",
  },
  {
    icon: "lock",
    title: "Local-first",
    text: "No account and no cloud. Your models and results stay on your machine.",
  },
  {
    icon: "file",
    title: "Plain files",
    text: "A project is a folder of JSON you can keep in git, diff and review like code.",
  },
];

export function OpenSource() {
  return (
    <section className="section" id="open" aria-labelledby="open-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="open-title">Open source, and it stays on your machine</h2>
        </div>
        <div className="open-grid">
          {OPEN.map((o) => (
            <article key={o.title} className="open-item">
              <Icon name={o.icon} size={20} />
              <h3>{o.title}</h3>
              <p>{o.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <section className="section closing" id="follow" aria-labelledby="follow-title">
      <div className="wrap closing-inner">
        <h2 id="follow-title">The first release is on its way</h2>
        <p>
          Torvel is in early development and the source isn't public yet. When it is, the release
          feed will say so first. Add it to any feed reader. There is no sign-up and nothing to fill
          in.
        </p>
        <div className="actions">
          <a href="/releases.xml" className="button button-primary" type="application/atom+xml">
            Follow the release feed
          </a>
          <a href="#top" className="button button-secondary">
            Back to the top
          </a>
        </div>
      </div>
    </section>
  );
}
