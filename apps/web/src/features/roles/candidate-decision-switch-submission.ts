import "server-only";
import { randomUUID } from "node:crypto";
import {
  switchReviewedCandidateToApproved,
  switchReviewedCandidateToRejected,
} from "@provena/application";
import {
  candidateReviewApprovalReasonCodes,
  candidateReviewApprovalReasonLabels,
  candidateReviewStandardReasonLabels,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReason,
} from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import {
  candidateDecisionContextFieldNames,
  candidateDecisionContextFieldsSchema,
  toCandidateDecisionContext,
} from "@/features/roles/candidate-decision-context";
import {
  existingDecision,
  type CandidateDecisionSubmissionOptions,
} from "@/features/roles/candidate-decision-submission";
import {
  criterionCorrectionsField,
  parseCriterionCorrections,
} from "@/features/roles/criterion-verdict-corrections";
import type { SourcingResultsDecisionView } from "@/features/roles/sourcing-results-view-model";

/**
 * PRO-527. Change a decided candidate between rejected and approved from the
 * chat's pack panel. They write what `switch_reviewed_candidate_to_approved`
 * and `switch_reviewed_candidate_to_rejected` write: a new decision that
 * supersedes the stored one, with the reason and verdict corrections a decision
 * carries, fenced to the Candidacy's lock version and to the decision the
 * Member saw (`expectedReviewActionId`) instead of a row's disposition.
 *
 * The form is the decision form of `candidate-decision-submission.ts` with that
 * one field replaced, and it is validated the same way, so one surface cannot
 * post another's shape: the caller fixes the context versions it allows. The
 * panel, the one caller, allows version 5 only.
 */
const keys = new Set([
  "roleId",
  "runId",
  "resultId",
  "candidacyId",
  "profileSnapshotId",
  "strategyVersionId",
  "expectedLockVersion",
  "expectedReviewActionId",
  "idempotencyKey",
  criterionCorrectionsField,
  ...candidateDecisionContextFieldNames,
]);
const schema = z
  .object({
    ...candidateDecisionContextFieldsSchema.shape,
    roleId: z.uuid(),
    runId: z.uuid(),
    resultId: z.uuid(),
    candidacyId: z.uuid(),
    profileSnapshotId: z.uuid(),
    strategyVersionId: z.uuid(),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
    expectedReviewActionId: z.uuid(),
    idempotencyKey: z.uuid(),
    [criterionCorrectionsField]: z.string(),
  })
  .strict();
const approvalKeys = new Set([
  ...keys,
  "reasonCodes",
  "reasonCatalogVersion",
  "reasonText",
]);
const approvalSchema = schema.extend({
  reasonCodes: z.string(),
  reasonCatalogVersion: z.string(),
  reasonText: z.string(),
});
const rejectionCommonKeys = new Set([...keys, "reasonKind", "reasonText"]);
const rejectionStandardKeys = new Set([
  ...rejectionCommonKeys,
  "reasonCode",
  "reasonCatalogVersion",
]);
const rejectionBrainKeys = new Set([
  ...rejectionCommonKeys,
  "reasonItemId",
  "reasonVersionId",
]);
const rejectionCommonSchema = schema
  .extend({
    reasonKind: z.enum(["standard", "brain", "custom"]),
    reasonText: z.string(),
  })
  .passthrough();

/** Refusals a Member cannot fix by retrying: the switch was understood and
 * declined, so confirming again is a new decision. */
const settledRefusals: ReadonlySet<string> = new Set([
  "not_found",
  "role_inactive",
  "role_brain_not_approved",
  "run_not_finished",
  "ineligible",
]);
const conflictRefusals: ReadonlySet<string> = new Set([
  "idempotency_conflict",
  "state_conflict",
  "evidence_conflict",
]);

type Refusal = Exclude<
  Awaited<ReturnType<typeof switchReviewedCandidateToRejected>>["outcome"],
  "rejected" | "replayed"
>;

/** What the Member is told for a refusal both switches can give. */
function refusalState(
  outcome: Refusal,
): CandidateDecisionActionState | "conflict" {
  switch (outcome) {
    case "actor_forbidden":
      return { status: "error", code: "forbidden" };
    case "run_superseded":
      return { status: "error", code: "superseded" };
    case "suppressed":
      return { status: "error", code: "suppressed" };
    case "candidate_published":
      return { status: "error", code: "published" };
    case "reason_stale":
      return { status: "error", code: "stale_reason" };
    case "reason_required":
    case "reason_invalid":
    case "reason_too_long":
      return { status: "error", code: "reason" };
    case "invalid_request":
      return { status: "error", code: "invalid" };
    default:
      return conflictRefusals.has(outcome)
        ? "conflict"
        : settledRefusals.has(outcome)
          ? { status: "error", code: "refused" }
          : { status: "error", code: "unavailable" };
  }
}

export async function submitCandidateSwitchToApproved(
  formData: FormData,
  options: CandidateDecisionSubmissionOptions,
): Promise<CandidateDecisionActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== approvalKeys.size ||
    submitted.some(
      (key) => !approvalKeys.has(key) || formData.getAll(key).length !== 1,
    )
  )
    return { status: "error", code: "invalid" };
  const parsed = approvalSchema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };
  const criterionCorrections = parseCriterionCorrections(
    parsed.data.criterionCorrections,
  );
  if (criterionCorrections === null)
    return { status: "error", code: "invalid" };
  const reason = validateCandidateReviewApprovalReason({
    codes:
      parsed.data.reasonCodes === "" ? [] : parsed.data.reasonCodes.split(","),
    catalogVersion: /^[0-9]{1,3}$/u.test(parsed.data.reasonCatalogVersion)
      ? Number(parsed.data.reasonCatalogVersion)
      : Number.NaN,
    note: parsed.data.reasonText,
  });
  if (!reason.ok) return { status: "error", code: "reason" };
  if (
    !(candidateReviewApprovalReasonCodes as readonly string[]).includes(
      parsed.data.contextFirstReasonCode,
    )
  )
    return { status: "error", code: "invalid" };
  if (!options.allowedVersions.includes(parsed.data.contextSchemaVersion))
    return { status: "error", code: "invalid" };
  const context = toCandidateDecisionContext(
    parsed.data,
    Date.now(),
    parsed.data.strategyVersionId,
  );
  if (context === null) return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved: SourcingResultsDecisionView | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await switchReviewedCandidateToApproved(database, {
      roleId: parsed.data.roleId,
      runId: parsed.data.runId,
      resultId: parsed.data.resultId,
      candidacyId: parsed.data.candidacyId,
      profileSnapshotId: parsed.data.profileSnapshotId,
      strategyVersionId: parsed.data.strategyVersionId,
      expectedLockVersion: parsed.data.expectedLockVersion,
      expectedReviewActionId: parsed.data.expectedReviewActionId,
      idempotencyKey: parsed.data.idempotencyKey,
      context,
      criterionCorrections,
      reason: reason.value,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "approved" && result.outcome !== "replayed") {
      const state = refusalState(result.outcome);
      if (state !== "conflict") return state;
      const decision = await existingDecision(database, actor, parsed.data);
      return {
        status: "error",
        code: "conflict",
        ...(decision === undefined ? {} : { existingDecision: decision }),
      };
    }
    saved = Object.freeze({
      action: "approve" as const,
      actorDisplayName: actor.displayName,
      actorMemberId: result.receipt.actorMemberId,
      note: reason.value.note,
      occurredAt: result.receipt.occurredAt.toISOString(),
      reasonText: reason.value.codes
        .map((code) => candidateReviewApprovalReasonLabels[code])
        .join(", "),
    });
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function submitCandidateSwitchToRejected(
  formData: FormData,
  options: CandidateDecisionSubmissionOptions,
): Promise<CandidateDecisionActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  const kind = formData.get("reasonKind");
  const expectedKeys =
    kind === "standard"
      ? rejectionStandardKeys
      : kind === "brain"
        ? rejectionBrainKeys
        : kind === "custom"
          ? rejectionCommonKeys
          : null;
  if (
    expectedKeys === null ||
    submitted.length !== expectedKeys.size ||
    submitted.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  )
    return { status: "error", code: "invalid" };
  const raw = Object.fromEntries(
    submitted.map((key) => [key, formData.get(key)]),
  );
  const common = rejectionCommonSchema.safeParse(raw);
  if (!common.success) return { status: "error", code: "invalid" };
  const criterionCorrections = parseCriterionCorrections(
    common.data.criterionCorrections,
  );
  if (criterionCorrections === null)
    return { status: "error", code: "invalid" };
  let reasonInput;
  if (common.data.reasonKind === "standard") {
    if (typeof raw.reasonCode !== "string")
      return { status: "error", code: "invalid" };
    reasonInput = {
      kind: "standard" as const,
      code: raw.reasonCode,
      catalogVersion: Number(raw.reasonCatalogVersion),
      note: common.data.reasonText,
    };
  } else if (common.data.reasonKind === "brain") {
    if (
      typeof raw.reasonItemId !== "string" ||
      typeof raw.reasonVersionId !== "string"
    )
      return { status: "error", code: "invalid" };
    reasonInput = {
      kind: "brain" as const,
      itemId: raw.reasonItemId,
      versionId: raw.reasonVersionId,
      note: common.data.reasonText,
    };
  } else {
    reasonInput = { kind: "custom" as const, text: common.data.reasonText };
  }
  const reason = validateCandidateReviewRejectionReason(reasonInput);
  if (!reason.ok) return { status: "error", code: "reason" };
  if (
    common.data.contextFirstReasonCode !==
    (reason.value.kind === "standard" ? reason.value.code : "")
  )
    return { status: "error", code: "invalid" };
  if (!options.allowedVersions.includes(common.data.contextSchemaVersion))
    return { status: "error", code: "invalid" };
  const context = toCandidateDecisionContext(
    common.data,
    Date.now(),
    common.data.strategyVersionId,
  );
  if (context === null) return { status: "error", code: "invalid" };

  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved: SourcingResultsDecisionView | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await switchReviewedCandidateToRejected(database, {
      roleId: common.data.roleId,
      runId: common.data.runId,
      resultId: common.data.resultId,
      candidacyId: common.data.candidacyId,
      profileSnapshotId: common.data.profileSnapshotId,
      strategyVersionId: common.data.strategyVersionId,
      expectedLockVersion: common.data.expectedLockVersion,
      expectedReviewActionId: common.data.expectedReviewActionId,
      idempotencyKey: common.data.idempotencyKey,
      context,
      criterionCorrections,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
      reason: reason.value,
    });
    if (result.outcome !== "rejected" && result.outcome !== "replayed") {
      const state = refusalState(result.outcome);
      if (state !== "conflict") return state;
      const decision = await existingDecision(database, actor, common.data);
      return {
        status: "error",
        code: "conflict",
        ...(decision === undefined ? {} : { existingDecision: decision }),
      };
    }
    // A Role Brain reason's text is not known here (the command snapshots it
    // from the item); the dialog fills it from the item it offered.
    saved = Object.freeze({
      action: "reject" as const,
      actorDisplayName: actor.displayName,
      actorMemberId: result.receipt.actorMemberId,
      note: reason.value.kind === "custom" ? null : reason.value.note,
      occurredAt: result.receipt.occurredAt.toISOString(),
      reasonText:
        reason.value.kind === "custom"
          ? reason.value.text
          : reason.value.kind === "standard"
            ? candidateReviewStandardReasonLabels[reason.value.code]
            : null,
    });
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
