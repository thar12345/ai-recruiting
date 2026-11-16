import {
  loadRoleIdentity,
  loadSourcingPackDecisionCandidates,
  type CreateAgentProposedActionResult,
  type LoadRoleIdentityResult,
  type SourcingPackDecisionCandidate,
} from "@provena/application";
import {
  candidateDecisionBatchDecisions,
  candidateDecisionBatchMaximumItems,
  candidateDecisionBatchReasonCodeSchema,
  toolResultDataSchemas,
} from "@provena/contracts";
import {
  candidateReviewReasonCatalogVersion,
  candidateReviewRejectionStandardsVersion,
  employerNameMatches,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReason,
} from "@provena/domain";
import { z } from "zod";

import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { boundedText } from "../bounded-text.ts";
import { defineAgentTool } from "../runner.ts";
import { modelLabel, visibleRequirements } from "./pack-model.ts";
import { packFailures } from "./pack-failures.ts";

const roleFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;

const createFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  idempotency_conflict: { code: "idempotency_conflict", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
} as const satisfies Record<
  Exclude<CreateAgentProposedActionResult["outcome"], "created" | "replayed">,
  ToolFailure
>;

const maximumEmployers = 25;
const maximumShortOn = 12;
/** The most requirement labels a card names for one person. */
const namedRequirements = 8;
const maximumNameLength = 120;

const input = z.strictObject({
  band: z.enum(["match", "near_miss", "any"]),
  candidateIds: z
    .array(z.guid())
    .min(1)
    .max(candidateDecisionBatchMaximumItems)
    .nullable(),
  decision: z.enum(candidateDecisionBatchDecisions),
  employers: z
    .array(z.string().min(1).max(60))
    .min(1)
    .max(maximumEmployers)
    .nullable(),
  packId: z.guid(),
  reasonCodes: z.array(candidateDecisionBatchReasonCodeSchema).min(1).max(3),
  shortOn: z
    .array(z.int().min(0).max(11))
    .min(1)
    .max(maximumShortOn)
    .nullable(),
});

const output = toolResultDataSchemas.candidate_decision_proposal;

const modelOutput = z.strictObject({
  itemCount: z.int().min(1).max(candidateDecisionBatchMaximumItems),
  leftOut: z.strictObject({
    alreadyDecided: z.int().min(0),
    notReviewable: z.int().min(0),
    suppressed: z.int().min(0),
  }),
  proposalId: z.guid(),
  status: z.literal("proposed"),
  truncated: z.boolean(),
});

function conflict(reason: string) {
  return { code: "state_conflict", reason, status: "refused" } as const;
}
function invalid(reason: string) {
  return { code: "invalid_input", reason, status: "refused" } as const;
}

const encoder = new TextEncoder();

/**
 * One key per person of a tool call: the SHA-256 of the call and the result,
 * shaped as a version 8 UUID. The same call always names the same key, so a
 * create that is retried hashes to the same payload, and the key is what the
 * decision door replays on if a confirmation is taken over mid-batch.
 */
async function itemKey(toolCallId: string, resultId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(
        `candidate-decision:${toolCallId.toLowerCase()}:${resultId.toLowerCase()}`,
      ),
    ),
  );
  const bytes = digest.slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

type Reason =
  | Readonly<{ catalogVersion: 1; code: string; kind: "standard" }>
  | Readonly<{ catalogVersion: 2; codes: readonly string[]; kind: "approval" }>;

/**
 * The one reason a batch carries, checked against the same catalogue the
 * decision door checks, before anything is written. A rejection takes exactly
 * one standard code; an approval takes one to three tags and never `other`,
 * because a batch has no note to explain it.
 */
function reasonOf(
  decision: "approve" | "reject",
  codes: readonly string[],
): Reason | null {
  if (decision === "reject") {
    const [code] = codes;
    if (codes.length !== 1 || code === undefined) return null;
    const checked = validateCandidateReviewRejectionReason({
      catalogVersion: candidateReviewRejectionStandardsVersion,
      code,
      kind: "standard",
      note: null,
    });
    return checked.ok ? { catalogVersion: 1, code, kind: "standard" } : null;
  }
  const checked = validateCandidateReviewApprovalReason({
    catalogVersion: candidateReviewReasonCatalogVersion,
    codes,
    note: null,
  });
  return checked.ok && !checked.value.codes.includes("other")
    ? { catalogVersion: 2, codes: [...checked.value.codes], kind: "approval" }
    : null;
}

/**
 * Proposes a batch of approvals or rejections for the people of a pack. The
 * agent says which pack, what to do, one catalogue reason and who, by band,
 * employer names, requirements they are short on, or ids. Code resolves that to
 * the pack's undecided people the review facets say can be decided now, so the
 * agent never reads a name or an employer. It decides nothing: each person is
 * decided only when the conversation's owner confirms the card, one decision at
 * a time through the review doors, and the owner can remove anyone first. It
 * refuses what the confirmation would refuse anyway, so the Member is not shown
 * a card that cannot work.
 */
export const sourcingProposeDecisions = defineAgentTool({
  description:
    "Propose approving or rejecting people of a pack for the Member to confirm. Choose pack, decision, a catalogue reason (one standard code to reject; up to three tags to approve, never other) and who: band, plus employers, shortOn requirement indexes (any) or candidateIds; give at least one of those three. Max 50 people. Never decided until confirmed: say proposed.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_propose_decisions",
  output,
  personalData: "candidate",
  resultKind: "candidate_decision_proposal",
  run: async (ctx, request) => {
    const { roleId } = ctx.scope;
    if (roleId === null) {
      return {
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      };
    }
    const employers = request.employers ?? [];
    const shortOn = request.shortOn ?? [];
    const candidateIds = request.candidateIds ?? [];
    if (
      employers.length === 0 &&
      shortOn.length === 0 &&
      candidateIds.length === 0
    ) {
      return invalid("selection_needed");
    }
    const reason = reasonOf(request.decision, request.reasonCodes);
    if (reason === null) return invalid("reason_invalid");

    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId,
    });
    if (!role.ok) return failureResult(roleFailures, role.error.code);
    const { identity } = role;
    if (identity.status !== "active") return conflict("role_not_active");

    const wantedIds = new Set(candidateIds.map((id) => id.toLowerCase()));
    const loaded = await loadSourcingPackDecisionCandidates(ctx.ports, {
      ...ctx.actor,
      band: request.band,
      packId: request.packId,
      roleId,
      select: (candidate, requirements) => {
        if (
          employers.length > 0 &&
          !employers.some((employer) =>
            employerNameMatches(candidate.currentCompanyName, employer),
          )
        ) {
          return false;
        }
        if (
          shortOn.length > 0 &&
          !visibleRequirements(requirements).some(
            ({ index, position }) =>
              shortOn.includes(index) &&
              candidate.verdicts[position] === "short",
          )
        ) {
          return false;
        }
        return (
          wantedIds.size === 0 ||
          wantedIds.has(candidate.resultId.toLowerCase())
        );
      },
    });
    if (!loaded.ok) return failureResult(packFailures, loaded.error.code);

    if (loaded.run?.runSuperseded === true) return conflict("pack_superseded");
    if (loaded.run?.roleActive === false) return conflict("role_not_active");
    if (loaded.run?.roleBrainApproved === false) {
      return conflict("role_brain_not_approved");
    }
    const { candidates } = loaded;
    if (candidates.length === 0) {
      // The read reaches only so many undecided people of a band, so "none"
      // is not an answer when there were more.
      return loaded.truncated
        ? {
            code: "limit_reached",
            reason: "selection_exceeds_read_limit",
            status: "refused",
          }
        : conflict("no_reviewable_candidates");
    }
    if (candidates.length > candidateDecisionBatchMaximumItems) {
      return {
        code: "limit_reached",
        reason: "selection_too_large",
        status: "refused",
      };
    }

    const keyed = await Promise.all(
      candidates.map(async (candidate) => ({
        candidate,
        key: await itemKey(ctx.agent.toolCallId, candidate.resultId),
      })),
    );
    const visible = visibleRequirements(loaded.pack.requirements);
    const shortLabels = (candidate: SourcingPackDecisionCandidate) =>
      visible
        .filter(({ position }) => candidate.verdicts[position] === "short")
        .map(({ requirement }) => modelLabel(requirement.label))
        .slice(0, namedRequirements);

    const { reasonCodes } = request;
    const data = {
      companyName: identity.company.name,
      decision: request.decision,
      expiresAt: "",
      items: keyed.map(({ candidate, key }) => ({
        band: candidate.band,
        currentCompanyName:
          candidate.currentCompanyName === null
            ? null
            : boundedText(candidate.currentCompanyName, maximumNameLength),
        currentTitle:
          candidate.currentTitle === null
            ? null
            : boundedText(candidate.currentTitle, maximumNameLength),
        fullName: boundedText(candidate.fullName, maximumNameLength),
        key,
        personId: candidate.personId,
        resultId: candidate.resultId,
        shortOn: shortLabels(candidate),
      })),
      leftOut: loaded.leftOut,
      packId: loaded.pack.packId,
      proposalId: "",
      reasonCodes,
      roleId: identity.roleId,
      roleTitle: identity.title,
      runNumber: loaded.pack.runNumber,
      truncated: loaded.truncated,
    };

    const created = await ctx.proposals.create({
      bindings: [
        { resourceId: identity.roleId, resourceType: "role" },
        { resourceId: loaded.pack.packId, resourceType: "sourcing_run" },
      ],
      display: {
        decision: request.decision,
        itemCount: keyed.length,
        leftOut: loaded.leftOut,
        packId: loaded.pack.packId,
        reasonCodes,
        roleId: identity.roleId,
      },
      payload: {
        conversationId: ctx.agent.conversationId,
        decision: request.decision,
        itemCount: keyed.length,
        items: keyed.map(({ candidate, key }, index) => ({
          band: candidate.band,
          candidacyId: candidate.candidacyId,
          expectedLockVersion: candidate.candidacyLockVersion,
          expectedReviewDisposition: candidate.reviewDisposition,
          key,
          ordinal: index + 1,
          profileSnapshotId: candidate.profileSnapshotId,
          resultId: candidate.resultId,
          strategyVersionId: candidate.strategyVersionId,
        })),
        reason,
        roleId: identity.roleId,
        runId: loaded.pack.packId,
        toolCallId: ctx.agent.toolCallId,
        turnId: ctx.agent.turnId,
      },
      tier: "candidate_decision",
    });
    if (created.outcome !== "created" && created.outcome !== "replayed") {
      return failureResult(createFailures, created.outcome);
    }
    return {
      data: {
        ...data,
        expiresAt: created.expiresAt.toISOString(),
        proposalId: created.proposalId,
      },
      proposalId: created.proposalId,
      status: "proposed",
    };
  },
  scope: "role",
  subjects: (data) => data.items.map((item) => item.personId),
  tier: "candidate_decision",
  toModel: (data) => ({
    itemCount: data.items.length,
    leftOut: data.leftOut,
    proposalId: data.proposalId,
    status: "proposed",
    truncated: data.truncated,
  }),
  version: 1,
});
