import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "./cx.ts";

export interface TreeNode {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Right-aligned secondary content that matters at a glance (count, live state). */
  meta?: ReactNode;
  /** Right-aligned detail shown only on hover, focus or selection (kind label). */
  hint?: ReactNode;
  children?: readonly TreeNode[];
  /** Group nodes toggle on click instead of selecting. */
  selectable?: boolean;
}

interface FlatRow {
  node: TreeNode;
  depth: number;
  parentId: string | null;
  expandable: boolean;
}

function flatten(nodes: readonly TreeNode[], expanded: ReadonlySet<string>): FlatRow[] {
  const rows: FlatRow[] = [];
  const walk = (list: readonly TreeNode[], depth: number, parentId: string | null) => {
    for (const node of list) {
      const expandable = (node.children?.length ?? 0) > 0;
      rows.push({ node, depth, parentId, expandable });
      if (expandable && expanded.has(node.id) && node.children)
        walk(node.children, depth + 1, node.id);
    }
  };
  walk(nodes, 0, null);
  return rows;
}

export interface TreeProps {
  nodes: readonly TreeNode[];
  selectedIds: ReadonlySet<string>;
  onSelect: (id: string, event: { additive: boolean }) => void;
  onActivate?: (id: string) => void;
  defaultExpanded?: readonly string[];
  "aria-label": string;
  className?: string;
}

/** WAI-ARIA tree with roving focus: ↑/↓ move, →/← expand/collapse, Enter activates. */
export function Tree({
  nodes,
  selectedIds,
  onSelect,
  onActivate,
  defaultExpanded = [],
  className,
  ...aria
}: TreeProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(defaultExpanded));
  const [focusId, setFocusId] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const rows = useMemo(() => flatten(nodes, expanded), [nodes, expanded]);
  const activeId =
    focusId && rows.some((r) => r.node.id === focusId) ? focusId : (rows[0]?.node.id ?? null);

  function toggle(id: string, open?: boolean) {
    setExpanded((prev) => {
      const next = new Set(prev);
      const shouldOpen = open ?? !next.has(id);
      if (shouldOpen) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function focusRow(id: string) {
    setFocusId(id);
    refs.current.get(id)?.focus();
  }

  function onKeyDown(e: KeyboardEvent, row: FlatRow, index: number) {
    const id = row.node.id;
    switch (e.key) {
      case "ArrowDown": {
        const next = rows[index + 1];
        if (next) focusRow(next.node.id);
        break;
      }
      case "ArrowUp": {
        const prev = rows[index - 1];
        if (prev) focusRow(prev.node.id);
        break;
      }
      case "ArrowRight":
        if (row.expandable && !expanded.has(id)) toggle(id, true);
        else if (row.expandable) {
          const child = rows[index + 1];
          if (child) focusRow(child.node.id);
        }
        break;
      case "ArrowLeft":
        if (row.expandable && expanded.has(id)) toggle(id, false);
        else if (row.parentId) focusRow(row.parentId);
        break;
      case "Home": {
        const first = rows[0];
        if (first) focusRow(first.node.id);
        break;
      }
      case "End": {
        const last = rows[rows.length - 1];
        if (last) focusRow(last.node.id);
        break;
      }
      case "Enter":
      case " ":
        if (row.node.selectable === false) toggle(id);
        else {
          onSelect(id, { additive: e.metaKey || e.ctrlKey || e.shiftKey });
          if (e.key === "Enter") onActivate?.(id);
        }
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  function onClick(e: MouseEvent, row: FlatRow) {
    setFocusId(row.node.id);
    if (row.node.selectable === false) toggle(row.node.id);
    else onSelect(row.node.id, { additive: e.metaKey || e.ctrlKey || e.shiftKey });
  }

  return (
    <div
      role="tree"
      aria-label={aria["aria-label"]}
      className={cx("flex flex-col py-1", className)}
    >
      {rows.map((row, index) => {
        const { node, depth, expandable } = row;
        const isOpen = expanded.has(node.id);
        const selected = selectedIds.has(node.id);
        return (
          <div
            key={node.id}
            ref={(el) => {
              if (el) refs.current.set(node.id, el);
              else refs.current.delete(node.id);
            }}
            role="treeitem"
            data-handle={`tree:${node.id}`}
            aria-level={depth + 1}
            aria-expanded={expandable ? isOpen : undefined}
            aria-selected={node.selectable === false ? undefined : selected}
            tabIndex={node.id === activeId ? 0 : -1}
            onKeyDown={(e) => onKeyDown(e, row, index)}
            onClick={(e) => onClick(e, row)}
            onDoubleClick={() => onActivate?.(node.id)}
            className={cx(
              "group relative mx-1.5 flex h-7 cursor-default items-center gap-1.5 rounded-sm pr-2 text-13 select-none transition-colors duration-150 focus-ring-inset",
              selected
                ? "bg-accent-soft text-fg"
                : "text-muted-foreground hover:bg-hover hover:text-fg",
            )}
            style={{ paddingLeft: 4 + depth * 12 }}
          >
            <span className="flex size-4 shrink-0 items-center justify-center text-faint">
              {expandable && (
                <svg
                  viewBox="0 0 12 12"
                  aria-hidden
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(node.id);
                  }}
                  className={cx(
                    "size-3 transition-transform duration-150 ease-out",
                    isOpen && "rotate-90",
                  )}
                >
                  <path
                    d="M4.5 3 7.5 6l-3 3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </span>
            {node.icon && (
              <span
                className={cx(
                  "flex shrink-0 [&_svg]:size-4",
                  selected ? "text-accent-ink" : "text-faint group-hover:text-muted-foreground",
                )}
              >
                {node.icon}
              </span>
            )}
            <span
              className={cx("min-w-0 flex-1 truncate", depth === 0 && "font-medium text-fg")}
              title={node.label}
            >
              {node.label}
            </span>
            {node.hint && (
              <span
                className={cx(
                  "shrink-0 text-11 text-faint transition-opacity duration-150",
                  selected
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
                )}
              >
                {node.hint}
              </span>
            )}
            {node.meta && (
              <span className="flex shrink-0 items-center gap-1.5 text-11 text-faint tnum">
                {node.meta}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
