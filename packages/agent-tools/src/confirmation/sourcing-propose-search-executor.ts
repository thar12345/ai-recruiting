import {
  approveAndRunSourcingProposal,
  findRequestedSourcingRun,
  loadSourcingBrief,
  sourcingProposalRunSettings,
  type ApproveAndRunPrecheckRefusalCode,
  type ApproveAndRunSourcingProposalOutcome,
  type RequestedSourcingRun,
} from "@provena/application";
import { z } from "zod";
import { sourcingCompensationPolicySchema } from "@provena/contracts";

import {
  defineProposalExecutor,
  type ProposalExecution,
} from "./proposal-executor.ts";

/** What the proposal was drawn with; the tool writes exactly these keys. */
const payload = z.strictObject({
  compensationPolicy: sourcingCompensationPolicySchema.optional(),
  batchSize: z.int(),
  briefId: z.uuid(),
  briefVersionNumber: z.int().min(1),
  conversationId: z.uuid(),
  costCapMicroUsd: z.int(),
  expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
  requestedMatchCount: z.int(),
  roleId: z.uuid(),
  source: z.literal("exa_search"),
  strategyId: z.uuid(),
  versionId: z.uuid(),
});

const failed = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "failed" });
const stale = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "stale" });

/**
 * What each refusal before the first write means for the proposal. The record
 * is exhaustive on purpose: a refusal the command learns later cannot go
 * unmapped. The content moved on (a newer version, a changed Role) is stale and
 * the card offers Propose again; anything else is a failure to report.
 */
const precheckResults = {
  company_inactive: failed("company_inactive"),
  not_current_version: stale("not_current_version"),
  other_thread_run_active: failed("other_thread_run_active"),
  plan_missing: failed("plan_missing"),
  role_brain_not_approved: failed("role_brain_not_approved"),
  role_changed: stale("role_changed"),
  role_locked: failed("role_locked"),
  run_active: failed("run_active"),
  time_zone_missing: failed("time_zone_missing"),
  turn_in_flight: failed("turn_in_flight"),
} as const satisfies Record<
  ApproveAndRunPrecheckRefusalCode,
  ProposalExecution
>;

/** The run door's refusals, by the command's own code. */
const runRefusals = {
  role_brain_not_approved: failed("role_brain_not_approved"),
  role_locked: failed("role_locked"),
  run_active: failed("run_active"),
  sourcing_run_conflict: stale("sourcing_run_conflict"),
  sourcing_run_continuation_unavailable: failed("continuation_unavailable"),
  sourcing_run_forbidden: failed("actor_forbidden"),
  sourcing_run_not_approved: stale("sourcing_run_not_approved"),
  sourcing_run_plan_exhausted: failed("plan_exhausted"),
  sourcing_run_plan_missing: failed("plan_missing"),
  sourcing_run_pool_changed: failed("pool_changed"),
  sourcing_run_role_not_found: failed("role_not_found"),
  sourcing_run_spec_invalid: failed("spec_invalid"),
  sourcing_run_thread_archived: failed("thread_archived"),
  sourcing_run_thread_not_found: failed("thread_not_found"),
  sourcing_strategy_not_approved: stale("sourcing_strategy_not_approved"),
} as const satisfies Record<
  Extract<
    ApproveAndRunSourcingProposalOutcome,
    { outcome: "run_refused" }
  >["error"]["code"],
  ProposalExecution
>;

function requestedResult(run: RequestedSourcingRun): ProposalExecution {
  return Object.freeze({
    outboxEventId: run.outboxEventId,
    outcomeCode: "run_requested",
    result: {
      jobId: run.jobId,
      runId: run.runId,
      runNumber: run.runNumber,
      wasReplayed: run.wasReplayed,
    },
    status: "executed",
  });
}

function resultOf(
  outcome: ApproveAndRunSourcingProposalOutcome,
): ProposalExecution {
  switch (outcome.outcome) {
    case "run_requested":
      return requestedResult(outcome.run);
    case "read_refused":
      return failed(outcome.code);
    case "precheck_refused":
      return precheckResults[outcome.code];
    // The proposal is for an active Role, so activation is never asked of the
    // command; a Role that became a draft still ends the proposal here instead
    // of leaving it held.
    case "approval_refused":
      return outcome.error.kind === "conflict"
        ? stale("approval_conflict")
        : failed("approval_refused");
    case "activation_refused":
      return failed("activation_refused");
    case "run_refused":
      return runRefusals[outcome.error.code];
    case "unavailable":
      return Object.freeze({ status: "unavailable" });
  }
}

/** A refusal because a search of the Role is already running or queued. */
function searchInProgress(outcome: ApproveAndRunSourcingProposalOutcome) {
  return outcome.outcome === "precheck_refused"
    ? outcome.code === "run_active"
    : outcome.outcome === "run_refused" && outcome.error.code === "run_active";
}

/**
 * Runs the search a confirmed proposal names. The confirmation binds the cost
 * cap and settings the person saw to the ones the run will really use: if the
 * command's settings changed since, the proposal is stale rather than run on
 * terms nobody agreed to. It also binds the brief the search was built from: a
 * brief the Member or the agent changed after the card was drawn makes the card
 * stale, whatever the hash says, because the hash covers the version the tool
 * wrote and not the brief that was edited later. The Member's confirmation is
 * the approval: the version, which no one approved before, is approved and run
 * by the approve-and-run command, which refuses a version that is no longer the
 * thread's current one.
 *
 * A takeover can follow a click that crashed after it had started the search.
 * By then the world may have moved on (a newer brief, an archived thread, a
 * Role Brain no longer approved, a pool date outside its window, a key older
 * than a day), and the command or the run door would refuse the repeat before
 * their idempotency answer, settling the proposal refused while a paid run
 * exists. So the run requested under the proposal id is looked for first and,
 * if it exists, is the outcome, whatever the checks would say now. A lookup
 * that cannot answer settles nothing and the proposal stays held. The same
 * lookup runs again after a refusal because a search is in progress, so a first
 * click that started its run after the first lookup is still found.
 */
export const sourcingProposeSearchExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    const lookup = {
      ...context.actor,
      idempotencyKey: context.idempotencyKey,
      roleId: proposal.roleId,
      strategyId: proposal.strategyId,
    };
    const existing = await findRequestedSourcingRun(context.ports, lookup);
    if (existing.outcome === "found") return requestedResult(existing.run);
    if (
      proposal.batchSize !== sourcingProposalRunSettings.batchSize ||
      proposal.costCapMicroUsd !==
        sourcingProposalRunSettings.costCapMicroUsd ||
      proposal.requestedMatchCount !==
        sourcingProposalRunSettings.requestedMatchCount ||
      proposal.source !== sourcingProposalRunSettings.source
    ) {
      return stale("run_settings_changed");
    }

    const brief = await loadSourcingBrief(context.ports, {
      ...context.actor,
      conversationId: proposal.conversationId,
      roleId: proposal.roleId,
    });
    if (!brief.ok) {
      return brief.error.code === "sourcing_brief_not_found"
        ? stale("brief_changed")
        : failed(
            brief.error.code === "sourcing_brief_forbidden"
              ? "actor_forbidden"
              : "brief_unreadable",
          );
    }
    if (
      brief.state === "none" ||
      brief.briefId !== proposal.briefId ||
      brief.versionNumber !== proposal.briefVersionNumber
    ) {
      return stale("brief_changed");
    }

    const outcome = await approveAndRunSourcingProposal(
      context.ports,
      {
        ...context.actor,
        ...(proposal.compensationPolicy === undefined
          ? {}
          : { compensationPolicy: proposal.compensationPolicy }),
        correlationId: context.correlationId,
        expectedLockVersion: BigInt(proposal.expectedLockVersion),
        expectedRoleLockVersion: null,
        idempotencyKey: context.idempotencyKey,
        reviewedTimeZone: null,
        roleId: proposal.roleId,
        strategyId: proposal.strategyId,
        versionId: proposal.versionId,
      },
      context.clock,
    );
    // The first click can commit its run between the lookup above and the
    // command's own read, which then sees that run as a search in progress.
    // Whether that run is this proposal's is answered by looking again.
    if (searchInProgress(outcome)) {
      const started = await findRequestedSourcingRun(context.ports, lookup);
      if (started.outcome === "found") return requestedResult(started.run);
    }
    return resultOf(outcome);
  },
  gates: ["exa_search"],
  name: "sourcing_propose_search",
  payload,
  // Older proposals may omit compensation. One still pending or held
  // across the change to the prompt card must stay confirmable and takeable.
  previousVersions: [1, 2],
  version: 3,
});
