import { UnbuiltError } from "@unbuilt/contracts";
import { z } from "zod";
import { SemanticDiff } from "./diff.ts";
import { Scope } from "./scope.ts";

export const PendingApproval = z
  .object({
    id: z.string(),
    actor: z.string(),
    command: z.string(),
    scope: Scope,
    input: z.string(),
    /** Preview of the model change, when the command can compute one. */
    diff: SemanticDiff.nullable(),
    createdAt: z.string(),
  })
  .strict();
export type PendingApproval = z.infer<typeof PendingApproval>;

export type ApprovalDecision = "accepted" | "rejected" | "expired";

interface Waiting {
  readonly approval: PendingApproval;
  readonly settle: (decision: ApprovalDecision, reason?: string) => void;
}

/** Calls parked until the GUI accepts or rejects them, or they time out. */
export class Approvals {
  private readonly waiting = new Map<string, Waiting>();
  private next = 0;
  private readonly timeoutMs: number;
  private readonly onResolved: (id: string, decision: ApprovalDecision) => void;

  constructor(timeoutMs: number, onResolved: (id: string, decision: ApprovalDecision) => void) {
    this.timeoutMs = timeoutMs;
    this.onResolved = onResolved;
  }

  /** Resolves when accepted; rejects with `approval_rejected` / `approval_timeout` otherwise. */
  request(approval: Omit<PendingApproval, "id">): {
    approval: PendingApproval;
    decided: Promise<void>;
  } {
    const full = { ...approval, id: `approval_${++this.next}` };
    const decided = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => settle("expired"), this.timeoutMs);
      const settle = (decision: ApprovalDecision, reason?: string) => {
        clearTimeout(timer);
        this.waiting.delete(full.id);
        this.onResolved(full.id, decision);
        if (decision === "accepted") resolve();
        else if (decision === "expired") {
          reject(new UnbuiltError("approval_timeout", `${full.command} was not approved in time`));
        } else {
          reject(
            new UnbuiltError(
              "approval_rejected",
              `The user rejected ${full.command}${reason ? `: ${reason}` : ""}`,
            ),
          );
        }
      };
      this.waiting.set(full.id, { approval: full, settle });
    });
    return { approval: full, decided };
  }

  decide(id: string, decision: "accepted" | "rejected", reason?: string): PendingApproval {
    const w = this.waiting.get(id);
    if (!w) throw new UnbuiltError("not_found", `No pending approval ${id}`);
    w.settle(decision, reason);
    return w.approval;
  }

  list(): PendingApproval[] {
    return [...this.waiting.values()].map((w) => w.approval);
  }

  expireAll(): void {
    for (const w of [...this.waiting.values()]) w.settle("expired");
  }
}
