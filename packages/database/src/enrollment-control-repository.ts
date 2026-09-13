import type {
  EnrollmentControlClaim,
  EnrollmentControlOperatorAttention,
  EnrollmentControlRecovery,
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

async function rows(run: () => Promise<unknown>): Promise<readonly unknown[]> {
  try {
    const value = await run();
    if (Array.isArray(value)) return value;
  } catch {
    throw new EnrollmentControlRepositoryError("query_failed");
  }
  throw new EnrollmentControlRepositoryError("invalid_result");
}

async function one(
  run: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  const value = await rows(run);
  const row = value.length === 1 ? record(value[0]) : null;
  if (row === null)
    throw new EnrollmentControlRepositoryError("invalid_result");
  return row;
}

function safeGeneration(value: unknown): value is bigint {
  return (
    typeof value === "bigint" &&
    value >= BigInt(1) &&
    value <= BigInt(Number.MAX_SAFE_INTEGER)
  );
}

function claim(row: Record<string, unknown>): EnrollmentControlClaim {
  const outcome = row["outcome"];
  if (
    outcome === "already_settled" ||
    outcome === "in_flight" ||
    outcome === "ineligible" ||
    outcome === "not_found" ||
    outcome === "operator_required" ||
    outcome === "predecessor_unresolved" ||
    outcome === "retry" ||
    outcome === "scope_unavailable"
  ) {
    return Object.freeze({ outcome });
  }
  if (
    outcome !== "claimed" ||
    (row["kind"] !== "stop" && row["kind"] !== "resume") ||
    (row["claimMode"] !== "perform" && row["claimMode"] !== "reconcile") ||
    typeof row["cause"] !== "string" ||
    !safeGeneration(row["controlGeneration"]) ||
    !safeGeneration(row["ownerGeneration"]) ||
    !safeGeneration(row["effectGeneration"]) ||
    typeof row["controlRequestId"] !== "string" ||
    typeof row["effectClaimToken"] !== "string" ||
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
    claimMode: row["claimMode"],
    controlGeneration: Number(row["controlGeneration"]),
    controlRequestId: row["controlRequestId"],
    correlationId: row["correlationId"],
    effectClaimToken: row["effectClaimToken"],
    effectGeneration: Number(row["effectGeneration"]),
    kind: row["kind"],
    leadEmail: row["leadEmail"],
    outcome,
    ownerGeneration: Number(row["ownerGeneration"]),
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
    admit: async () => Object.freeze({ outcome: "unavailable" as const }),
    async claimEnrollmentControl(input) {
      return claim(
        await one(
          () => execute`select outcome, transition_id as "transitionId",
            kind, cause, control_generation as "controlGeneration",
            control_request_id as "controlRequestId",
            owner_generation as "ownerGeneration",
            effect_claim_token as "effectClaimToken",
            effect_generation as "effectGeneration", claim_mode as "claimMode",
            provider_connection_id as "providerConnectionId",
            provider_campaign_id as "providerCampaignId",
            provider_campaign_external_id as "providerCampaignExternalId",
            lead_email as "leadEmail", correlation_id as "correlationId"
          from private.claim_enrollment_control_request(
            ${input.transitionId}::uuid, ${input.workerId}::text,
            ${input.claimToken}::uuid, ${input.effectToken}::uuid,
            ${input.leaseSeconds}::integer)`,
        ),
      );
    },
    async listEnrollmentControlRecovery(limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500)
        throw new EnrollmentControlRepositoryError("invalid_result");
      const result = await rows(
        () => execute`select transition_id as "transitionId",
          recovery_kind as "recoveryKind"
        from private.list_enrollment_control_recovery(${limit}::integer)`,
      );
      return Object.freeze(
        result.map((value): EnrollmentControlRecovery => {
          const row = record(value);
          if (
            row === null ||
            typeof row["transitionId"] !== "string" ||
            row["recoveryKind"] !== "process"
          ) {
            throw new EnrollmentControlRepositoryError("invalid_result");
          }
          return Object.freeze({
            recoveryKind: row["recoveryKind"],
            transitionId: row["transitionId"],
          });
        }),
      );
    },
    async listEnrollmentControlOperatorAttention(limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500)
        throw new EnrollmentControlRepositoryError("invalid_result");
      const result = await rows(
        () => execute`select transition_id as "transitionId"
        from private.list_enrollment_control_operator_attention(${limit}::integer)`,
      );
      return Object.freeze(
        result.map((value): EnrollmentControlOperatorAttention => {
          const row = record(value);
          if (row === null || typeof row["transitionId"] !== "string")
            throw new EnrollmentControlRepositoryError("invalid_result");
          return Object.freeze({ transitionId: row["transitionId"] });
        }),
      );
    },
    async markEnrollmentControlDispatched(input) {
      const row = await one(
        () => execute`select private.mark_enrollment_control_request_dispatched(
          ${input.transitionId}::uuid, ${input.claimToken}::uuid) as outcome`,
      );
      if (
        row["outcome"] !== "dispatched" &&
        row["outcome"] !== "ineligible" &&
        row["outcome"] !== "stale_claim"
      )
        throw new EnrollmentControlRepositoryError("invalid_result");
      return row["outcome"];
    },
    async recordEnrollmentControlFailure(input) {
      const row = await one(
        () => execute`select private.record_enrollment_control_failure(
          ${input.transitionId}::uuid, ${input.claimToken}::uuid,
          ${input.errorCode}::text, ${input.permanent}::boolean) as outcome`,
      );
      if (
        row["outcome"] !== "invalid_request" &&
        row["outcome"] !== "not_found" &&
        row["outcome"] !== "operator_required" &&
        row["outcome"] !== "retry" &&
        row["outcome"] !== "stale_claim"
      )
        throw new EnrollmentControlRepositoryError("invalid_result");
      return row["outcome"];
    },
    async releaseEnrollmentControlClaim(input) {
      const row = await one(
        () => execute`select private.release_enrollment_control_request(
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
