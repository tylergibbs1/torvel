import { Button } from "@unbuilt/ui";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../locales/t.ts";

interface Props {
  /** Names the panel in `data-handle` and in the console report. */
  readonly name: string;
  /** A change (another tab, a new revision) clears a caught error and renders again. */
  readonly resetKey?: unknown;
  readonly children: ReactNode;
}

interface State {
  readonly error: Error | null;
  readonly resetKey: unknown;
}

/**
 * Contains a render error to one workspace tab or panel: the panel shows what went wrong and
 * a Try again action, and the rest of the workspace keeps working.
 */
export class PanelBoundary extends Component<Props, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`Panel "${this.props.name}" failed`, error, info.componentStack);
  }

  readonly reset = (): void => this.setState({ error: null });

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return <PanelError name={this.props.name} error={error} onRetry={this.reset} />;
  }
}

export function PanelError({
  name,
  error,
  onRetry,
}: {
  name: string;
  error: Error;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      data-handle={`panel:error:${name}`}
      className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <p className="text-13 font-medium text-fg">{t("panel.crashed")}</p>
      <p className="max-w-96 text-12 text-muted-foreground">{t("panel.crashedDetail")}</p>
      <p className="max-w-96 truncate font-mono text-11 text-faint" title={error.message}>
        {error.message}
      </p>
      <Button size="sm" data-handle={`panel:retry:${name}`} onClick={onRetry}>
        {t("panel.retry")}
      </Button>
    </div>
  );
}
