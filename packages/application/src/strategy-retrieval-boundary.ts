import {
  strategyLocationRuleCoverageSchema,
  type StrategyLocationRuleCoverage,
} from "@provena/contracts";

import type { AuthorizedRoleInput } from "./strategy-workspace.ts";

export type { StrategyLocationRuleCoverage };

/**
 * Whether the Role Brain pinned by the current Strategy version carries a
 * covered location rule. The retrieval-boundary rule itself stays in domain.
 */
export interface StrategyLocationRuleCoverageStore {
  readonly loadStrategyLocationRuleCoverage: (
    input: AuthorizedRoleInput,
  ) => Promise<StrategyLocationRuleCoverage>;
}

export function parseStrategyLocationRuleCoverage(
  value: unknown,
): StrategyLocationRuleCoverage {
  return Object.freeze(strategyLocationRuleCoverageSchema.parse(value));
}
