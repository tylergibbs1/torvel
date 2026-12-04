import { Button, cx, Panel } from "@torvel/ui";
import { KeyRound, Link2Off, PlugZap, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../locales/t.ts";
import { type PanelId, panelCollapsed, panelSize } from "../state/panels.ts";
import { useUi } from "../state/ui-store.ts";
import { CollapsedPanelBar, PanelCard } from "../workspace/PanelSplit.tsx";
import { Bone } from "../workspace/skeletons.tsx";
import { INSET_PADDING, useTitlebarInset } from "../workspace/titlebar.ts";
import type { BootFailure, BootPhase } from "./boot-phase.ts";

/** Projects tree rows in the skeleton, at varied widths like real names. */
const TREE_ROWS = ["w-28", "w-36", "w-24", "w-32", "w-20"] as const;

export interface BootActions {
  /** Tries the same server again. */
  readonly retry: () => void;
  /** Opens the built-in sample instead: the user's explicit choice, never a fallback. */
  readonly openSample: () => void;
}

/**
 * Everything the window shows before the workspace exists: the workspace's own shape at once, a
 * status line once the wait is noticeable, and a reason with next steps when it cannot open.
 */
export function BootScreen({
  phase,
  address,
  actions,
}: {
  phase: Exclude<BootPhase, { kind: "ready" }>;
  address: string;
  actions: BootActions;
}) {
  return (
    <div className="flex h-dvh flex-col bg-canvas" data-handle="boot" data-phase={phase.kind}>
      <BootToolbar />
      <SkeletonShell>
        <div className="flex h-10 shrink-0 items-center gap-2 bg-surface-1 px-2 hairline-b">
          <Bone className="h-6 w-80" />
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <BootStatus phase={phase} address={address} actions={actions} />
        </div>
      </SkeletonShell>
    </div>
  );
}

function BootToolbar() {
  const inset = useTitlebarInset();
  return (
    <div className={cx("flex h-11 shrink-0 items-center gap-2", INSET_PADDING[inset])} aria-hidden>
      <Bone className="h-5 w-32" />
      <div className="flex flex-1 justify-center">
        <Bone className="h-7 w-20" />
      </div>
      <Bone className="h-7 w-56" />
    </div>
  );
}

/**
 * The workspace's frame as Shell lays it out, from the same panel cards, folded bars and stored
 * panel sizes, so the hand-over to the workspace moves nothing. `children` fills the stage.
 */
function SkeletonShell({ children }: { children: ReactNode }) {
  const layout = useUi.getState().panels;
  const px = (id: PanelId) => ({ flexBasis: panelSize(layout, id) });
  return (
    <div className="flex min-h-0 flex-1 px-0.75 pb-0.75" aria-busy>
      {!panelCollapsed(layout, "projects") && (
        <>
          <div className="flex shrink-0 flex-col" style={px("projects")} aria-hidden>
            <div className="min-h-0 flex-1">
              <PanelCard>
                <Panel title={t("rail.projects")}>
                  <div className="flex flex-col gap-2 p-3">
                    {TREE_ROWS.map((w) => (
                      <Bone key={w} className={cx("h-3.5", w)} />
                    ))}
                  </div>
                </Panel>
              </PanelCard>
            </div>
            {panelCollapsed(layout, "palette") ? (
              <CollapsedPanelBar>
                <Panel title={t("rail.palette")}>{null}</Panel>
              </CollapsedPanelBar>
            ) : (
              <>
                <Gutter />
                <div className="shrink-0" style={px("palette")}>
                  <PanelCard>
                    <Panel title={t("rail.palette")}>{null}</Panel>
                  </PanelCard>
                </div>
              </>
            )}
          </div>
          <Gutter />
        </>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          <PanelCard stage>
            <div className="flex h-full flex-col">{children}</div>
          </PanelCard>
        </div>
        {panelCollapsed(layout, "dock") ? (
          <CollapsedPanelBar>{null}</CollapsedPanelBar>
        ) : (
          <>
            <Gutter />
            <div className="shrink-0" style={px("dock")} aria-hidden>
              <PanelCard>{null}</PanelCard>
            </div>
          </>
        )}
      </div>
      {/* Nothing is selected yet, so Properties shows only when the user left it open. */}
      {panelCollapsed(layout, "properties") ? (
        <div className="w-11 shrink-0" aria-hidden>
          <PanelCard>{null}</PanelCard>
        </div>
      ) : (
        <>
          <Gutter />
          <div className="shrink-0" style={px("properties")} aria-hidden>
            <PanelCard>{null}</PanelCard>
          </div>
        </>
      )}
    </div>
  );
}

/** The 1 px a resize handle takes between two panels. */
function Gutter() {
  return <div className="size-px shrink-0 self-stretch" />;
}

function BootStatus({
  phase,
  address,
  actions,
}: {
  phase: Exclude<BootPhase, { kind: "ready" }>;
  address: string;
  actions: BootActions;
}) {
  if (phase.kind === "failed") return <BootFailureCard failure={phase.failure} actions={actions} />;
  switch (phase.wait) {
    case "quiet":
      return <span role="status" aria-label={t("boot.connecting")} />;
    case "status":
      return (
        <p className="flex items-center gap-2 text-13 text-muted-foreground" role="status">
          <Spinner />
          {address === "" ? t("boot.opening") : t("boot.connecting")}
        </p>
      );
    case "slow":
      return (
        <BootCard
          icon={<Spinner />}
          title={t("boot.slowTitle")}
          body={t("boot.slowBody", { address })}
          actions={actions}
          kind="slow"
        />
      );
  }
}

/** One card per way the workspace cannot open: what happened, what to do, and the way out. */
export function BootFailureCard({
  failure,
  actions,
}: {
  failure: BootFailure;
  actions: BootActions;
}) {
  switch (failure.kind) {
    case "unreachable":
      return (
        <BootCard
          icon={<PlugZap />}
          title={t("boot.unreachableTitle")}
          body={t("boot.unreachableBody", { address: failure.address })}
          actions={actions}
          kind={failure.kind}
        />
      );
    case "unauthorized":
      return (
        <BootCard
          icon={<KeyRound />}
          title={t("boot.unauthorizedTitle")}
          body={t("boot.unauthorizedBody", { address: failure.address })}
          // Retrying sends the same refused token: only a new link can work.
          actions={{ openSample: actions.openSample }}
          kind={failure.kind}
        />
      );
    case "misconfigured":
      return (
        <BootCard
          icon={<Link2Off />}
          title={t(`boot.misconfigured.${failure.problem}`)}
          body={t(`boot.misconfiguredBody.${failure.problem}`, { address: failure.address })}
          actions={{ openSample: actions.openSample }}
          kind={failure.kind}
        />
      );
    case "server-error":
      return (
        <BootCard
          icon={<TriangleAlert />}
          title={t("boot.serverErrorTitle")}
          body={t("boot.serverErrorBody")}
          detail={failure.message}
          actions={actions}
          kind={failure.kind}
        />
      );
    case "load-failed":
      return (
        <BootCard
          icon={<TriangleAlert />}
          title={t("boot.loadFailedTitle")}
          body={t("boot.loadFailedBody")}
          detail={failure.message}
          actions={actions}
          kind={failure.kind}
        />
      );
    case "app-failed":
      // The sample needs the same app code, so the only way on is a reload.
      return (
        <BootCard
          icon={<TriangleAlert />}
          title={t("boot.appFailedTitle")}
          body={t("boot.appFailedBody")}
          detail={failure.message}
          actions={{ retry: actions.retry }}
          retryLabel={t("boot.reload")}
          kind={failure.kind}
        />
      );
  }
}

function BootCard({
  icon,
  title,
  body,
  detail,
  actions,
  retryLabel = t("boot.retry"),
  kind,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  detail?: string;
  /** Without `retry` (a link that cannot work), the sample is the way on; without either, nothing. */
  actions: Partial<BootActions>;
  retryLabel?: string;
  kind: string;
}) {
  return (
    <div
      className="flex w-full max-w-100 flex-col gap-4 surface-card bg-surface-1 p-5 shadow-popover"
      role="alert"
      data-handle={`boot:${kind}`}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-15 font-semibold text-balance">{title}</h1>
          <p className="text-13 text-pretty text-muted-foreground">{body}</p>
          {detail !== undefined && (
            <p className="mt-1 font-mono text-11 break-words text-faint">{detail}</p>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        {actions.openSample && (
          <Button variant="ghost" onClick={actions.openSample} data-handle="boot:open-sample">
            {t("boot.openSample")}
          </Button>
        )}
        {actions.retry && (
          <Button variant="primary" onClick={actions.retry} data-handle="boot:retry">
            {retryLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

/** 14 px, currentColor, still under reduced motion (the text beside it carries the meaning). */
function Spinner({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={cx("size-3.5 shrink-0 motion-safe:animate-spin", className)}
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <path
        d="M14 8a6 6 0 0 0-6-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
