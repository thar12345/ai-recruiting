"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import {
  approveReviewedCandidate,
  loadSourcingRunReviewFacets,
  rejectReviewedCandidate,
} from "@provena/application";
import {
  validateCandidateReviewRejectionReason,
  type CandidateReviewStandardReasonCode,
} from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import {
  candidateDecisionContextFieldNames,
  candidateDecisionContextFieldsSchema,
  toCandidateDecisionContext,
} from "@/features/roles/candidate-decision-context";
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
 */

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
  })
  .strict();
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

/** The English the reject command snapshots for each standard reason, so the
 * row can show the saved reason before the screen has re-read it. */
const standardReasonText = {
  already_done_exact_role: "Already done this exact role",
  tenure_too_long: "Tenure too long",
  too_junior: "Too junior",
  too_senior: "Too senior",
  wrong_industry: "Wrong industry",
} as const satisfies Record<CandidateReviewStandardReasonCode, string>;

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

function revalidateRole(roleId: string): void {
  try {
    // Approval changes this run's Ready count and Outreach's Role-wide Ready
    // pool; the shared Role layout covers both. A failure here must not hide
    // a decision that is already stored.
    revalidatePath(`/roles/${roleId}`, "layout");
  } catch {
    // The row shows the stored decision regardless.
  }
}

export async function approveCandidateFromResultsAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };
  const context = toCandidateDecisionContext(parsed.data, Date.now());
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
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "approved" && result.outcome !== "replayed") {
      if (result.outcome === "actor_forbidden")
        return { status: "error", code: "forbidden" };
      if (result.outcome === "run_superseded")
        return { status: "error", code: "superseded" };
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
      note: null,
      occurredAt: result.receipt.occurredAt.toISOString(),
      reasonText: null,
    });
    revalidateRole(parsed.data.roleId);
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function rejectCandidateFromResultsAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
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
  const context = toCandidateDecisionContext(common.data, Date.now());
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
      if (result.outcome === "reason_stale") {
        revalidateRole(common.data.roleId);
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
            ? standardReasonText[reason.value.code]
            : null,
    });
    revalidateRole(common.data.roleId);
    return { status: "success", decision: saved };
  } catch {
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", decision: saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
