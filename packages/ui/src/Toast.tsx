import type { ReactNode } from "react";
import { toast as sonner } from "sonner";
import { Toaster } from "#components/sonner";
import { Button } from "./Button.tsx";

/** Mounts shadcn's Sonner toaster once, themed to match the app. */
export function ToastProvider({
  children,
  theme = "dark",
}: {
  children: ReactNode;
  theme?: "dark" | "light";
}) {
  return (
    <>
      {children}
      <Toaster theme={theme} position="bottom-right" visibleToasts={3} duration={4000} />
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
              variant={i === 0 ? "primary" : "secondary"}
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
  sonner(toast.title, {
    id,
    ...(body === undefined ? {} : { description: body }),
    ...(toast.persistent ? { duration: Number.POSITIVE_INFINITY } : {}),
  });
  return () => sonner.dismiss(id);
}
