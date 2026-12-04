import { Button, Dialog, DialogClose } from "@torvel/ui";
import type { ComponentProps, ReactNode } from "react";
import { t } from "../locales/t.ts";

/**
 * The kit Dialog with the app's Close button after any footer actions. The kit owns the fitting
 * (viewport cap, fixed header and footer, scrolling body).
 */
export function FittedDialog({
  footer,
  ...props
}: Omit<ComponentProps<typeof Dialog>, "placement" | "footer"> & { footer?: ReactNode }) {
  return (
    <Dialog
      {...props}
      footer={
        <>
          {footer}
          <DialogClose render={<Button variant="secondary" size="md" />}>
            {t("dialog.close")}
          </DialogClose>
        </>
      }
    />
  );
}
