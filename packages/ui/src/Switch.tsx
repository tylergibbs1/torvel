import { Switch as ShadSwitch } from "#components/switch";
import { useScopeReason } from "./edit-scope.ts";

/** shadcn Switch with a boolean callback. */
export function Switch({
  checked,
  onCheckedChange,
  className,
  disabled,
  ...aria
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "data-handle"?: string;
  id?: string;
}) {
  const scoped = useScopeReason();
  return (
    <ShadSwitch
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      disabled={disabled ?? scoped !== null}
      {...(className ? { className } : {})}
      {...aria}
    />
  );
}
