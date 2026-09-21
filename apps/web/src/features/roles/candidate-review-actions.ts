"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import {
  approveReviewedCandidate,
  loadCandidateReviewQueue,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";

export type CandidateApprovalActionState =
  | { status: "idle" }
  | {
      status: "error";
      code: "invalid" | "conflict" | "forbidden" | "unavailable";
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
    expectedReviewDisposition: z.literal("pending"),
    idempotencyKey: z.uuid(),
  })
  .strict();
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
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved = false;
  let nextResultId: string | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await approveReviewedCandidate(database, {
      ...parsed.data,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "approved" && result.outcome !== "replayed") {
      if (result.outcome === "actor_forbidden")
        return { status: "error", code: "forbidden" };
      return {
        status: "error",
        code: [
          "idempotency_conflict",
          "state_conflict",
          "evidence_conflict",
        ].includes(result.outcome)
          ? "conflict"
          : "unavailable",
      };
    }
    saved = true;
    try {
      const queue = await loadCandidateReviewQueue(database, {
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId: parsed.data.roleId,
        runId: parsed.data.runId,
        resultId: parsed.data.resultId,
      });
      if (!("queue" in queue))
        return { status: "success", navigationUnavailable: true };
      nextResultId = queue.queue.nextResultId;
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
    `/roles/${parsed.data.roleId}/review?run=${parsed.data.runId}&candidate=${nextResultId ?? parsed.data.resultId}`,
  );
}
