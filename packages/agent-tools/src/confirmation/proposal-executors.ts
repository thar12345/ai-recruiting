import type { ProposalExecutor } from "./proposal-executor.ts";
import { sourcingRunSearchExecutor } from "./sourcing-run-search-executor.ts";

/** The tools whose proposals a confirmation can execute. */
export type ConfirmTierToolName = "sourcing_run_search";

/**
 * One executor per confirm-tier tool, found by the name and version the
 * proposal was stored with. A proposal of a tool with no executor is never run.
 * The catalogue test keeps this table and the confirm-tier tools equal.
 */
export const proposalExecutors: Readonly<
  Record<ConfirmTierToolName, ProposalExecutor>
> = Object.freeze({
  sourcing_run_search: sourcingRunSearchExecutor,
});
