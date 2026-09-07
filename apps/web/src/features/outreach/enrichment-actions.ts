"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import {
  enrichmentRetryUuidSchema,
  parseEnrichmentRetryRequest,
  projectEnrichmentRetryResult,
  type EnrichmentRetryActionState,
} from "./enrichment-action-state";

const scopeSchema = z.object({
  outcome: z.literal("loaded"),
  snapshot: z.object({
    base: z.object({
      roleId: enrichmentRetryUuidSchema,
      campaignId: enrichmentRetryUuidSchema,
      companyId: enrichmentRetryUuidSchema,
    }),
    batches: z.object({
      kind: z.literal("available"),
      value: z.array(z.object({ batchId: enrichmentRetryUuidSchema })),
    }),
  }),
});

/** Unmounted until PUB-09 binds the current M7 facet. The database remains the Retry eligibility authority. */
export async function retryEnrichmentBatchAction(
  _previous: EnrichmentRetryActionState,
  formData: FormData,
): Promise<EnrichmentRetryActionState> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 4 ||
    keys.some((key) => formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid_request", request: null };
  const generation = formData.get("expectedGeneration");
  const request = parseEnrichmentRetryRequest({
    ...Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
    expectedGeneration:
      typeof generation === "string" &&
      /^(0|[1-9][0-9]{0,15})$/u.test(generation)
        ? Number(generation)
        : generation,
  });
  if (request === null)
    return { status: "error", code: "invalid_request", request: null };
  let database: Database | undefined;
  let state: EnrichmentRetryActionState = { status: "unconfirmed", request };
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const actorPair = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const snapshot = await database.loadCampaignMembersSnapshot({
      ...actorPair,
      roleId: request.roleId,
      offset: 0,
      limit: 1,
    });
    if (snapshot.outcome === "actor_forbidden")
      return { status: "error", code: "actor_forbidden", request };
    if (snapshot.outcome === "role_not_found")
      return { status: "error", code: "not_found", request };
    const scope = scopeSchema.safeParse(snapshot);
    if (
      !scope.success ||
      scope.data.snapshot.base.roleId !== request.roleId ||
      new Set(scope.data.snapshot.batches.value.map((batch) => batch.batchId))
        .size !== scope.data.snapshot.batches.value.length
    )
      return { status: "unconfirmed", request };
    // The protected reader supplies ALL batches for this exact Role/campaign,
    // independently of the one-row Members page. M4 freezes batch.campaign_id.
    if (
      !scope.data.snapshot.batches.value.some(
        (batch) => batch.batchId === request.batchId,
      )
    )
      return { status: "error", code: "not_found", request };
    // Do not reject archived/current-generation changes here: SQL resolves exact
    // committed replay before lifecycle and rechecks new intent under its locks.
    state = projectEnrichmentRetryResult(
      await database.retryEnrichmentBatch({
        ...actorPair,
        batchId: request.batchId,
        expectedGeneration: request.expectedGeneration,
        idempotencyKey: request.idempotencyKey,
        correlationId: randomUUID(),
      }),
      request,
    );
  } catch {
    // A transport or unreadable result cannot establish whether the write committed.
    state = { status: "unconfirmed", request };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (
    state.status === "success" ||
    (state.status === "error" && state.code === "stale_generation")
  ) {
    try {
      revalidatePath(`/roles/${request.roleId}/outreach`);
    } catch {
      // Refresh failure cannot erase an already-confirmed database outcome.
    }
  }
  return state;
}
