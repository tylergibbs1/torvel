import { Switch as ShadSwitch } from "#components/switch";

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
  return (
    <ShadSwitch
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      disabled={disabled ?? false}
      {...(className ? { className } : {})}
      {...aria}
    />
  );
}
