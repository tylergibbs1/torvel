import { cx } from "./cx.ts";

/**
 * A label that changes with state ("Run", "Pause", "Resume"): every one is laid out in the same
 * grid cell and only `show` is visible, so the slot is as wide as the widest in any locale and
 * neither clips nor moves when the label swaps. Pick the shown one by key; there is no other way
 * to put text in it.
 */
export function SwapLabel<K extends string>({
  labels,
  show,
  className,
}: {
  labels: Readonly<Record<K, string>>;
  show: NoInfer<K>;
  className?: string;
}) {
  return (
    <span data-slot="swap-label" className={cx("inline-grid", className)}>
      {(Object.entries(labels) as [K, string][]).map(([key, text]) => (
        <span
          key={key}
          data-swap-label={key}
          aria-hidden={key === show ? undefined : true}
          className={cx("col-start-1 row-start-1", key !== show && "invisible")}
        >
          {text}
        </span>
      ))}
    </span>
  );
}
