import "server-only";
import { randomUUID } from "node:crypto";
import {
  approveReviewedCandidate,
  loadSourcingRunReviewFacets,
  rejectReviewedCandidate,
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
  criterionCorrectionsField,
  parseCriterionCorrections,
} from "@/features/roles/criterion-verdict-corrections";
import type { SourcingResultsDecisionView } from "@/features/roles/sourcing-results-view-model";

/**
 * PRO-329. Approve and Reject from a results row. They write exactly what
 * `approve_reviewed_candidate` and `reject_reviewed_candidate` write, and stay
 * on the page: a confirmed save
 * returns the stored decision for the row to show, and the screen refreshes to
 * reconcile counts. Nothing here redirects.
 *
 * PRO-344: each submission also carries where the row sat (see
 * `candidate-decision-context.ts`). The form is validated against the same
 * closed vocabularies the database re-checks, and the dwell time is computed
 * here from the client's `shownAt` against this server's clock.
 *
 * PRO-346: an approval states its reason as a rejection does. The dialog posts
 * the tags in pick order, comma-joined, with the catalogue version and the note.
 *
 * PRO-347: both also carry the Member's per-criterion verdict corrections as
 * one JSON field, `"[]"` when there are none. The database checks each against
 * the evaluation the decision is fenced to.
 */

/**
 * What differs between the two places a candidate is decided from. The Sourcing
 * tab posts a version 2 or 3 context and refreshes its page; the chat's pack
 * panel posts version 5 and never refreshes, because the chat is not the page
 * that holds the counts. A form whose context is another version than the
 * caller allows is invalid, so one surface cannot post the other's shape.
 */
export type CandidateDecisionSubmissionOptions = Readonly<{
  allowedVersions: readonly string[];
  /** Reconciles the page the decision was made on, or null where none is. */
  refresh: (() => void) | null;
}>;

/** A failed refresh must not hide a decision that is already stored. */
function reconcile(options: CandidateDecisionSubmissionOptions): void {
  try {
    options.refresh?.();
  } catch {
    // The row shows the stored decision regardless.
  }
}

const keys = new Set([
  "roleId",
  "runId",
  "resultId",
  "candidacyId",
  "profileSnapshotId",
  "strategyVersionId",
  "expectedLockVersion",
  "expectedReviewDisposition",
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
    expectedReviewDisposition: z.enum(["pending", "skipped"]),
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

async function existingDecision(
  database: Database,
  actor: Readonly<{ id: string; authUserId: string }>,
  target: Readonly<{ roleId: string; runId: string; resultId: string }>,
) {
  try {
    const facets = await loadSourcingRunReviewFacets(database, {
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId: target.roleId,
      runId: target.runId,
      resultIds: [target.resultId],
      includeProfiles: false,
      includeCriteria: false,
    });
    if (facets.outcome !== "loaded") return undefined;
    const decision =
      facets.rows.find((row) => row.resultId === target.resultId)?.decision ??
      null;
    if (decision === null) return undefined;
    return {
      action: decision.action,
      reason:
        decision.feedback === null
          ? null
          : decision.feedback.note === null
            ? decision.feedback.sourceText
            : `${decision.feedback.sourceText} — ${decision.feedback.note}`,
    } as const;
  } catch {
    return undefined;
  }
}

export async function submitCandidateApproval(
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
  // The first pick is the Member's own, even if it was unpicked later, so it
  // need not be among the saved tags; it must still be a catalogue code.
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
    const result = await approveReviewedCandidate(database, {
      roleId: parsed.data.roleId,
      runId: parsed.data.runId,
      resultId: parsed.data.resultId,
      candidacyId: parsed.data.candidacyId,
      profileSnapshotId: parsed.data.profileSnapshotId,
      strategyVersionId: parsed.data.strategyVersionId,
      expectedLockVersion: parsed.data.expectedLockVersion,
      expectedReviewDisposition: parsed.data.expectedReviewDisposition,
      idempotencyKey: parsed.data.idempotencyKey,
      context,
      criterionCorrections,
      reason: reason.value,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "approved" && result.outcome !== "replayed") {
      if (result.outcome === "actor_forbidden")
        return { status: "error", code: "forbidden" };
      if (result.outcome === "run_superseded")
        return { status: "error", code: "superseded" };
      if (result.outcome === "suppressed")
        return { status: "error", code: "suppressed" };
      if (
        result.outcome === "reason_required" ||
        result.outcome === "reason_invalid" ||
        result.outcome === "reason_too_long"
      )
        return { status: "error", code: "reason" };
      const conflict = [
        "idempotency_conflict",
        "state_conflict",
        "evidence_conflict",
      ].includes(result.outcome);
      const decision = conflict
        ? await existingDecision(database, actor, parsed.data)
        : undefined;
      // The stored decision is another Member's or an earlier run's; the page
      // the Member is looking at is stale until it is read again.
      if (conflict) reconcile(options);
      return {
        status: "error",
        code: conflict ? "conflict" : "unavailable",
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
    reconcile(options);
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function submitCandidateRejection(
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
  // A rejection has one pick, so the first reason is that pick, or none for a
  // Role Brain or custom reason.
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
    const result = await rejectReviewedCandidate(database, {
      roleId: common.data.roleId,
      runId: common.data.runId,
      resultId: common.data.resultId,
      candidacyId: common.data.candidacyId,
      profileSnapshotId: common.data.profileSnapshotId,
      strategyVersionId: common.data.strategyVersionId,
      expectedLockVersion: common.data.expectedLockVersion,
      expectedReviewDisposition: common.data.expectedReviewDisposition,
      idempotencyKey: common.data.idempotencyKey,
      context,
      criterionCorrections,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
      reason: reason.value,
    });
    if (result.outcome !== "rejected" && result.outcome !== "replayed") {
      if (result.outcome === "actor_forbidden")
        return { status: "error", code: "forbidden" };
      if (result.outcome === "run_superseded")
        return { status: "error", code: "superseded" };
      if (result.outcome === "suppressed")
        return { status: "error", code: "suppressed" };
      if (result.outcome === "reason_stale") {
        reconcile(options);
        return { status: "error", code: "stale_reason" };
      }
      if (
        result.outcome === "reason_required" ||
        result.outcome === "reason_invalid" ||
        result.outcome === "reason_too_long"
      )
        return { status: "error", code: "reason" };
      if (
        [
          "idempotency_conflict",
          "state_conflict",
          "evidence_conflict",
        ].includes(result.outcome)
      ) {
        const decision = await existingDecision(database, actor, common.data);
        reconcile(options);
        return {
          status: "error",
          code: "conflict",
          ...(decision === undefined ? {} : { existingDecision: decision }),
        };
      }
      return { status: "error", code: "refused" };
    }
    if (!("receipt" in result)) return { status: "error", code: "unavailable" };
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
    reconcile(options);
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
