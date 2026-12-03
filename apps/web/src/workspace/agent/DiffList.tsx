import type { DiffRow } from "../../data/types.ts";

/** A semantic diff as object.field: before → after, one row per changed field. */
export function DiffList({ rows }: { rows: readonly DiffRow[] }) {
  return (
    <ul className="flex flex-col overflow-hidden rounded-control font-mono text-11 edge">
      {rows.map((d) => (
        <li
          key={`${d.object}.${d.field}`}
          className="grid grid-cols-[--spacing(40)_1fr] items-center hairline-b last:shadow-none"
        >
          <span
            className="truncate px-2 py-1 text-muted-foreground"
            title={`${d.object}.${d.field}`}
          >
            {d.object}.{d.field}
          </span>
          <span className="flex items-center gap-2 px-2 py-1">
            <span className="rounded-chip bg-danger-soft px-1 text-danger line-through decoration-danger/50">
              {d.before}
            </span>
            <span className="text-faint">→</span>
            <span className="rounded-chip bg-success/12 px-1 text-success">{d.after}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
