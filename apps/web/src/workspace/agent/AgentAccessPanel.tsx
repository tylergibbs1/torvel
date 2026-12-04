import {
  BrandLogo,
  type BrandName,
  Button,
  cx,
  Icon,
  Input,
  Select,
  type SelectItem,
  Switch,
  Tooltip,
  useToast,
} from "@torvel/ui";
import { useId, useState } from "react";
import { AGENT_CLIENTS, type AgentClient } from "../../data/agent-clients.ts";
import { type AgentAccess, source } from "../../data/source.ts";
import type { McpScope } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useAgentTokens } from "../../state/agent-store.ts";
import { notConfirmed } from "./agent-actions.ts";
import { ScopeChip } from "./ScopeChip.tsx";

const SCOPES: readonly McpScope[] = ["read", "write", "run", "export"];
/** Stands in for the token on screen, so neither people nor the accessibility tree can read it. */
const MASK = "•".repeat(16);

/** Where the copied command goes: a client `torvel mcp setup` configures, or any other agent. */
type ConnectTarget = AgentClient | "other";
const CLIENT_LABEL: Readonly<Record<AgentClient, string>> = {
  "claude-code": "Claude Code",
  "claude-desktop": "Claude Desktop",
  cursor: "Cursor",
  codex: "Codex",
};
/** Each client's logo; the label beside it names the product, so the logo is decorative. */
const CLIENT_LOGO: Readonly<Record<AgentClient, BrandName>> = {
  "claude-code": "claude-code",
  "claude-desktop": "claude",
  cursor: "cursor",
  codex: "codex",
};
const connectTargets = (): SelectItem<ConnectTarget>[] => [
  ...AGENT_CLIENTS.map((c) => ({
    value: c,
    label: CLIENT_LABEL[c],
    icon: <BrandLogo product={CLIENT_LOGO[c]} decorative />,
  })),
  { value: "other", label: t("agent.clientOther"), icon: <Icon name="agent" /> },
];
const commandFor = (agents: AgentAccess, token: string, target: ConnectTarget) =>
  target === "other" ? agents.connectCommand(token) : agents.connectCommand(token, target);

/** Agent tokens: who can connect, with which scopes, and how to connect a new one. */
export function AgentAccessPanel() {
  const agents = source.agents;
  return (
    <div className="flex flex-col gap-3">
      {/* One line before the controls; the long explanation is a focus or hover away. */}
      <p className="text-12 text-muted-foreground">{t("agent.description")}</p>
      {agents !== null && (
        <Tooltip
          content={
            <span className="max-w-xs">
              {t(
                agents.presence.kind === "desktop"
                  ? "agent.presenceDesktop"
                  : "agent.presenceBrowser",
              )}
            </span>
          }
          side="bottom"
        >
          <p
            className={cx(
              "text-12",
              agents.presence.kind === "desktop" ? "text-muted-foreground" : "text-warning",
            )}
            data-handle="agent:presence"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the full note is only reachable by focus
            tabIndex={0}
          >
            {t(
              agents.presence.kind === "desktop"
                ? "agent.presenceDesktopShort"
                : "agent.presenceBrowserShort",
            )}
          </p>
        </Tooltip>
      )}
      {agents === null ? (
        <p className="text-12 text-muted-foreground">{t("agent.offline")}</p>
      ) : (
        <>
          <TokenList agents={agents} />
          <NewToken agents={agents} />
        </>
      )}
    </div>
  );
}

function TokenList({ agents }: { agents: AgentAccess }) {
  const tokens = useAgentTokens();
  const toast = useToast();
  if (tokens.length === 0) return <p className="text-12 text-faint">{t("agent.noTokens")}</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {tokens.map((tok) => (
        <li key={tok.name} className="flex flex-col gap-1 text-12">
          {/* Two lines, so a name, its scopes and the note never wrap into each other. */}
          <span className="flex min-w-0 items-center gap-2">
            <Icon name="key" className="shrink-0 text-faint" />
            <span className="min-w-0 truncate font-medium" title={tok.name}>
              {tok.name}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              data-handle={`agent:revoke:${tok.name}`}
              onClick={() =>
                void agents.revokeToken(tok.name).catch((err: unknown) => {
                  console.error(err);
                  toast({ title: t("agent.revokeFailed", { name: tok.name }) });
                })
              }
            >
              <Icon name="trash" />
              {t("agent.revoke")}
            </Button>
          </span>
          <span className="flex flex-wrap items-center gap-1 ps-5.5">
            {SCOPES.filter((s) => tok.granted.includes(s)).map((s) => (
              <ScopeChip key={s} scope={s} />
            ))}
            {tok.requireApproval.includes("write") && tok.granted.includes("write") && (
              <span className="text-11 text-muted-foreground">{t("agent.approvalNote")}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A token's agent name, parsed at the form's edge: trimmed, and never empty. */
type TokenName = { ok: true; name: string } | { ok: false; message: string };
const parseTokenName = (raw: string): TokenName => {
  const name = raw.trim();
  return name ? { ok: true, name } : { ok: false, message: t("agent.tokenNameRequired") };
};

/**
 * Issuing a token: the form, one request in flight, then the issued secret. Exactly one at a
 * time, so a second Create cannot issue a second live token while the first is pending.
 */
type Issue =
  | { readonly kind: "editing" }
  | { readonly kind: "creating" }
  /** Held in memory only, never rendered, copied after presence. */
  | { readonly kind: "issued"; readonly token: string };

const EDITING: Issue = { kind: "editing" };

export function NewToken({ agents }: { agents: AgentAccess }) {
  const toast = useToast();
  const [name, setName] = useState("");
  /** Set once Create is pressed, so an untouched empty field is not an error yet. */
  const [attempted, setAttempted] = useState(false);
  const parsed = parseTokenName(name);
  const nameError = attempted && !parsed.ok ? parsed.message : null;
  const errorId = useId();
  const [scopes, setScopes] = useState<readonly McpScope[]>(["read", "write"]);
  const [approveWrites, setApproveWrites] = useState(true);
  const [issue, setIssue] = useState<Issue>(EDITING);
  const [target, setTarget] = useState<ConnectTarget>("claude-code");
  const toggle = (s: McpScope, on: boolean) =>
    setScopes((cur) => (on ? [...cur, s] : cur.filter((x) => x !== s)));
  const create = () => {
    if (issue.kind !== "editing") return;
    setAttempted(true);
    if (!parsed.ok) return;
    const requireApproval: McpScope[] = approveWrites && scopes.includes("write") ? ["write"] : [];
    setIssue({ kind: "creating" });
    agents.createToken(parsed.name, scopes, requireApproval).then(
      (r) => setIssue({ kind: "issued", token: r.token }),
      (err: unknown) => {
        setIssue(EDITING);
        if (notConfirmed(err)) {
          toast({ title: t("agent.notConfirmed"), description: t("agent.notConfirmedHint") });
          return;
        }
        console.error(err);
        toast({ title: t("agent.createFailed"), description: t("agent.createFailedHint") });
      },
    );
  };
  /** Copying reveals the secret, so it needs the same presence check as creating it. */
  const copyCommand = (token: string) => {
    agents
      .confirmPresence({ action: "agent.copy_token" })
      .then(() => navigator.clipboard.writeText(commandFor(agents, token, target)))
      .then(
        () => toast({ title: t("agent.copied") }),
        (err: unknown) =>
          toast(
            notConfirmed(err)
              ? { title: t("agent.notConfirmed"), description: t("agent.notConfirmedHint") }
              : { title: t("agent.copyFailed") },
          ),
      );
  };
  if (issue.kind === "issued") {
    return (
      <div className="flex flex-col gap-2 rounded-control bg-surface-2 p-2 shadow-elevation-0">
        <p className="text-12">{t(target === "other" ? "agent.issued" : "agent.issuedSetup")}</p>
        <Select
          aria-label={t("agent.client")}
          value={target}
          onValueChange={setTarget}
          items={connectTargets()}
          leading={
            target === "other" ? (
              <Icon name="agent" />
            ) : (
              <BrandLogo product={CLIENT_LOGO[target]} decorative />
            )
          }
          data-handle="agent:client"
        />
        <code className="font-mono text-11 break-words" data-handle="agent:command">
          <span aria-hidden>{commandFor(agents, MASK, target)}</span>
          <span className="sr-only">{t("agent.tokenHidden")}</span>
        </code>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="primary"
            data-handle="agent:copy-command"
            onClick={() => copyCommand(issue.token)}
          >
            <Icon name="copy" />
            {t("agent.copyCommand")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setIssue(EDITING)}>
            {t("agent.done")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 hairline-t pt-3">
      <span className="text-12 font-medium">{t("agent.newToken")}</span>
      <Input
        aria-label={t("agent.tokenName")}
        placeholder={t("agent.tokenNamePlaceholder")}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        aria-invalid={nameError !== null || undefined}
        aria-describedby={nameError ? errorId : undefined}
        data-handle="agent:token-name"
      />
      {nameError && (
        <p id={errorId} role="alert" className="text-12 text-danger">
          {nameError}
        </p>
      )}
      <ul className="flex flex-col gap-1.5">
        {SCOPES.map((s) => (
          <li key={s} className="flex items-center gap-2 text-12">
            <Switch
              checked={scopes.includes(s)}
              onCheckedChange={(on) => toggle(s, on)}
              aria-label={t(`agent.scope.${s}`)}
              data-handle={`agent:scope:${s}`}
            />
            <span>{t(`agent.scope.${s}`)}</span>
          </li>
        ))}
        <li className="flex items-center gap-2 text-12">
          <Switch
            checked={approveWrites}
            onCheckedChange={setApproveWrites}
            disabled={!scopes.includes("write")}
            aria-label={t("agent.approveWrites")}
          />
          <span>{t("agent.approveWrites")}</span>
        </li>
      </ul>
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        disabled={scopes.length === 0 || issue.kind === "creating"}
        onClick={create}
        data-handle="agent:create-token"
      >
        {t("agent.create")}
      </Button>
    </div>
  );
}
