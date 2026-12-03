import { Badge, Button, Input, Switch, useToast } from "@unbuilt/ui";
import { Copy, KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";
import { type AgentAccess, source } from "../../data/source.ts";
import type { McpScope } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useAgentTokens } from "../../state/agent-store.ts";
import { scopeSummary } from "./agent-actions.ts";

const SCOPES: readonly McpScope[] = ["read", "write", "run", "export"];

/** Agent tokens: who can connect, with which scopes, and how to connect a new one. */
export function AgentAccessPanel() {
  const agents = source.agents;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-12 text-muted-foreground">{t("agent.description")}</p>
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
        <li key={tok.name} className="flex items-center gap-2 text-12">
          <KeyRound className="size-3.5 text-faint" aria-hidden />
          <span className="font-medium">{tok.name}</span>
          <Badge tone="neutral">{scopeSummary(tok)}</Badge>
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
            <Trash2 />
            {t("agent.revoke")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function NewToken({ agents }: { agents: AgentAccess }) {
  const toast = useToast();
  const [name, setName] = useState("claude");
  const [scopes, setScopes] = useState<readonly McpScope[]>(["read", "write"]);
  const [approveWrites, setApproveWrites] = useState(true);
  const [issued, setIssued] = useState<string | null>(null);
  const toggle = (s: McpScope, on: boolean) =>
    setScopes((cur) => (on ? [...cur, s] : cur.filter((x) => x !== s)));
  const create = () => {
    const requireApproval: McpScope[] = approveWrites && scopes.includes("write") ? ["write"] : [];
    agents.createToken(name.trim(), scopes, requireApproval).then(
      (r) => setIssued(agents.connectCommand(r.token)),
      (err: unknown) => {
        console.error(err);
        toast({ title: t("agent.createFailed"), description: t("agent.createFailedHint") });
      },
    );
  };
  if (issued !== null) {
    return (
      <div className="flex flex-col gap-2 rounded-control bg-surface-2 p-2 shadow-elevation-0">
        <p className="text-12">{t("agent.issued")}</p>
        <code className="break-all font-mono text-11 select-all" data-handle="agent:command">
          {issued}
        </code>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="primary"
            data-handle="agent:copy-command"
            onClick={() =>
              void navigator.clipboard.writeText(issued).then(
                () => toast({ title: t("agent.copied") }),
                () => toast({ title: t("agent.copyFailed") }),
              )
            }
          >
            <Copy />
            {t("agent.copyCommand")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setIssued(null)}>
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
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        data-handle="agent:token-name"
      />
      <ul className="flex flex-col gap-1.5">
        {SCOPES.map((s) => (
          <li key={s} className="flex items-center gap-2 text-12">
            <Switch
              checked={scopes.includes(s)}
              onCheckedChange={(on) => toggle(s, on)}
              aria-label={t(`agent.scope.${s}`)}
              data-handle={`agent:scope:${s}`}
            />
            <span className="w-12 font-mono text-11 text-faint">{s}</span>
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
        disabled={name.trim() === "" || scopes.length === 0}
        onClick={create}
        data-handle="agent:create-token"
      >
        {t("agent.create")}
      </Button>
    </div>
  );
}
