import type {
  SendingProviderStateRecoveryStore,
  SendingCampaignSnapshot,
} from "@provena/application";

export type SendingProviderStateQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("sending_provider_state_invalid_result");
  return value as Record<string, unknown>;
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value))
    throw new Error("sending_provider_state_invalid_result");
  return value.map(record);
}

function one(value: unknown): Record<string, unknown> {
  const result = rows(value);
  if (result.length !== 1)
    throw new Error("sending_provider_state_invalid_result");
  return result[0]!;
}

function uuid(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value))
    throw new Error("sending_provider_state_invalid_result");
  return value.toLowerCase();
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length < 1)
    throw new Error("sending_provider_state_invalid_result");
  return value;
}

function limit(value: number, maximum: number): void {
  if (!Number.isInteger(value) || value < 1 || value > maximum)
    throw new Error("sending_provider_state_invalid_input");
}

function day(snapshot: SendingCampaignSnapshot | null) {
  return snapshot?.day ?? null;
}

export function createSendingProviderStateRepository(
  execute: SendingProviderStateQueryExecutor,
): SendingProviderStateRecoveryStore {
  const query: SendingProviderStateQueryExecutor = async (
    strings,
    ...values
  ) => {
    try {
      return await execute(strings, ...values);
    } catch {
      throw new Error("sending_provider_state_query_failed");
    }
  };
  return Object.freeze({
    async reconcileSequenceCompletions(requestedLimit: number) {
      limit(requestedLimit, 100);
      const row = one(
        await query`
        select private.reconcile_sequence_completions(
          ${requestedLimit}::pg_catalog.int4
        ) as "completedCount"
      `,
      );
      if (
        !Number.isInteger(row.completedCount) ||
        (row.completedCount as number) < 0 ||
        (row.completedCount as number) > requestedLimit
      )
        throw new Error("sending_provider_state_invalid_result");
      return row.completedCount as number;
    },
    async listProviderCampaignRecoveryCandidates(
      requestedLimit: Parameters<
        SendingProviderStateRecoveryStore["listProviderCampaignRecoveryCandidates"]
      >[0],
    ) {
      limit(requestedLimit, 100);
      return Object.freeze(
        rows(
          await query`
          select candidate.provider_campaign_id::text as "providerCampaignId",
            candidate.provider_connection_id::text as "providerConnectionId",
            candidate.provider_external_id as "providerExternalId"
          from private.list_provider_campaign_recovery_candidates(
            ${requestedLimit}::pg_catalog.int4
          ) as candidate
        `,
        ).map((row) =>
          Object.freeze({
            providerCampaignId: uuid(row.providerCampaignId),
            providerConnectionId: uuid(row.providerConnectionId),
            providerExternalId: text(row.providerExternalId),
          }),
        ),
      );
    },

    async recordProviderCampaignRecovery(
      input: Parameters<
        SendingProviderStateRecoveryStore["recordProviderCampaignRecovery"]
      >[0],
    ) {
      if (
        !uuidPattern.test(input.providerCampaignId) ||
        !uuidPattern.test(input.correlationId) ||
        !Number.isFinite(input.now.valueOf()) ||
        (input.outcome === "observed") !== (input.snapshot !== null) ||
        (input.snapshot !== null &&
          input.snapshot.id !== input.providerExternalId)
      )
        throw new Error("sending_provider_state_invalid_input");
      const snapshot = input.snapshot;
      const expectedDay = day(snapshot);
      const row = one(
        await query`
        select recorded.outcome,
          recorded.transition_id::text as "transitionId",
          recorded.held_enrollments as "heldEnrollments"
        from private.record_provider_campaign_recovery(
          ${input.providerCampaignId}::pg_catalog.uuid,
          ${input.outcome}::pg_catalog.text,
          ${input.providerExternalId}::pg_catalog.text,
          ${snapshot?.status ?? null}::pg_catalog.text,
          ${snapshot?.dailyLimit ?? null}::pg_catalog.int4,
          ${snapshot?.dailyMaxLeads ?? null}::pg_catalog.int4,
          ${expectedDay?.policyDay ?? null}::date,
          ${expectedDay?.timezone ?? null}::pg_catalog.text,
          ${expectedDay?.from ?? null}::pg_catalog.text,
          ${expectedDay?.to ?? null}::pg_catalog.text,
          ${input.now}::pg_catalog.timestamptz,
          ${input.correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      if (
        ![
          "drift_paused",
          "deferred",
          "missing_held",
          "not_found",
          "observed",
          "stale",
        ].includes(String(row.outcome)) ||
        !Number.isInteger(row.heldEnrollments) ||
        (row.heldEnrollments as number) < 0
      )
        throw new Error("sending_provider_state_invalid_result");
      return Object.freeze({
        heldEnrollments: row.heldEnrollments as number,
        outcome: row.outcome as
          | "drift_paused"
          | "deferred"
          | "missing_held"
          | "not_found"
          | "observed"
          | "stale",
        transitionId: row.transitionId === null ? null : uuid(row.transitionId),
      });
    },

    async listSuppressedLeadRecoveryCandidates(
      requestedLimit: Parameters<
        SendingProviderStateRecoveryStore["listSuppressedLeadRecoveryCandidates"]
      >[0],
    ) {
      limit(requestedLimit, 200);
      return Object.freeze(
        rows(
          await query`
          select candidate.sequence_enrollment_id::text as "sequenceEnrollmentId",
            candidate.provider_campaign_id::text as "providerCampaignId",
            candidate.provider_connection_id::text as "providerConnectionId",
            candidate.provider_external_id as "providerExternalId",
            candidate.lead_email as "leadEmail"
          from private.list_suppressed_lead_recovery_candidates(
            ${requestedLimit}::pg_catalog.int4
          ) as candidate
        `,
        ).map((row) =>
          Object.freeze({
            leadEmail: text(row.leadEmail).toLowerCase(),
            providerCampaignId: uuid(row.providerCampaignId),
            providerConnectionId: uuid(row.providerConnectionId),
            providerExternalId: text(row.providerExternalId),
            sequenceEnrollmentId: uuid(row.sequenceEnrollmentId),
          }),
        ),
      );
    },

    async recordSuppressedLeadRecovery(
      input: Parameters<
        SendingProviderStateRecoveryStore["recordSuppressedLeadRecovery"]
      >[0],
    ) {
      if (
        !uuidPattern.test(input.sequenceEnrollmentId) ||
        !uuidPattern.test(input.providerCampaignId) ||
        !uuidPattern.test(input.correlationId) ||
        !Number.isFinite(input.now.valueOf())
      )
        throw new Error("sending_provider_state_invalid_input");
      const row = one(
        await query`
        select recorded.outcome,
          recorded.transition_id::text as "transitionId"
        from private.record_suppressed_lead_recovery(
          ${input.sequenceEnrollmentId}::pg_catalog.uuid,
          ${input.providerCampaignId}::pg_catalog.uuid,
          ${input.providerLeadId}::pg_catalog.text,
          ${input.observedState}::pg_catalog.text,
          ${input.now}::pg_catalog.timestamptz,
          ${input.correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      if (
        !["deferred", "observed_safe", "stale", "stop_queued"].includes(
          String(row.outcome),
        )
      )
        throw new Error("sending_provider_state_invalid_result");
      return Object.freeze({
        outcome: row.outcome as
          "deferred" | "observed_safe" | "stale" | "stop_queued",
        transitionId: row.transitionId === null ? null : uuid(row.transitionId),
      });
    },
  });
}
