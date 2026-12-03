import type { IssueCode, ValidationIssue } from "@unbuilt/contracts";
import type { z } from "zod";

export const error = (
  code: IssueCode,
  message: string,
  at: { objectId?: string; path?: (string | number)[] } = {},
): ValidationIssue => ({ severity: "error", code, message, ...at });

export const warning = (
  code: IssueCode,
  message: string,
  at: { objectId?: string; path?: (string | number)[] } = {},
): ValidationIssue => ({ severity: "warning", code, message, ...at });

const DISTRIBUTION_FIELDS = new Set([
  "interarrival",
  "processTime",
  "duration",
  "dwell",
  "timeBetweenFailures",
  "timeToRepair",
  "time",
]);

/** Maps schema errors to validation issues, classifying unit and distribution problems. */
export function schemaIssues(
  zodError: z.ZodError,
  prefix: (string | number)[] = [],
  objectIdAt?: (path: readonly PropertyKey[]) => string | undefined,
): ValidationIssue[] {
  return zodError.issues.map((i) => {
    const path = [...prefix, ...i.path.map((p) => (typeof p === "symbol" ? String(p) : p))];
    const last = path[path.length - 1];
    const code: IssueCode =
      last === "unit"
        ? "unit_mismatch"
        : path.some((p) => typeof p === "string" && DISTRIBUTION_FIELDS.has(p))
          ? "invalid_distribution"
          : "schema";
    const objectId = objectIdAt?.(i.path);
    return error(code, `${path.join(".") || "(root)"}: ${i.message}`, {
      path,
      ...(objectId === undefined ? {} : { objectId }),
    });
  });
}
