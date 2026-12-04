import { cx } from "./cx.ts";

/** One object a change touches, named as the user names it ("Assembly"), not by its id. */
export type ChangedObject =
  | {
      readonly key: string;
      readonly name: string;
      readonly change: "changed";
      /** Each changed field in the user's words: "Servers", "2", "3". */
      readonly fields: readonly {
        readonly field: string;
        readonly before: string;
        readonly after: string;
      }[];
    }
  | {
      readonly key: string;
      readonly name: string;
      readonly change: "added" | "removed";
      /**
       * What the item holds, so a new scenario reads "Assembly · Servers 2 → 3", not just its
       * name. `before` is null for a plain value ("Servers 3").
       */
      readonly contents?: readonly {
        readonly field: string;
        readonly before: string | null;
        readonly after: string;
      }[];
    };

export interface ChangeDiffLabels {
  /** Read between before and after, where the arrow is hidden from screen readers: "to". */
  readonly to: string;
  readonly added: string;
  readonly removed: string;
  /** "3 more", for rows left out to keep the diff one glance tall. */
  readonly more?: string;
}

/**
 * A proposed or applied change as a semantic diff. A changed field is one quiet line, "Assembly ·
 * Servers 2 → 3", with no colour: one number does not earn a bar. Only a whole object coming or
 * going gets a gutter, and its sign and word say it too, so colour never carries it alone
 * (DESIGN.md "Agent experience"). shadcn has no diff; this is a list of text rows.
 */
export function ChangeDiff({
  objects,
  labels,
  handle,
  className,
}: {
  objects: readonly ChangedObject[];
  labels: ChangeDiffLabels;
  handle?: string;
  className?: string;
}) {
  return (
    <ul
      className={cx("flex min-w-0 flex-col gap-1 text-12", className)}
      data-slot="change-diff"
      data-handle={handle}
    >
      {objects.map((o) =>
        o.change === "changed" ? (
          <li key={o.key} className="flex min-w-0 flex-col" data-diff-object={o.key}>
            {o.fields.map((f, i) => (
              <span key={f.field} className="flex min-w-0 items-baseline gap-1.5">
                <span className={i === 0 ? "shrink-0 font-medium text-fg" : "sr-only"}>
                  {o.name}
                </span>
                {i === 0 && (
                  <span aria-hidden className="text-faint">
                    ·
                  </span>
                )}
                <span
                  className={cx("shrink-0 text-muted-foreground", i > 0 && "ps-3")}
                  data-field={f.field}
                >
                  {f.field}
                </span>
                <span className="min-w-0 truncate tnum" title={`${f.before} → ${f.after}`}>
                  <span className="text-muted-foreground">{f.before}</span>
                  <span aria-hidden className="px-1 text-faint">
                    →
                  </span>
                  <span className="sr-only">{labels.to}</span>
                  <span className="text-fg">{f.after}</span>
                </span>
              </span>
            ))}
          </li>
        ) : (
          <li
            key={o.key}
            data-diff={o.change}
            data-diff-object={o.key}
            className="flex min-w-0 gap-1.5"
          >
            {/* The gutter is a filled bar in the state colour, not a border: borders stay neutral. */}
            <span
              aria-hidden
              data-gutter={o.change}
              className={cx(
                "w-0.5 shrink-0 self-stretch rounded-full",
                o.change === "added" ? "bg-success" : "bg-danger",
              )}
            />
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className={cx(
                    "select-none",
                    o.change === "added" ? "text-success" : "text-danger",
                  )}
                >
                  {o.change === "added" ? "+" : "−"}
                </span>
                <span className="min-w-0 truncate font-medium text-fg" title={o.name}>
                  {o.name}
                </span>
                <span className="shrink-0 text-faint">
                  {o.change === "added" ? labels.added : labels.removed}
                </span>
              </span>
              {o.contents?.map((f) => (
                <span
                  key={f.field}
                  className="flex min-w-0 items-baseline gap-1.5 ps-3"
                  data-field={f.field}
                >
                  <span className="shrink-0 text-muted-foreground">{f.field}</span>
                  <span className="min-w-0 truncate tnum">
                    {f.before !== null && (
                      <>
                        <span className="text-muted-foreground">{f.before}</span>
                        <span aria-hidden className="px-1 text-faint">
                          →
                        </span>
                        <span className="sr-only">{labels.to}</span>
                      </>
                    )}
                    <span className="text-fg">{f.after}</span>
                  </span>
                </span>
              ))}
            </span>
          </li>
        ),
      )}
      {labels.more !== undefined && <li className="text-faint">{labels.more}</li>}
    </ul>
  );
}
