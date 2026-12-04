import type { NativeImage } from "electron";
import { z } from "zod";
import {
  DOCUMENT_STATUSES,
  type DocumentState,
  type LeaveReason,
  recoverPromptText,
  UNSAVED_CHOICES,
  unsavedPromptText,
} from "../../web/src/workspace/document-status.ts";

export const LeaveReasonArg = z.enum(["close", "switch"]) satisfies z.ZodType<LeaveReason>;

/** The recent list the window reports for File ▸ Open Recent. */
export const RecentListArg = z
  .array(
    z
      .object({ path: z.string().min(1).max(4096), name: z.string().max(200), exists: z.boolean() })
      .strict(),
  )
  .max(20);

/** The renderer's report of the open project, parsed at the IPC boundary. */
export const DocumentStateArg = z
  .object({
    status: z.enum(DOCUMENT_STATUSES),
    name: z.string().max(200),
    hasFolder: z.boolean(),
  })
  .strict() satisfies z.ZodType<DocumentState>;

/**
 * The native message box for unsaved work: Save first and default, Cancel on Escape, with
 * Torvel's icon (a dialog without one shows the Electron runtime's badge in development).
 */
export function unsavedPrompt(state: DocumentState, reason: LeaveReason, icon: NativeImage) {
  return {
    ...unsavedPromptText(state, reason),
    type: "warning" as const,
    icon,
    choices: UNSAVED_CHOICES,
    defaultId: 0,
    cancelId: 2,
  };
}

/** Opening a folder with a newer crash-recovery copy: open the copy (default) or as saved. */
export function recoverPrompt(name: string, savedAt: string, icon: NativeImage) {
  return {
    ...recoverPromptText(name, savedAt),
    type: "question" as const,
    icon,
    defaultId: 0,
    cancelId: 1,
  };
}
