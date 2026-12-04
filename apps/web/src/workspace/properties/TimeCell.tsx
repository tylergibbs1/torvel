import { Input } from "@torvel/ui";
import { useState } from "react";
import { parseCell } from "../../data/changeovers.ts";
import { trimmed } from "../../lib/format.ts";

/**
 * A compact number cell for tables. The draft commits on blur or Enter, so typing makes one
 * undo step; blank commits null. `accept` narrows what counts as valid (whole units, ...).
 */
export function TimeCell({
  label,
  value,
  placeholder,
  onCommit,
  onPaste = null,
  accept = () => true,
  handle,
  width = "w-14",
}: {
  label: string;
  value: number | null;
  placeholder: string;
  onCommit: (v: number | null) => void;
  /** Takes a multi-cell paste (tabs or line breaks); a single value is typed in as usual. */
  onPaste?: ((text: string) => void) | null;
  accept?: (v: number) => boolean;
  handle: string;
  width?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value === null ? "" : trimmed(value));
  const read = parseCell(text);
  const parsed = read === "invalid" || (read !== null && !accept(read)) ? "invalid" : read;
  const finish = () => {
    if (draft !== null && parsed !== "invalid" && parsed !== value) onCommit(parsed);
    setDraft(null);
  };
  return (
    <Input
      aria-label={label}
      aria-invalid={parsed === "invalid"}
      data-handle={handle}
      inputMode="decimal"
      frameClassName={`h-7 ${width}`}
      className="px-1.5 text-right tnum"
      placeholder={placeholder}
      value={text}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData("text/plain");
        if (onPaste === null || !/[\t\n]/.test(pasted)) return;
        e.preventDefault();
        setDraft(null);
        onPaste(pasted);
      }}
    />
  );
}
