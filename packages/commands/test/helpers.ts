import type { ErrorInfo } from "@unbuilt/contracts";
import { expect } from "vitest";
import {
  type Actor,
  createSession,
  type Session,
  type SessionEvent,
  type SessionOptions,
} from "../src/index.ts";

export const GUI: Actor = { kind: "gui" };
export const AGENT: Actor = { kind: "mcp", client: "test-agent" };

export function session(options: Omit<SessionOptions, "registry"> = {}): Session {
  return createSession(options);
}

/** Dispatches and returns the output, failing the test on an error result. */
export async function ok<T = Record<string, unknown>>(
  s: Session,
  name: string,
  input: unknown = {},
  actor: Actor = GUI,
): Promise<T> {
  const r = await s.dispatch(name, input, actor);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code}: ${r.error.message}`);
  return r.output as T;
}

/** Dispatches and returns the error, failing the test if it succeeded. */
export async function err(
  s: Session,
  name: string,
  input: unknown = {},
  actor: Actor = GUI,
): Promise<ErrorInfo> {
  const r = await s.dispatch(name, input, actor);
  expect(r.ok, `${name} should fail`).toBe(false);
  if (r.ok) throw new Error("unreachable");
  return r.error;
}

/** Resolves with the next session event of `type` (await state changes instead of sleeping). */
export function nextEvent<T extends SessionEvent["type"]>(
  s: Session,
  type: T,
): Promise<Extract<SessionEvent, { type: T }>> {
  return new Promise((resolve) => {
    const off = s.events.on((e) => {
      if (e.type === type) {
        off();
        resolve(e as Extract<SessionEvent, { type: T }>);
      }
    });
  });
}
