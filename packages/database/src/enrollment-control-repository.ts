import type {
  EnrollmentControlClaim,
  EnrollmentControlStore,
} from "@provena/application";

export type EnrollmentControlQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export class EnrollmentControlRepositoryError extends Error {
  constructor(readonly code: "invalid_result" | "query_failed") {
    super(`Enrollment control repository failure: ${code}.`);
    this.name = "EnrollmentControlRepositoryError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function one(
  run: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  let rows: unknown;
  try {
    rows = await run();
  } catch {
    throw new EnrollmentControlRepositoryError("query_failed");
  }
  const row = Array.isArray(rows) && rows.length === 1 ? record(rows[0]) : null;
  if (row === null)
    throw new EnrollmentControlRepositoryError("invalid_result");
  return row;
}

function claim(row: Record<string, unknown>): EnrollmentControlClaim {
  const outcome = row["outcome"];
  if (
    outcome === "already_settled" ||
    outcome === "in_flight" ||
    outcome === "ineligible" ||
    outcome === "not_found" ||
    outcome === "scope_unavailable"
  ) {
    return Object.freeze({ outcome });
  }
  if (
    outcome !== "claimed" ||
    (row["kind"] !== "stop" && row["kind"] !== "resume") ||
    typeof row["cause"] !== "string" ||
    typeof row["controlGeneration"] !== "bigint" ||
    row["controlGeneration"] < BigInt(1) ||
    row["controlGeneration"] > BigInt(Number.MAX_SAFE_INTEGER) ||
    typeof row["providerConnectionId"] !== "string" ||
    typeof row["providerCampaignId"] !== "string" ||
    typeof row["providerCampaignExternalId"] !== "string" ||
    typeof row["leadEmail"] !== "string" ||
    typeof row["correlationId"] !== "string" ||
    typeof row["transitionId"] !== "string"
  ) {
    throw new EnrollmentControlRepositoryError("invalid_result");
  }
  return Object.freeze({
    cause: row["cause"],
    controlGeneration: Number(row["controlGeneration"]),
    correlationId: row["correlationId"],
    kind: row["kind"],
    leadEmail: row["leadEmail"],
    outcome,
    providerCampaignExternalId: row["providerCampaignExternalId"],
    providerCampaignId: row["providerCampaignId"],
    providerConnectionId: row["providerConnectionId"],
    transitionId: row["transitionId"],
  });
}

export function createEnrollmentControlRepository(
  execute: EnrollmentControlQueryExecutor,
): EnrollmentControlStore {
  return Object.freeze({
    async claimEnrollmentControl(input) {
      return claim(
        await one(
          () => execute`select outcome, transition_id as "transitionId",
            kind, cause, control_generation as "controlGeneration",
            provider_connection_id as "providerConnectionId",
            provider_campaign_id as "providerCampaignId",
            provider_campaign_external_id as "providerCampaignExternalId",
            lead_email as "leadEmail", correlation_id as "correlationId"
          from private.claim_enrollment_control_transition(
            ${input.transitionId}::uuid, ${input.workerId}::text,
            ${input.claimToken}::uuid, ${input.leaseSeconds}::integer)`,
        ),
      );
    },
    async markEnrollmentControlDispatched(input) {
      const row = await one(
        () => execute`select private.mark_enrollment_control_dispatched(
          ${input.transitionId}::uuid, ${input.claimToken}::uuid) as outcome`,
      );
      if (row["outcome"] !== "dispatched" && row["outcome"] !== "stale_claim")
        throw new EnrollmentControlRepositoryError("invalid_result");
      return row["outcome"];
    },
    async releaseEnrollmentControlClaim(input) {
      const row = await one(
        () => execute`select private.release_enrollment_control_claim(
          ${input.transitionId}::uuid, ${input.claimToken}::uuid) as outcome`,
      );
      if (row["outcome"] !== "released" && row["outcome"] !== "stale_claim")
        throw new EnrollmentControlRepositoryError("invalid_result");
      return row["outcome"];
    },
    async settleEnrollmentControl(input) {
      const readback = JSON.stringify({
        ...input.readback,
        observedAt: input.readback.observedAt.toISOString(),
      });
      const row = await one(() =>
        input.kind === "stop"
          ? execute`select outcome, unconfirmed_attempts as "unconfirmedAttempts"
              from private.record_enrollment_stopped(${input.transitionId}::uuid,
                ${input.claimToken}::uuid, ${input.controlGeneration}::bigint,
                ${readback}::jsonb)`
          : execute`select outcome, unconfirmed_attempts as "unconfirmedAttempts"
              from private.record_enrollment_resumed(${input.transitionId}::uuid,
                ${input.claimToken}::uuid, ${input.controlGeneration}::bigint,
                ${readback}::jsonb)`,
      );
      if (
        typeof row["outcome"] !== "string" ||
        typeof row["unconfirmedAttempts"] !== "number"
      )
        throw new EnrollmentControlRepositoryError("invalid_result");
      return Object.freeze({
        outcome: row["outcome"],
        unconfirmedAttempts: row["unconfirmedAttempts"],
      });
    },
  } satisfies EnrollmentControlStore);
}
