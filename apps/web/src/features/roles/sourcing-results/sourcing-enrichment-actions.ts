"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  requestCandidateEnrichment,
  type RequestCandidateEnrichmentCommandResult,
  type RequestCandidateEnrichmentErrorCode,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { requestCandidateEnrichmentRequestSchema } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type {
  SourcingEnrichmentActionErrorCode,
  SourcingEnrichmentActionState,
} from "@/features/roles/sourcing-results/sourcing-results-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

const fieldNames = new Set([
  "expectedPriceMilliCredits",
  "expectedScoringReservationMilliUsd",
  "idempotencyKey",
  "resultId",
  "roleId",
  "runId",
]);

const errorCodes = {
  sourcing_enrichment_request_already_enriched: "already_enriched",
  sourcing_enrichment_request_forbidden: "forbidden",
  sourcing_enrichment_request_idempotency_conflict: "invalid",
  sourcing_enrichment_request_in_progress: "in_progress",
  sourcing_enrichment_request_inactive: "inactive",
  sourcing_enrichment_request_invalid_request: "invalid",
  sourcing_enrichment_request_not_eligible: "not_eligible",
  sourcing_enrichment_request_not_found: "not_found",
  sourcing_enrichment_request_not_latest: "not_latest",
  sourcing_enrichment_request_policy_unavailable: "policy_unavailable",
  sourcing_enrichment_request_price_changed: "price_changed",
  sourcing_enrichment_request_replacement_exhausted: "replacement_exhausted",
  sourcing_enrichment_request_run_active: "run_active",
  sourcing_enrichment_request_suppressed: "suppressed",
  sourcing_enrichment_request_unavailable: "unavailable",
} as const satisfies Record<
  RequestCandidateEnrichmentErrorCode,
  SourcingEnrichmentActionErrorCode
>;

function exactInput(formData: FormData) {
  const names = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    names.length !== fieldNames.size ||
    names.some(
      (key) => !fieldNames.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  const entries = names.map((name) => [name, formData.get(name)] as const);
  if (entries.some(([, value]) => typeof value !== "string")) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

/** Only a canonical positive integer string is a price; anything else is refused. */
function milliAmount(value: string): number | null {
  return /^[1-9]\d{0,7}$/u.test(value) ? Number(value) : null;
}

function failed(
  code: SourcingEnrichmentActionErrorCode,
  correlationId: string,
): SourcingEnrichmentActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

async function withDatabase<T>(
  correlationId: string,
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_enrichment_request_unavailable",
    );
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function applicationError(
  result: RequestCandidateEnrichmentCommandResult & { ok: false },
  correlationId: string,
): SourcingEnrichmentActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  return failed(errorCodes[result.error.code], correlationId);
}

/**
 * Request one Person Enrich for an exact result. The actor comes from the
 * session, and the database re-prices, rechecks suppression and refuses a
 * quote the browser no longer holds.
 */
export async function requestCandidateEnrichmentAction(
  _previous: SourcingEnrichmentActionState,
  formData: FormData,
): Promise<SourcingEnrichmentActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData);
  if (raw === null) return failed("invalid", correlationId);
  const parsed = requestCandidateEnrichmentRequestSchema.safeParse({
    expectedPriceMilliCredits: milliAmount(raw.expectedPriceMilliCredits ?? ""),
    expectedScoringReservationMilliUsd: milliAmount(
      raw.expectedScoringReservationMilliUsd ?? "",
    ),
    idempotencyKey: raw.idempotencyKey,
    resultId: raw.resultId,
    roleId: raw.roleId,
    runId: raw.runId,
  });
  if (!parsed.success) return failed("invalid", correlationId);

  const result = await withDatabase(correlationId, (database) =>
    requestCandidateEnrichment(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      ...parsed.data,
    }),
  );
  if (result === null) return failed("unavailable", correlationId);
  if (!result.ok) return applicationError(result, correlationId);

  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return Object.freeze({
    generation: result.enrichment.generation,
    outcome: result.outcome,
    resultId: parsed.data.resultId,
    status: "success",
  });
}
