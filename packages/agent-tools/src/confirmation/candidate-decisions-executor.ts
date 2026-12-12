import {
  type ApproveReviewedCandidateOutcome,
  type CandidateReviewDecisionCommand,
  type CandidateReviewDecisionRefusal,
  type RejectReviewedCandidateOutcome,
} from "@provena/application";
import {
  candidateDecisionBatchMaximumItems,
  candidateDecisionContextSchema,
  candidateDecisionViewAgentBatch,
  type CandidateDecisionBatchOutcome,
  type CandidateDecisionBatchResult,
} from "@provena/contracts";
import {
  candidateReviewReasonCatalogVersion,
  candidateReviewRejectionStandardsVersion,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReasons,
} from "@provena/domain";
import { z } from "zod";

import {
  defineProposalExecutor,
  payloadInvalid,
  type ProposalExecution,
  type ProposalExecutorContext,
} from "./proposal-executor.ts";

const uuid = z.uuid();

const unavailable: ProposalExecution = Object.freeze({
  status: "unavailable",
});

/** What the tool wrote, key for key; anything else is not a proposal of this tool. */
const payload = z.strictObject({
  conversationId: uuid,
  decision: z.enum(["approve", "reject"]),
  itemCount: z.int().min(1).max(candidateDecisionBatchMaximumItems),
  items: z
    .array(
      z.strictObject({
        band: z.enum(["match", "near_miss"]),
        candidacyId: uuid,
        expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
        expectedReviewDisposition: z.enum(["pending", "skipped"]),
        key: uuid,
        ordinal: z.int().min(1).max(candidateDecisionBatchMaximumItems),
        profileSnapshotId: uuid,
        resultId: uuid,
        strategyVersionId: uuid,
      }),
    )
    .min(1)
    .max(candidateDecisionBatchMaximumItems),
  reason: z.discriminatedUnion("kind", [
    z.strictObject({
      catalogVersion: z.literal(candidateReviewRejectionStandardsVersion),
      code: z.string().min(1).max(64),
      kind: z.literal("standard"),
    }),
    z.strictObject({
      catalogVersion: z.literal(candidateReviewReasonCatalogVersion),
      codes: z.array(z.string().min(1).max(64)).min(1).max(3),
      kind: z.literal("approval"),
    }),
  ]),
  roleId: uuid,
  runId: uuid,
  toolCallId: uuid,
  turnId: uuid,
});
type Payload = z.infer<typeof payload>;
type Item = Payload["items"][number];

/**
 * What each door answer means for one person. Exhaustive on purpose: an answer
 * the door learns later cannot go unmapped. `changed` is the candidate moving
 * on after the proposal (a decision elsewhere, new evidence); `blocked` is the
 * Role or the run not taking decisions now; anything else a retry cannot fix is
 * `failed`.
 */
const outcomeOfRefusal = {
  actor_forbidden: "failed",
  evidence_conflict: "changed",
  idempotency_conflict: "failed",
  ineligible: "changed",
  invalid_request: "failed",
  not_found: "failed",
  reason_invalid: "failed",
  reason_required: "failed",
  reason_stale: "changed",
  reason_too_long: "failed",
  role_brain_not_approved: "blocked",
  role_inactive: "blocked",
  run_not_finished: "blocked",
  run_superseded: "superseded",
  state_conflict: "changed",
  suppressed: "suppressed",
} as const satisfies Record<
  CandidateReviewDecisionRefusal | "reason_stale",
  CandidateDecisionBatchOutcome
>;

function outcomeOf(
  answer: ApproveReviewedCandidateOutcome | RejectReviewedCandidateOutcome,
): CandidateDecisionBatchOutcome {
  switch (answer.outcome) {
    case "approved":
    case "rejected":
    case "replayed":
      return "decided";
    default:
      return outcomeOfRefusal[answer.outcome];
  }
}

const countKeys = [
  "blocked",
  "changed",
  "decided",
  "failed",
  "suppressed",
  "superseded",
] as const;

/**
 * The status a batch settles in. Everyone decided is `executed`; some decided
 * and some not is `partially_executed`; none decided because everyone moved on,
 * was superseded or is suppressed is `stale`, which the card answers with
 * Propose again; anything else is `failed`.
 */
function settle(
  decision: Payload["decision"],
  outcomes: readonly Readonly<{
    key: string;
    outcome: CandidateDecisionBatchOutcome;
  }>[],
): ProposalExecution {
  const counts = Object.fromEntries(
    countKeys.map((key) => [
      key,
      outcomes.filter((entry) => entry.outcome === key).length,
    ]),
  ) as CandidateDecisionBatchResult["counts"];
  const result: CandidateDecisionBatchResult = {
    counts,
    decision,
    items: outcomes.map(({ key, outcome }) => ({ key, outcome })),
  };
  const status =
    counts.decided === outcomes.length
      ? "executed"
      : counts.decided > 0
        ? "partially_executed"
        : counts.changed + counts.superseded + counts.suppressed ===
            outcomes.length
          ? "stale"
          : "failed";
  return status === "executed" || status === "partially_executed"
    ? Object.freeze({
        outboxEventId: null,
        outcomeCode: `candidate_decisions_${status}`,
        result,
        status,
      })
    : Object.freeze({
        outcomeCode: `candidate_decisions_${status}`,
        result,
        status,
      });
}

/**
 * Decides the people of a confirmed batch, one at a time, each through the
 * review door the Sourcing tab uses, as the confirming Member and under the
 * proposal's audit context. Every person is decided under the key the proposal
 * gave them and a context built only from the stored payload, so a takeover
 * that runs the batch again meets the door's replay for the people already
 * decided and decides only the rest. A person who changed since the proposal
 * is refused by the door, never decided over; the batch then ends partly done
 * with an outcome for each. Anything that leaves it unknown whether a decision
 * happened (a door that throws) settles nothing, so the proposal stays held for
 * a takeover.
 *
 * The payload must belong to the chat, the turn and the tool call the proposal
 * row was written under, which the confirmation read from the row itself, never
 * from a form: the decision context a person's audit trail keeps names exactly
 * those three, so a payload that names others is refused before anyone is
 * decided.
 */
export const candidateDecisionsExecutor = defineProposalExecutor({
  execute: async (context, proposal) => {
    if (
      proposal.conversationId !== context.proposal.conversationId ||
      proposal.turnId !== context.proposal.turnId ||
      proposal.toolCallId !== context.proposal.toolCallId
    ) {
      return payloadInvalid;
    }
    const approval =
      proposal.decision === "approve" && proposal.reason.kind === "approval"
        ? validateCandidateReviewApprovalReason({
            catalogVersion: proposal.reason.catalogVersion,
            codes: proposal.reason.codes,
            note: null,
          })
        : null;
    const rejection =
      proposal.decision === "reject" && proposal.reason.kind === "standard"
        ? validateCandidateReviewRejectionReasons({
            reasons: [
              {
                catalogVersion: proposal.reason.catalogVersion,
                code: proposal.reason.code,
                kind: "standard",
              },
            ],
            text: null,
          })
        : null;
    const firstReasonCode =
      proposal.reason.kind === "standard"
        ? proposal.reason.code
        : (proposal.reason.codes[0] ?? null);
    if (
      (approval === null || !approval.ok) &&
      (rejection === null || !rejection.ok)
    ) {
      return payloadInvalid;
    }

    const contexts = proposal.items.map((item) =>
      candidateDecisionContextSchema.safeParse({
        band: item.band,
        cardOrdinal: item.ordinal,
        cardsShown: Math.max(proposal.itemCount, item.ordinal),
        conversationId: proposal.conversationId,
        dialogOpenMs: null,
        dwellMs: null,
        firstReasonCode,
        promptVersionId: item.strategyVersionId,
        proposedActionId: context.idempotencyKey,
        schemaVersion: 5,
        source: "agent_proposal",
        toolCallId: proposal.toolCallId,
        turnId: proposal.turnId,
        view: candidateDecisionViewAgentBatch,
      }),
    );
    if (contexts.some((parsed) => !parsed.success)) return payloadInvalid;

    const outcomes: {
      key: string;
      outcome: CandidateDecisionBatchOutcome;
    }[] = [];
    try {
      for (const [index, item] of proposal.items.entries()) {
        const parsed = contexts[index];
        if (parsed === undefined || !parsed.success) return payloadInvalid;
        const command = decisionCommand(context, proposal, item, parsed.data);
        const answer =
          approval !== null && approval.ok
            ? await context.ports.approveReviewedCandidate({
                ...command,
                reason: approval.value,
              })
            : rejection !== null && rejection.ok
              ? await context.ports.rejectReviewedCandidate({
                  ...command,
                  reason: rejection.value,
                })
              : null;
        if (answer === null) return payloadInvalid;
        outcomes.push({ key: item.key, outcome: outcomeOf(answer) });
      }
    } catch {
      // A door that threw may or may not have decided that person. Nothing is
      // settled, so the proposal stays held and a takeover meets the door's
      // replay for everyone already decided under their key.
      return unavailable;
    }
    return settle(proposal.decision, outcomes);
  },
  gates: [],
  name: "sourcing_propose_decisions",
  payload,
  version: 1,
});

function decisionCommand(
  context: ProposalExecutorContext,
  proposal: Payload,
  item: Item,
  decisionContext: CandidateReviewDecisionCommand["context"],
): CandidateReviewDecisionCommand {
  return {
    ...context.actor,
    candidacyId: item.candidacyId,
    context: decisionContext,
    correlationId: context.correlationId,
    criterionCorrections: [],
    expectedLockVersion: item.expectedLockVersion,
    expectedReviewDisposition: item.expectedReviewDisposition,
    idempotencyKey: item.key,
    profileSnapshotId: item.profileSnapshotId,
    resultId: item.resultId,
    roleId: proposal.roleId,
    runId: proposal.runId,
    strategyVersionId: item.strategyVersionId,
  };
}
