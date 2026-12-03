import type { ReactNode } from "react";
import { Kbd as ShadKbd } from "#components/kbd";
import { cx } from "./cx.ts";

/** shadcn Kbd at Unbuilt's dense size. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ShadKbd className={cx("h-4.5 min-w-4.5 rounded-sm bg-surface-3 text-11 tnum", className)}>
      {children}
    </ShadKbd>
  );
}

/** Renders a shortcut like "Mod+Shift+Z" as separate keys, using ⌘ on Apple platforms. */
export function Shortcut({ keys, className }: { keys: string; className?: string }) {
  const parts = keys.split("+").map(formatKey);
  return (
    <span
      className={cx("inline-flex items-center gap-0.5", className)}
      role="img"
      aria-label={keys}
    >
      {parts.map((p) => (
        <Kbd key={p}>{p}</Kbd>
      ))}
    </span>
  );
}

const isApple =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function formatKey(key: string): string {
  switch (key) {
    case "Mod":
      return isApple ? "⌘" : "Ctrl";
    case "Shift":
      return "⇧";
    case "Alt":
      return isApple ? "⌥" : "Alt";
    case "Enter":
      return "↵";
    case "Backspace":
      return "⌫";
    case "Delete":
      return "Del";
    case "Escape":
      return "Esc";
    default:
      return key;
  }
}
