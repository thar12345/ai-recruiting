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
  candidateReviewRejectionReasonSeparator,
  candidateReviewStandardReasonCodes,
  candidateReviewStandardReasonLabels,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReasons,
  type CandidateReviewRejectionReasons,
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
import {
  parseRejectionReasons,
  rejectionReasonsField,
} from "@/features/roles/candidate-rejection-reasons";
import type { SourcingResultsDecisionView } from "@/features/roles/sourcing-results-view-model";

/**
 * PRO-329. Approve and Reject from a results row. They write exactly what
 * `approve_reviewed_candidate` and `reject_reviewed_candidate` write, and stay
 * on the page: a confirmed save returns the stored decision for the row to
 * show. Nothing here redirects or refreshes a page.
 *
 * PRO-344: each submission also carries where the row sat (see
 * `candidate-decision-context.ts`). The form is validated against the same
 * closed vocabularies the database re-checks, and the dwell time is computed
 * here from the client's `shownAt` against this server's clock.
 *
 * PRO-346: an approval states its reason as a rejection does. The dialog posts
 * the tags in pick order, comma-joined, with the catalogue version and the note.
 *
 * PRO-518: a rejection carries any number of reasons, standards and Role Brain
 * anti-patterns mixed, as one JSON field in pick order, plus an optional note
 * (`reasonText`); with no reason, the text is a custom reason.
 *
 * PRO-347: both also carry the Member's per-criterion verdict corrections as
 * one JSON field, `"[]"` when there are none. The database checks each against
 * the evaluation the decision is fenced to.
 */

/**
 * What the caller fixes. A form whose context is another version than the
 * caller allows is invalid, so one surface cannot post another's shape. The
 * chat's pack panel, the one caller, allows version 5 only.
 */
export type CandidateDecisionSubmissionOptions = Readonly<{
  allowedVersions: readonly string[];
}>;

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
const rejectionKeys = new Set([...keys, rejectionReasonsField, "reasonText"]);
const rejectionSchema = schema.extend({
  [rejectionReasonsField]: z.string(),
  reasonText: z.string(),
});

export async function existingDecision(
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
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** The words saved for a rejection. A Role Brain reason's text is not known
 * here (the command snapshots it from the item), so a rejection that cites one
 * has none and the dialog fills it from the items it offered. */
export function savedReasonText(
  reason: CandidateReviewRejectionReasons,
): string | null {
  if (reason.kind === "custom") return reason.text;
  const labels: string[] = [];
  for (const pick of reason.reasons) {
    if (pick.kind !== "standard") return null;
    labels.push(candidateReviewStandardReasonLabels[pick.code]);
  }
  return labels.join(candidateReviewRejectionReasonSeparator);
}

export async function submitCandidateRejection(
  formData: FormData,
  options: CandidateDecisionSubmissionOptions,
): Promise<CandidateDecisionActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== rejectionKeys.size ||
    submitted.some(
      (key) => !rejectionKeys.has(key) || formData.getAll(key).length !== 1,
    )
  )
    return { status: "error", code: "invalid" };
  const common = rejectionSchema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!common.success) return { status: "error", code: "invalid" };
  const criterionCorrections = parseCriterionCorrections(
    common.data.criterionCorrections,
  );
  const picks = parseRejectionReasons(common.data.rejectionReasons);
  if (criterionCorrections === null || picks === null)
    return { status: "error", code: "invalid" };
  const reason = validateCandidateReviewRejectionReasons({
    reasons: picks,
    text: common.data.reasonText,
  });
  if (!reason.ok) return { status: "error", code: "reason" };
  // The first pick is the Member's own, even if it was unpicked later, so it
  // need not be among the saved reasons; it is a standard's code, or none when
  // the first pick was a Role Brain item or nothing was picked.
  if (
    common.data.contextFirstReasonCode !== "" &&
    !(candidateReviewStandardReasonCodes as readonly string[]).includes(
      common.data.contextFirstReasonCode,
    )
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
      if (result.outcome === "reason_stale")
        return { status: "error", code: "stale_reason" };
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
        return {
          status: "error",
          code: "conflict",
          ...(decision === undefined ? {} : { existingDecision: decision }),
        };
      }
      return { status: "error", code: "refused" };
    }
    if (!("receipt" in result)) return { status: "error", code: "unavailable" };
    saved = Object.freeze({
      action: "reject" as const,
      actorDisplayName: actor.displayName,
      actorMemberId: result.receipt.actorMemberId,
      note: reason.value.kind === "custom" ? null : reason.value.note,
      occurredAt: result.receipt.occurredAt.toISOString(),
      reasonText: savedReasonText(reason.value),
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
