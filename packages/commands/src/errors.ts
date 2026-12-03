import { type ErrorCode, type ErrorInfo, UnbuiltError } from "@unbuilt/contracts";
import type { z } from "zod";

export function fail(code: ErrorCode, message: string): never {
  throw new UnbuiltError(code, message);
}

export function invalidInput(zodError: z.ZodError, what: string): UnbuiltError {
  return new UnbuiltError(
    "invalid_input",
    `Invalid input for ${what}: ${zodError.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ")}`,
    zodError.issues.map((i) => ({
      severity: "error" as const,
      code: "schema" as const,
      message: `${i.path.join(".") || "(root)"}: ${i.message}`,
      path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
    })),
  );
}

/** Any thrown value as wire error info; unknown failures become `internal`. */
export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof UnbuiltError) return err.toInfo();
  const message = err instanceof Error ? err.message : String(err);
  return { code: "internal", message: `Internal error: ${message}` };
}
