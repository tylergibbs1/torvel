import type { ReactNode } from "react";
import { toast as sonner } from "sonner";
import { Toaster } from "#components/sonner";
import { Button } from "./Button.tsx";

/** Mounts shadcn's Sonner toaster once, themed to match the app. */
export function ToastProvider({
  children,
  theme = "dark",
  offset = { bottom: 52, right: 16 },
}: {
  children: ReactNode;
  theme?: "dark" | "light";
  /** Distance from the window's bottom-right corner, so toasts clear docked panels. */
  offset?: { readonly bottom: number; readonly right: number };
}) {
  return (
    <>
      {children}
      {/* Lifted above the status strip, so its approval count and connection stay visible. */}
      <Toaster
        theme={theme}
        position="bottom-right"
        offset={offset}
        visibleToasts={3}
        duration={4000}
      />
    </>
  );
}

/** A next step offered in a toast. Choosing one dismisses the toast. */
export interface ToastAction {
  readonly label: string;
  readonly onSelect: () => void;
  readonly handle?: string;
}

export interface ToastOptions {
  readonly title: string;
  readonly description?: string;
  /** At most three next steps, first is the primary one. */
  readonly actions?:
    | readonly [ToastAction]
    | readonly [ToastAction, ToastAction]
    | readonly [ToastAction, ToastAction, ToastAction];
  /** Stays until dismissed or acted on, for anything that needs a decision. */
  readonly persistent?: boolean;
  /**
   * Waiting on the user (an approval): a dashed outline, the same mark pending changes carry
   * elsewhere, and it stays until decided.
   */
  readonly pending?: boolean;
  /** A small tag after the title, such as a scope chip. */
  readonly meta?: ReactNode;
  /** Showing a toast with the same id again replaces it. */
  readonly id?: string;
}

/** Returns a function that shows a toast and returns a function that dismisses it. */
export function useToast() {
  return showToast;
}

export function showToast(toast: ToastOptions): () => void {
  const id = toast.id ?? `toast-${Math.random().toString(36).slice(2)}`;
  const actions = toast.actions ?? [];
  const body =
    actions.length === 0 ? (
      toast.description
    ) : (
      <span className="flex flex-col gap-2">
        {toast.description !== undefined && <span>{toast.description}</span>}
        <span className="flex flex-wrap gap-1.5">
          {actions.map((a, i) => (
            <Button
              key={a.label}
              size="sm"
              variant={i === 0 ? "primary" : i === 1 ? "secondary" : "ghost"}
              data-handle={a.handle}
              onClick={() => {
                sonner.dismiss(id);
                a.onSelect();
              }}
            >
              {a.label}
            </Button>
          ))}
        </span>
      </span>
    );
  const title =
    toast.meta === undefined ? (
      toast.title
    ) : (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{toast.title}</span>
        {toast.meta}
      </span>
    );
  sonner(title, {
    id,
    ...(body === undefined ? {} : { description: body }),
    ...(toast.persistent || toast.pending ? { duration: Number.POSITIVE_INFINITY } : {}),
    ...(toast.pending
      ? { className: "outline-1! outline-dashed! outline-line-strong! -outline-offset-1!" }
      : {}),
  });
  return () => sonner.dismiss(id);
}
