import { archiveRole, type ArchiveRoleResult } from "@provena/application";
import { z } from "zod";

import {
  defineProposalExecutor,
  type ProposalExecution,
} from "./proposal-executor.ts";

/** What the proposal was drawn with; the tool writes exactly this key. */
const payload = z.strictObject({ roleId: z.uuid() });

const failed = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "failed" });

/**
 * What each refusal of the archive door means for the proposal, by the door's
 * own outcome. The record is exhaustive on purpose: an outcome the door learns
 * later cannot go unmapped. The door takes no lock version, so a Role edited
 * since the card was drawn is archived all the same and no outcome is stale;
 * a refusal because outreach or an introduction is still in flight is a failure
 * the Member can try again once it settles.
 */
const refusals = {
  actor_forbidden: failed("actor_forbidden"),
  intro_send_in_flight: failed("intro_send_in_flight"),
  invalid_request: failed("invalid_request"),
  not_found: failed("role_not_found"),
  outreach_in_flight: failed("outreach_in_flight"),
} as const satisfies Record<
  Exclude<ArchiveRoleResult["outcome"], "already_archived" | "archived">,
  ProposalExecution
>;

/**
 * Archives the Role a confirmed proposal names. The door has no idempotency key
 * and reports a repeat as already archived, which is also what a takeover finds
 * after a click that crashed once the Role was archived, so that answer settles
 * executed under its own code instead of a refusal. A fault leaves the proposal
 * held.
 */
export const roleArchiveExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    const result = await archiveRole(context.ports, {
      ...context.actor,
      correlationId: context.correlationId,
      roleId: proposal.roleId,
    });
    switch (result.outcome) {
      case "archived":
        return Object.freeze({
          outboxEventId: null,
          outcomeCode: "role_archived",
          result: {
            releasedInboxCount: result.releasedInboxCount,
            roleId: proposal.roleId,
          },
          status: "executed",
        });
      case "already_archived":
        return Object.freeze({
          outboxEventId: null,
          outcomeCode: "role_already_archived",
          result: { roleId: proposal.roleId },
          status: "executed",
        });
      default:
        return refusals[result.outcome];
    }
  },
  gates: [],
  name: "roles_propose_archive",
  payload,
  version: 1,
});
