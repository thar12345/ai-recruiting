/**
 * Confirming a proposed action. This subpath is the only code that holds the
 * confirmation port or an executor, and it is not re-exported from the package
 * root: only the web confirm action may import it, so no tool, route or other
 * module can reach the confirm door. `eslint.config.mjs` and
 * `scripts/architecture/verify-boundaries.ts` pin that.
 */
export {
  executeProposedAction,
  type ExecuteProposedActionDependencies,
  type ExecuteProposedActionInput,
  type ExecuteProposedActionResult,
} from "./execute-proposed-action.ts";
export {
  defineProposalExecutor,
  type ProposalExecution,
  type ProposalExecutor,
  type ProposalExecutorContext,
  type ProposalExecutorPorts,
} from "./proposal-executor.ts";
export {
  proposalExecutors,
  type ConfirmTierToolName,
} from "./proposal-executors.ts";
