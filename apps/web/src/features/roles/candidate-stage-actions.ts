"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { recordCandidateStage } from "@provena/application";
import { candidateStageTargets } from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  CandidateStageActionState,
  CandidateStageSavedView,
} from "@/features/roles/candidate-stage-action-state";

/**
 * PRO-349. Record a stage (scheduled, interviewing, offer) or a final outcome
 * (hired, offer declined, rejected by client) for an introduced candidate. The command writes through `record_candidate_stage`; the screen
 * stays on the page and refreshes the stage list.
 */

const keys = new Set([
  "roleId",
  "candidacyId",
  "toState",
  "expectedLockVersion",
  "occurredAt",
  "reason",
  "idempotencyKey",
]);
const schema = z
  .object({
    roleId: z.uuid(),
    candidacyId: z.uuid(),
    toState: z.enum(candidateStageTargets),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
    occurredAt: z.iso.datetime({ offset: true }),
    reason: z.string().max(4_000),
    idempotencyKey: z.uuid(),
  })
  .strict();

function revalidateCandidates(roleId: string): void {
  try {
    // A failure here must not hide a stage that is already stored.
    revalidatePath(`/roles/${roleId}/candidates`);
  } catch {
    // The row shows the stored result regardless.
  }
}

export async function recordCandidateStageAction(
  _state: CandidateStageActionState,
  formData: FormData,
): Promise<CandidateStageActionState> {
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

  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved: CandidateStageSavedView | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await recordCandidateStage(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      candidacyId: parsed.data.candidacyId,
      correlationId: randomUUID(),
      expectedLockVersion: parsed.data.expectedLockVersion,
      idempotencyKey: parsed.data.idempotencyKey,
      occurredAt: new Date(parsed.data.occurredAt),
      reason: parsed.data.reason,
      toState: parsed.data.toState,
    });
    if (result.outcome !== "recorded" && result.outcome !== "replayed") {
      switch (result.outcome) {
        case "actor_forbidden":
          return { status: "error", code: "forbidden" };
        case "state_conflict":
        case "idempotency_conflict":
          return { status: "error", code: "conflict" };
        case "illegal_transition":
          return { status: "error", code: "illegal" };
        case "role_inactive":
          return { status: "error", code: "roleInactive" };
        case "invalid_request":
          return { status: "error", code: "invalid" };
        default:
          return { status: "error", code: "unavailable" };
      }
    }
    saved = Object.freeze({
      candidacyId: result.receipt.candidacyId,
      occurredAt: result.receipt.occurredAt.toISOString(),
      resultingLockVersion: result.receipt.resultingLockVersion,
      toState: result.receipt.toState,
    });
    revalidateCandidates(parsed.data.roleId);
    return { status: "success", saved };
  } catch {
    // A thrown error after a confirmed write must not read as a failed write.
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
