import {
  continueExaSourcingSearch,
  findRequestedSourcingRun,
  loadSourcingBrief,
  sourcingProposalRunSettings,
  type ContinueExaSourcingSearchResult,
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
  compensationPolicy: sourcingCompensationPolicySchema.nullable().optional(),
  batchSize: z.int(),
  briefId: z.uuid(),
  briefVersionNumber: z.int().min(1),
  conversationId: z.uuid(),
  costCapMicroUsd: z.int(),
  expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
  parentRunId: z.uuid(),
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

type Refusal = Extract<ContinueExaSourcingSearchResult, { ok: false }>;

/**
 * What each refusal of the continuation means for the proposal, by the command's
 * own code. The record is exhaustive on purpose: a refusal the command learns
 * later cannot go unmapped. A search that moved on (a newer run, a version no
 * longer the approved one) is stale and the Member asks again; anything else is
 * a failure to report.
 */
const refusals = {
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
  sourcing_workspace_forbidden: failed("actor_forbidden"),
  sourcing_workspace_role_not_found: failed("role_not_found"),
  sourcing_workspace_thread_not_found: failed("thread_not_found"),
} as const satisfies Record<Refusal["error"]["code"], ProposalExecution>;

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

/**
 * Continues the search a confirmed proposal names into a new pack. The
 * confirmation binds the cost cap and settings the person saw to the ones the
 * run will really use, the brief the search was built from, the thread's
 * version and lock, and the pack it continues: if any moved, the proposal is
 * stale rather than run on terms nobody agreed to. The Member's confirmation is
 * the whole approval, and the continuation command spends only through the
 * request door, whose own checks (variants left, the same pool, no other run)
 * answer anything the command cannot foresee.
 *
 * A takeover can follow a click that crashed after it had started the run. By
 * then the world may have moved on, and the command or the door would refuse the
 * repeat before their idempotency answer, settling the proposal refused while a
 * paid run exists. The run's own repeat is refused as `sourcing_run_conflict`
 * (the queued child is now the thread's newest run, not the parent),
 * `sourcing_run_continuation_unavailable` or `run_active`, never as a replay, and
 * a first click can also commit the child between the takeover's first lookup and
 * its command. So the run requested under the proposal id is looked for first
 * and is the outcome if it exists, and again after any refusal of the command,
 * before the refusal is mapped. A lookup that cannot answer settles nothing and
 * the proposal stays held; one that finds no run leaves the refusal as the
 * outcome.
 */
export const sourcingFindMoreExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    const lookup = () =>
      findRequestedSourcingRun(context.ports, {
        ...context.actor,
        idempotencyKey: context.idempotencyKey,
        roleId: proposal.roleId,
        strategyId: proposal.strategyId,
      });
    const existing = await lookup();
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

    const continued = await continueExaSourcingSearch(
      context.ports,
      {
        ...context.actor,
        correlationId: context.correlationId,
        expected: {
          lockVersion: BigInt(proposal.expectedLockVersion),
          versionId: proposal.versionId,
        },
        idempotencyKey: context.idempotencyKey,
        parentRunId: proposal.parentRunId,
        roleId: proposal.roleId,
        strategyId: proposal.strategyId,
      },
      context.clock,
    );
    if (continued.ok) return requestedResult(continued.run);
    const again = await lookup();
    if (again.outcome === "found") return requestedResult(again.run);
    return refusals[continued.error.code];
  },
  gates: ["exa_search"],
  name: "sourcing_find_more",
  payload,
  version: 1,
});
