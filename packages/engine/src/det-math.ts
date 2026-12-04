import { DetMath } from "@torvel/contracts";

/** Runtime-independent `log`, `log1p`, `exp`; they live in contracts, the lowest core layer. */
export const { exp, log, log1p } = DetMath;
