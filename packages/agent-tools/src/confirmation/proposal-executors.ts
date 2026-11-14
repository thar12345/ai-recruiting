import type { ProposalExecutor } from "./proposal-executor.ts";
import { sourcingProposeSearchExecutor } from "./sourcing-propose-search-executor.ts";

/** The tools whose proposals a confirmation can execute. */
export type ConfirmTierToolName = "sourcing_propose_search";

/**
 * One executor per confirm-tier tool, found by the name and version the
 * proposal was stored with. A proposal of a tool with no executor is never run.
 * The catalogue test keeps this table and the confirm-tier tools equal.
 */
export const proposalExecutors: Readonly<
  Record<ConfirmTierToolName, ProposalExecutor>
> = Object.freeze({
  sourcing_propose_search: sourcingProposeSearchExecutor,
});
