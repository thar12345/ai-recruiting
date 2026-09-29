"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import {
  approveReviewedCandidate,
  loadCandidateReviewDetail,
  loadCandidateReviewQueue,
  rejectReviewedCandidate,
  skipReviewedCandidate,
} from "@provena/application";
import { validateCandidateReviewRejectionReason } from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";

export type CandidateApprovalActionState =
  | { status: "idle" }
  | {
      status: "error";
      code:
        | "invalid"
        | "conflict"
        | "forbidden"
        /** S5a (PRO-303): this run has a completed child in its lineage. */
        | "superseded"
        | "unavailable";
      existingDecision?: Readonly<{
        action: "approve" | "reject";
        reason: string | null;
      }>;
    }
  | { status: "success"; navigationUnavailable?: boolean };
export type CandidateRejectionActionState =
  | { status: "idle" }
  | {
      status: "error";
      code:
        | "invalid"
        | "reason"
        | "stale_reason"
        | "conflict"
        | "refused"
        | "forbidden"
        /** S5a (PRO-303): this run has a completed child in its lineage. */
        | "superseded"
        | "unavailable";
      existingDecision?: Readonly<{
        action: "approve" | "reject";
        reason: string | null;
      }>;
    }
  | { status: "success"; navigationUnavailable?: boolean };
export type CandidateSkipActionState =
  | { status: "idle" }
  | {
      status: "error";
      code:
        | "invalid"
        | "conflict"
        | "forbidden"
        | "refused"
        /** S5a (PRO-303): this run has a completed child in its lineage. */
        | "superseded"
        | "unavailable";
      existingDecision?: Readonly<{
        action: "approve" | "reject";
        reason: string | null;
      }>;
    }
  | { status: "success"; navigationUnavailable?: boolean };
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
  "pass",
  "afterResultId",
]);
const schema = z
  .object({
    roleId: z.uuid(),
    runId: z.uuid(),
    resultId: z.uuid(),
    candidacyId: z.uuid(),
    profileSnapshotId: z.uuid(),
    strategyVersionId: z.uuid(),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
    expectedReviewDisposition: z.enum(["pending", "skipped"]),
    idempotencyKey: z.uuid(),
    pass: z.enum(["pending", "skipped"]),
    afterResultId: z.union([z.uuid(), z.literal("")]),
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

async function existingDecision(
  database: Database,
  actor: Readonly<{ id: string; authUserId: string }>,
  target: Readonly<{ roleId: string; runId: string; resultId: string }>,
) {
  try {
    const detail = await loadCandidateReviewDetail(database, {
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      ...target,
    });
    if (detail.outcome !== "loaded" || detail.detail.decision === null)
      return undefined;
    const sourceText = detail.detail.decision.feedback?.sourceText ?? null;
    const note = detail.detail.decision.feedback?.note ?? null;
    return {
      action: detail.detail.decision.action,
      reason:
        sourceText === null
          ? note
          : note === null
            ? sourceText
            : `${sourceText} — ${note}`,
    } as const;
  } catch {
    return undefined;
  }
}
export async function approveReviewedCandidateAction(
  _state: CandidateApprovalActionState,
  formData: FormData,
): Promise<CandidateApprovalActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (k) => !k.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((k) => !keys.has(k) || formData.getAll(k).length !== 1)
  )
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((k) => [k, formData.get(k)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };
  if (parsed.data.pass === "pending" && parsed.data.afterResultId !== "")
    return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved = false;
  let nextResultId: string | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const { pass, afterResultId, ...mutation } = parsed.data;
    void afterResultId;
    const result = await approveReviewedCandidate(database, {
      ...mutation,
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
    saved = true;
    try {
      // Approval changes both this run's Ready count and Outreach's Role-wide
      // Ready pool. Invalidate the shared Role layout before the follow-up read
      // so a queue failure cannot leave either destination stale.
      revalidatePath(`/roles/${parsed.data.roleId}`, "layout");
    } catch {
      return { status: "success", navigationUnavailable: true };
    }
    try {
      const queue = await loadCandidateReviewQueue(database, {
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId: parsed.data.roleId,
        runId: parsed.data.runId,
        resultId: pass === "pending" ? parsed.data.resultId : null,
        pass,
        afterResultId: pass === "skipped" ? parsed.data.resultId : null,
      });
      if (!("queue" in queue))
        return { status: "success", navigationUnavailable: true };
      nextResultId =
        pass === "pending"
          ? queue.queue.nextResultId
          : queue.queue.selectedResultId;
    } catch {
      return { status: "success", navigationUnavailable: true };
    }
  } catch {
    return saved
      ? { status: "success", navigationUnavailable: true }
      : { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  redirect(
    candidateReviewHref(parsed.data.roleId, {
      runId: parsed.data.runId,
      pass: parsed.data.pass,
      afterResultId:
        parsed.data.pass === "skipped" ? parsed.data.resultId : null,
      candidateId: nextResultId ?? parsed.data.resultId,
    }),
  );
}

export async function skipReviewedCandidateAction(
  _state: CandidateSkipActionState,
  formData: FormData,
): Promise<CandidateSkipActionState> {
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
  if (parsed.data.pass === "pending" && parsed.data.afterResultId !== "")
    return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved = false;
  let nextResultId: string | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const { pass, afterResultId, ...mutation } = parsed.data;
    void afterResultId;
    const result = await skipReviewedCandidate(database, {
      ...mutation,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "skipped" && result.outcome !== "replayed") {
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
        code:
          result.outcome === "invalid_request"
            ? "invalid"
            : conflict
              ? "conflict"
              : "refused",
        ...(decision === undefined ? {} : { existingDecision: decision }),
      };
    }
    saved = true;
    try {
      const queue = await loadCandidateReviewQueue(database, {
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId: parsed.data.roleId,
        runId: parsed.data.runId,
        resultId: pass === "pending" ? parsed.data.resultId : null,
        pass,
        afterResultId: pass === "skipped" ? parsed.data.resultId : null,
      });
      if (!("queue" in queue))
        return { status: "success", navigationUnavailable: true };
      nextResultId =
        pass === "pending"
          ? queue.queue.nextResultId
          : queue.queue.selectedResultId;
    } catch {
      return { status: "success", navigationUnavailable: true };
    }
    revalidatePath(`/roles/${parsed.data.roleId}`, "layout");
  } catch {
    return saved
      ? { status: "success", navigationUnavailable: true }
      : { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  redirect(
    candidateReviewHref(parsed.data.roleId, {
      runId: parsed.data.runId,
      pass: parsed.data.pass,
      afterResultId:
        parsed.data.pass === "skipped" ? parsed.data.resultId : null,
      candidateId: nextResultId,
    }),
  );
}

export async function rejectReviewedCandidateAction(
  _state: CandidateRejectionActionState,
  formData: FormData,
): Promise<CandidateRejectionActionState> {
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
  if (common.data.pass === "pending" && common.data.afterResultId !== "")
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

  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved = false;
  let nextResultId: string | null = null;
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
        revalidatePath(`/roles/${common.data.roleId}`, "layout");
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
    saved = true;
    try {
      const queue = await loadCandidateReviewQueue(database, {
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId: common.data.roleId,
        runId: common.data.runId,
        resultId: common.data.pass === "pending" ? common.data.resultId : null,
        pass: common.data.pass,
        afterResultId:
          common.data.pass === "skipped" ? common.data.resultId : null,
      });
      if (!("queue" in queue))
        return { status: "success", navigationUnavailable: true };
      nextResultId =
        common.data.pass === "pending"
          ? queue.queue.nextResultId
          : queue.queue.selectedResultId;
    } catch {
      return { status: "success", navigationUnavailable: true };
    }
    revalidatePath(`/roles/${common.data.roleId}`, "layout");
  } catch {
    return saved
      ? { status: "success", navigationUnavailable: true }
      : { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  redirect(
    candidateReviewHref(common.data.roleId, {
      runId: common.data.runId,
      pass: common.data.pass,
      afterResultId:
        common.data.pass === "skipped" ? common.data.resultId : null,
      candidateId: nextResultId ?? common.data.resultId,
    }),
  );
}
