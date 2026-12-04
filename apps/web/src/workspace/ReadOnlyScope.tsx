import { FieldScope, Icon } from "@torvel/ui";
import type { ReactNode } from "react";
import { t } from "../locales/t.ts";
import { useEditing } from "./commands.tsx";

/**
 * An editing surface (properties, palette) in viewer mode: one line saying why, then the controls
 * still shown but disabled. Editable, it renders its children unchanged.
 */
export function ReadOnlyScope({ handle, children }: { handle: string; children: ReactNode }) {
  const edits = useEditing();
  if (edits.ok) return children;
  return (
    <>
      <p
        className="flex items-start gap-1.5 px-3 pt-2.5 pb-1 text-12 leading-4 text-muted-foreground"
        data-handle={`${handle}:read-only`}
      >
        <Icon name="lock" size={12} className="mt-0.5 shrink-0 text-faint" />
        <span>{edits.reason}</span>
      </p>
      <FieldScope state={{ kind: "disabled", reason: t("viewer.fieldReason") }}>
        {children}
      </FieldScope>
    </>
  );
}
