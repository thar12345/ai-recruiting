import {
  parseRequestCandidateEnrichmentResult,
  type RequestCandidateEnrichmentCommand,
  type SourcingEnrichmentRequestStore,
} from "@provena/application";

export type SourcingEnrichmentRequestQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

function singleResult(rows: unknown, createError: ErrorFactory): unknown {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0] === null ||
    typeof rows[0] !== "object" ||
    Object.keys(rows[0]).length !== 1 ||
    !("result" in rows[0])
  )
    throw createError();
  return rows[0].result;
}

/** Web-only manual enrichment request; every answer is parsed against its closed contract. */
export function createSourcingEnrichmentRequestRepository(
  execute: SourcingEnrichmentRequestQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Invalid candidate enrichment request database result."),
): SourcingEnrichmentRequestStore {
  return Object.freeze({
    async requestCandidateEnrichment(
      command: RequestCandidateEnrichmentCommand,
    ) {
      const value = singleResult(
        await execute`select private.request_candidate_enrichment(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.runId}::uuid,
          ${command.resultId}::uuid,
          ${command.expectedPriceMilliCredits}::bigint,
          ${command.expectedScoringReservationMilliUsd}::bigint,
          ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid
        ) as result`,
        createError,
      );
      try {
        return parseRequestCandidateEnrichmentResult(value);
      } catch {
        throw createError();
      }
    },
  });
}
