import { createCompany, type CreateCompanyResult } from "@provena/application";
import { z } from "zod";

import {
  defineProposalExecutor,
  payloadInvalid,
  type ProposalExecution,
} from "./proposal-executor.ts";

/** What the proposal was drawn with; the tool writes exactly these keys. */
const payload = z.strictObject({
  name: z.string().min(1).max(200),
  primaryDomain: z.string().min(4).max(253).nullable(),
  trainingUse: z.enum(["allowed", "denied"]),
});

type Refusal = Exclude<
  CreateCompanyResult,
  { outcome: "created" | "replayed" }
>;

const failed = (outcomeCode: string): ProposalExecution =>
  Object.freeze({ outcomeCode, result: null, status: "failed" });

/**
 * What each refusal of the Company door means for the proposal. The record is
 * exhaustive on purpose: a refusal the door learns later cannot go unmapped. A
 * name taken since the card was drawn, or by an archived Company, is a failure
 * to report and the Member asks again; the door has the last word on both.
 */
const refusals = {
  actor_forbidden: failed("actor_forbidden"),
  company_already_exists: failed("company_already_exists"),
  company_inactive: failed("company_inactive"),
  idempotency_conflict: failed("idempotency_conflict"),
  invalid_request: payloadInvalid,
} as const satisfies Record<Refusal["outcome"], ProposalExecution>;

/**
 * Creates the Company a confirmed proposal names, through the door the New
 * company dialog uses: the Company, its data-use policy, its Company Brain job
 * and the audit row are one transaction, so the confirmation is the Member's
 * whole approval and nothing else is written first. The proposal id is the
 * door's idempotency key, so a repeated click or a takeover after a crash
 * replays the Company instead of creating a second. The door's wake of the
 * worker is passed on as the execution's outbox event; the conversation's focus
 * is not moved.
 */
export const companiesCreateExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    const created = await createCompany(context.ports, {
      ...context.actor,
      correlationId: context.correlationId,
      idempotencyKey: context.idempotencyKey,
      name: proposal.name,
      primaryDomain: proposal.primaryDomain,
      trainingUse: proposal.trainingUse,
    });
    if (created.outcome === "created" || created.outcome === "replayed") {
      return Object.freeze({
        outboxEventId: created.outboxEventId,
        outcomeCode: "company_created",
        result: {
          companyId: created.companyId,
          companySlug: created.companySlug,
          replayed: created.replayed,
        },
        status: "executed",
      });
    }
    return refusals[created.outcome];
  },
  gates: [],
  name: "companies_create",
  payload,
  version: 1,
});
