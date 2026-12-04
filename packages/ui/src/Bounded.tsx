import { type ReactNode, useState } from "react";
import { NumberInput } from "./Input.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";

/** A value that is either unlimited or capped at a number. The only shape a limit can take. */
export type Bounded = { kind: "unbounded" } | { kind: "finite"; value: number };

/**
 * "Unlimited | Limit" as one typed choice. Limit reveals one number directly below with the last
 * limit the user had; Unlimited shows nothing more, so the word is the whole encoding.
 */
export function BoundedInput({
  value,
  onChange,
  labels,
  min = 0,
  unit,
  defaultLimit = 10,
  "aria-label": label,
  "data-handle": handle,
}: {
  value: Bounded;
  onChange: (value: Bounded) => void;
  labels: { unlimited: string; limit: string };
  min?: number;
  unit?: ReactNode;
  /** The limit offered the first time Limit is chosen. */
  defaultLimit?: number;
  "aria-label": string;
  "data-handle"?: string;
}) {
  const [last, setLast] = useState(value.kind === "finite" ? value.value : defaultLimit);
  const [focusLimit, setFocusLimit] = useState(false);
  return (
    <div className="flex flex-col gap-1" data-handle={handle} data-slot="bounded">
      <SegmentedControl<Bounded["kind"]>
        aria-label={label}
        fill
        value={value.kind}
        onValueChange={(kind) => {
          if (kind === value.kind) return;
          setFocusLimit(kind === "finite");
          onChange(kind === "finite" ? { kind, value: last } : { kind });
        }}
        options={[
          { value: "unbounded", label: labels.unlimited },
          { value: "finite", label: labels.limit },
        ]}
      />
      {value.kind === "finite" && (
        <NumberInput
          aria-label={labels.limit}
          {...(handle ? { "data-handle": `${handle}:limit` } : {})}
          value={value.value}
          min={min}
          integer
          autoFocus={focusLimit}
          {...(unit !== undefined ? { unit } : {})}
          onChange={(v) => {
            setLast(v);
            onChange({ kind: "finite", value: v });
          }}
        />
      )}
    </div>
  );
}
