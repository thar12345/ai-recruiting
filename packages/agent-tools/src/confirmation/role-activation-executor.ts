import { activateRole, type ActivateRoleOutcome } from "@provena/application";
import { z } from "zod";

import {
  defineProposalExecutor,
  type ProposalExecution,
} from "./proposal-executor.ts";

/** What the proposal was drawn with; the tool writes exactly these keys. */
const payload = z.strictObject({
  expectedRoleBrainVersionId: z.uuid(),
  expectedRoleLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
  reviewedTimeZone: z.string().min(1).max(255),
  roleId: z.uuid(),
});

const failed = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "failed" });
const stale = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "stale" });

/**
 * What each refusal of the door means for the proposal. The record is
 * exhaustive on purpose: an outcome the door learns later cannot go unmapped.
 * A Role or Role Brain that changed since the card was drawn is stale and the
 * Member asks again. A Role that is no longer a draft is a failure that says so
 * and never claims an activation that did not happen here.
 */
const refusals = {
  actor_forbidden: failed("actor_forbidden"),
  company_inactive: failed("company_inactive"),
  conflict: stale("role_changed"),
  invalid_request: failed("invalid_request"),
  role_brain_not_approved: failed("role_brain_not_approved"),
  role_inactive: failed("role_not_draft"),
  role_not_found: failed("role_not_found"),
  time_zone_missing: failed("time_zone_missing"),
} as const satisfies Record<
  Exclude<ActivateRoleOutcome, "activated" | "replayed">,
  ProposalExecution
>;

/**
 * Activates the Role a confirmed proposal names, with the time zone and Role
 * Brain version the card showed. The Member's confirmation is the review of
 * that zone. The proposal id is the idempotency key, and the door answers a
 * repeat of a finished activation `replayed` before it looks at the Role as it
 * is now, so a takeover after a click that crashed once the Role was active
 * settles executed and never refused. A fault leaves the proposal held.
 */
export const roleActivationExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    const result = await activateRole(context.ports, {
      ...context.actor,
      correlationId: context.correlationId,
      expectedRoleBrainVersionId: proposal.expectedRoleBrainVersionId,
      expectedRoleLockVersion: BigInt(proposal.expectedRoleLockVersion),
      idempotencyKey: context.idempotencyKey,
      reviewedTimeZone: proposal.reviewedTimeZone,
      roleId: proposal.roleId,
    });
    if (result.outcome !== "activated" && result.outcome !== "replayed") {
      return refusals[result.outcome];
    }
    if (
      result.roleId === null ||
      result.roleLockVersion === null ||
      result.activatedAt === null
    ) {
      return Object.freeze({ status: "unavailable" });
    }
    return Object.freeze({
      outboxEventId: null,
      outcomeCode: "role_activated",
      result: {
        activatedAt: result.activatedAt.toISOString(),
        roleId: result.roleId,
        roleLockVersion: String(result.roleLockVersion),
      },
      status: "executed",
    });
  },
  gates: [],
  name: "roles_propose_activation",
  payload,
  version: 1,
});
