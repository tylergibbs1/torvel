import { Component, type ErrorInfo, type ReactNode } from "react";
import { type BootActions, BootScreen } from "./BootScreen.tsx";

interface Props {
  readonly actions: BootActions;
  readonly children: ReactNode;
}

/**
 * The last line under the workspace: a render error that no panel contained shows the boot's
 * "could not open" card with the error and Retry, never an empty window.
 */
export class WorkspaceBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("The workspace failed to render", error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <BootScreen
        phase={{ kind: "failed", failure: { kind: "app-failed", message: error.message } }}
        address=""
        actions={this.props.actions}
      />
    );
  }
}
