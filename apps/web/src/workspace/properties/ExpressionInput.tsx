import { cx, Input, useFieldControl } from "@torvel/ui";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  applyCompletion,
  type Completion,
  completionAt,
  type TextRead,
  type Vocabulary,
} from "../../data/expression.ts";
import { t } from "../../locales/t.ts";

/** A parser message's first clause for the helper line; the whole message is its tooltip. */
function shortError(message: string): { message: string } | { message: string; detail: string } {
  const cut = message.search(/\.\s/);
  return cut < 0 ? { message } : { message: message.slice(0, cut), detail: message };
}

export interface ExpressionInputProps {
  label: string;
  /** The committed text. */
  value: string;
  /** How the text reads now: fine (with an optional derived note), or why not and where. */
  read: (text: string) => TextRead & { readonly derived?: string };
  /** The names completion offers. */
  vocabulary: Vocabulary;
  /** Called with text that reads fine and differs from `value`. */
  onCommit: (text: string) => void;
  unitSelect?: ReactNode;
  handle?: string;
  placeholder?: string;
  /**
   * `own`: this input is the Field's control and always reports to its helper line. `shared`:
   * one of several inputs in a Field (an Assign's rows); only the one being edited reports.
   */
  messages?: "own" | "shared";
  className?: string;
}

/**
 * An expression typed as text, read live by the model's parser and checker. An invalid draft
 * keeps its reason in the helper line and never reaches the model; Enter or leaving the field
 * commits a valid one, Escape closes the suggestions and then restores the stored text. Names
 * the field can read are offered at the caret (a WAI-ARIA combobox with a list popup).
 */
export function ExpressionInput({
  label,
  value,
  read,
  vocabulary,
  onCommit,
  unitSelect,
  handle,
  placeholder,
  messages = "own",
  className,
}: ExpressionInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const moveCaret = useRef<number | null>(null);
  const listId = useId();
  const text = draft ?? value;
  // A field nobody has typed in yet (a condition just switched on) waits for its text, with its
  // placeholder as the example; it is not an error until someone types.
  const untouched = draft === null && value === "";
  const result: ReturnType<typeof read> = untouched ? { ok: true } : read(text);
  const report = useFieldControl()?.report;
  const completion: Completion | null =
    caret === null || dismissed ? null : completionAt(text, caret, vocabulary);
  const open = completion !== null;

  const editing = draft !== null;
  useEffect(() => {
    if (messages === "shared" && !editing) return;
    if (!result.ok) report?.({ kind: "invalid", ...shortError(result.message) });
    else
      report?.({
        kind: draft !== null && draft !== value ? "draft" : "idle",
        ...(result.derived === undefined ? {} : { derived: result.derived }),
      });
  });
  useEffect(() => {
    if (messages === "shared" && !editing) return undefined;
    return () => report?.({ kind: "idle" });
  }, [messages, editing, report]);
  useLayoutEffect(() => {
    if (moveCaret.current === null) return;
    input.current?.setSelectionRange(moveCaret.current, moveCaret.current);
    moveCaret.current = null;
  });

  const commit = () => {
    if (draft === null) return;
    if (!result.ok) return;
    if (draft !== value) onCommit(draft.trim());
    setDraft(null);
  };
  const pick = (c: Completion, index: number) => {
    const item = c.items[index];
    if (item === undefined) return;
    const next = applyCompletion(text, c, item);
    setDraft(next.text);
    setCaret(next.caret);
    setActive(0);
    moveCaret.current = next.caret;
  };
  const track = (el: HTMLInputElement) => {
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  };

  return (
    <div className={cx("relative min-w-0", className)}>
      <Input
        ref={input}
        mono
        role="combobox"
        aria-label={label}
        aria-invalid={!result.ok}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        data-handle={handle}
        value={text}
        unitSelect={unitSelect}
        onChange={(e) => {
          setDraft(e.target.value);
          setDismissed(false);
          setActive(0);
          track(e.currentTarget);
        }}
        onSelect={(e) => track(e.currentTarget)}
        onFocus={(e) => track(e.currentTarget)}
        onBlur={() => {
          setCaret(null);
          commit();
        }}
        onKeyDown={(e) => {
          if (open && completion) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const n = completion.items.length;
              setActive((a) => (a + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              pick(completion, Math.min(active, completion.items.length - 1));
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDismissed(true);
              return;
            }
          }
          if (e.key === "Enter") {
            if (!result.ok) {
              moveCaret.current = result.offset;
              input.current?.setSelectionRange(result.offset, result.offset);
            }
            commit();
          }
          if (e.key === "Escape" && draft !== null) {
            e.stopPropagation();
            setDraft(null);
          }
        }}
      />
      {open && completion && (
        <div
          id={listId}
          role="listbox"
          aria-label={t("expr.suggestions")}
          className="absolute inset-x-0 top-8 z-50 flex flex-col rounded-md bg-popover p-1 text-popover-foreground shadow-float"
        >
          {completion.items.map((item, i) => (
            <div
              key={`${item.kind}:${item.name}`}
              id={`${listId}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              className={cx(
                "flex h-6 cursor-default items-center justify-between gap-4 rounded-sm px-2 font-mono text-12",
                i === active ? "bg-raised text-foreground" : "text-muted-foreground",
              )}
              onPointerMove={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(completion, i);
              }}
            >
              <span className="truncate text-foreground">{item.name}</span>
              <span className="shrink-0 font-sans text-11 text-faint">
                {t(`expr.kind.${item.kind}`)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
