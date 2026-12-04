import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";
import type { SemanticDiff } from "./diff.ts";

export interface HistoryStep {
  readonly id: number;
  /** Model revision this step produced. */
  readonly revision: number;
  readonly command: string;
  readonly actor: string;
  readonly at: string;
  readonly summary: string;
  readonly diff: SemanticDiff;
  readonly before: ProjectFiles;
  readonly after: ProjectFiles;
}

export const HistoryStepView = z
  .object({
    id: z.number().int(),
    /** Model revision the step produced: what history.revert takes. */
    revision: z.number().int(),
    command: z.string(),
    actor: z.string(),
    at: z.string(),
    summary: z.string(),
  })
  .strict();

/**
 * Undo/redo stacks of whole-document snapshots. Documents are immutable, so a
 * snapshot is a reference and undo restores the exact prior semantic model.
 */
export class History {
  private undoStack: HistoryStep[] = [];
  private redoStack: HistoryStep[] = [];
  private readonly limit: number;

  constructor(limit = 200) {
    this.limit = limit;
  }

  push(step: HistoryStep): void {
    this.undoStack.push(step);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** The step `undo()` or `redo()` would move, without moving it. */
  peek(direction: "undo" | "redo"): HistoryStep | null {
    const stack = direction === "undo" ? this.undoStack : this.redoStack;
    return stack.at(-1) ?? null;
  }

  /** Moves the latest step to the redo stack and returns it. */
  undo(): HistoryStep | null {
    const step = this.undoStack.pop() ?? null;
    if (step) this.redoStack.push(step);
    return step;
  }

  redo(): HistoryStep | null {
    const step = this.redoStack.pop() ?? null;
    if (step) this.undoStack.push(step);
    return step;
  }

  /** The undoable step that produced `revision`, or null when it is no longer in history. */
  stepAt(revision: number): HistoryStep | null {
    return this.undoStack.find((s) => s.revision === revision) ?? null;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  view() {
    const v = (s: HistoryStep) => ({
      id: s.id,
      revision: s.revision,
      command: s.command,
      actor: s.actor,
      at: s.at,
      summary: s.summary,
    });
    return { undo: this.undoStack.map(v).reverse(), redo: this.redoStack.map(v).reverse() };
  }
}
