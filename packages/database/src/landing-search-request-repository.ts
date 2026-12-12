import {
  readLandingSearchRequest,
  type LandingSearchIntakePort,
  type LandingSearchDeliveryPort,
} from "@provena/application";

import {
  readMember,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export function createLandingSearchRequestRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): LandingSearchIntakePort & LandingSearchDeliveryPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    enqueueLandingSearchRequest: (requestId, correlationId, request) =>
      run(async () => {
        const { value } = readSingleRow(
          await execute`select private.enqueue_landing_search_request(
        ${requestId}::uuid, ${correlationId}::uuid, ${JSON.stringify(request)}::jsonb) as value`,
          ["value"],
        );
        if (
          typeof value === "object" &&
          value !== null &&
          "outcome" in value &&
          value.outcome === "accepted"
        ) {
          const row = readRecord(value, ["outcome", "outboxEventId"]);
          return {
            outcome: "accepted",
            outboxEventId: readUuid(row.outboxEventId),
          };
        }
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "duplicate",
            "conflict",
            "rate_limited",
            "invalid",
          ] as const),
        };
      }),
    claimLandingSearchRequest: (requestId, claimToken, channelId) =>
      run(async () => {
        const { value } = readSingleRow(
          await execute`select private.claim_landing_search_request(
        ${requestId}::uuid, ${claimToken}::uuid, ${channelId}::text, true) as value`,
          ["value"],
        );
        if (value === null) return null;
        const row = readRecord(value, ["requestId", "request"]);
        return {
          requestId: readUuid(row.requestId),
          request: readLandingSearchRequest(row.request),
        };
      }),
    settleLandingSearchRequest: (
      requestId,
      claimToken,
      status,
      messageTs,
      retryAfterSeconds,
    ) =>
      run(async () => {
        const { value } = readSingleRow(
          await execute`select private.settle_landing_search_request(
        ${requestId}::uuid, ${claimToken}::uuid, ${status}::text, ${messageTs ?? null}::text,
        ${retryAfterSeconds ?? null}::integer) as value`,
          ["value"],
        );
        return readMember(value, ["settled", "claim_lost"] as const);
      }),
  };
}
