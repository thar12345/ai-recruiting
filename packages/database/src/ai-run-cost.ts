import type { AiRunCost } from "@provena/domain";

/** The two door arguments that record a priced cost on an `ai_runs` row. */
export type AiRunCostArguments = Readonly<{
  costMicroUsd: number | null;
  status: AiRunCost["status"];
}>;

const maximumCostMicroUsd = 1_000_000_000_000;

/**
 * The door arguments for a cost, or null when the cost is not one a door may
 * record: an unknown status, an amount on a run that is not calculated, or a
 * calculated run with no amount or one outside the door's bounds.
 */
export function aiRunCostArguments(cost: AiRunCost): AiRunCostArguments | null {
  if (cost.status === "calculated") {
    return Number.isSafeInteger(cost.costMicroUsd) &&
      cost.costMicroUsd >= 0 &&
      cost.costMicroUsd <= maximumCostMicroUsd
      ? Object.freeze({ costMicroUsd: cost.costMicroUsd, status: "calculated" })
      : null;
  }
  return cost.status === "unpriced" || cost.status === "unknown"
    ? Object.freeze({ costMicroUsd: null, status: cost.status })
    : null;
}
