import {
  requestCandidateEnrichmentRequestSchema,
  requestCandidateEnrichmentResultSchema,
  type RequestCandidateEnrichmentRequest,
  type RequestCandidateEnrichmentResult,
} from "@provena/contracts";

export type RequestCandidateEnrichmentCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
}> &
  RequestCandidateEnrichmentRequest;

export type RequestCandidateEnrichmentPortResult =
  RequestCandidateEnrichmentResult;

export interface SourcingEnrichmentRequestStore {
  readonly requestCandidateEnrichment: (
    command: RequestCandidateEnrichmentCommand,
  ) => Promise<RequestCandidateEnrichmentPortResult>;
}

export type RequestCandidateEnrichmentErrorCode =
  | "sourcing_enrichment_request_already_enriched"
  | "sourcing_enrichment_request_forbidden"
  | "sourcing_enrichment_request_idempotency_conflict"
  | "sourcing_enrichment_request_in_progress"
  | "sourcing_enrichment_request_inactive"
  | "sourcing_enrichment_request_invalid_request"
  | "sourcing_enrichment_request_not_eligible"
  | "sourcing_enrichment_request_not_found"
  | "sourcing_enrichment_request_not_latest"
  | "sourcing_enrichment_request_policy_unavailable"
  | "sourcing_enrichment_request_price_changed"
  | "sourcing_enrichment_request_replacement_exhausted"
  | "sourcing_enrichment_request_run_active"
  | "sourcing_enrichment_request_suppressed"
  | "sourcing_enrichment_request_unavailable";

export type RequestedCandidateEnrichment = Readonly<{
  completionRevision: number;
  enrichmentWorkItemId: string;
  generation: 1 | 2;
}>;

export type RequestCandidateEnrichmentCommandResult =
  | Readonly<{
      enrichment: RequestedCandidateEnrichment;
      ok: true;
      outcome: "replayed" | "requested";
    }>
  | Readonly<{
      error: Readonly<{
        code: RequestCandidateEnrichmentErrorCode;
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
      }>;
      ok: false;
    }>;

type FailureOutcome = Exclude<
  RequestCandidateEnrichmentResult["outcome"],
  "replayed" | "requested"
>;

const failureErrors = Object.freeze({
  already_enriched: {
    code: "sourcing_enrichment_request_already_enriched",
    kind: "conflict",
  },
  forbidden: {
    code: "sourcing_enrichment_request_forbidden",
    kind: "forbidden",
  },
  idempotency_conflict: {
    code: "sourcing_enrichment_request_idempotency_conflict",
    kind: "conflict",
  },
  in_progress: {
    code: "sourcing_enrichment_request_in_progress",
    kind: "conflict",
  },
  inactive: { code: "sourcing_enrichment_request_inactive", kind: "conflict" },
  not_eligible: {
    code: "sourcing_enrichment_request_not_eligible",
    kind: "conflict",
  },
  not_found: {
    code: "sourcing_enrichment_request_not_found",
    kind: "not_found",
  },
  not_latest: {
    code: "sourcing_enrichment_request_not_latest",
    kind: "conflict",
  },
  policy_unavailable: {
    code: "sourcing_enrichment_request_policy_unavailable",
    kind: "unavailable",
  },
  price_changed: {
    code: "sourcing_enrichment_request_price_changed",
    kind: "conflict",
  },
  replacement_exhausted: {
    code: "sourcing_enrichment_request_replacement_exhausted",
    kind: "conflict",
  },
  run_active: {
    code: "sourcing_enrichment_request_run_active",
    kind: "conflict",
  },
  suppressed: {
    code: "sourcing_enrichment_request_suppressed",
    kind: "conflict",
  },
} as const satisfies Record<
  FailureOutcome,
  Readonly<{
    code: RequestCandidateEnrichmentErrorCode;
    kind: "conflict" | "forbidden" | "not_found" | "unavailable";
  }>
>);

/** Repository parser: a database answer outside the closed contract is an error. */
export function parseRequestCandidateEnrichmentResult(
  value: unknown,
): RequestCandidateEnrichmentPortResult {
  const parsed = requestCandidateEnrichmentResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid candidate enrichment request response.");
  return parsed.data;
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function failure(
  code: RequestCandidateEnrichmentErrorCode,
  kind: "conflict" | "forbidden" | "not_found" | "unavailable" | "validation",
): RequestCandidateEnrichmentCommandResult {
  return Object.freeze({
    error: Object.freeze({ code, kind }),
    ok: false as const,
  });
}

/**
 * Request one server-priced Person Enrich for an exact eligible result. The
 * database decides price, eligibility, suppression and the one replacement.
 */
export async function requestCandidateEnrichment(
  store: SourcingEnrichmentRequestStore,
  command: RequestCandidateEnrichmentCommand,
): Promise<RequestCandidateEnrichmentCommandResult> {
  const keys = Object.keys(command).sort().join(",");
  if (
    keys !==
      "actorAuthUserId,actorMemberId,correlationId,expectedPriceMilliCredits,expectedScoringReservationMilliUsd,idempotencyKey,resultId,roleId,runId" ||
    !canonicalUuidPattern.test(command.actorAuthUserId) ||
    !canonicalUuidPattern.test(command.actorMemberId) ||
    !canonicalUuidPattern.test(command.correlationId) ||
    !requestCandidateEnrichmentRequestSchema.safeParse({
      expectedPriceMilliCredits: command.expectedPriceMilliCredits,
      expectedScoringReservationMilliUsd:
        command.expectedScoringReservationMilliUsd,
      idempotencyKey: command.idempotencyKey,
      resultId: command.resultId,
      roleId: command.roleId,
      runId: command.runId,
    }).success
  ) {
    return failure("sourcing_enrichment_request_invalid_request", "validation");
  }
  try {
    const parsed = requestCandidateEnrichmentResultSchema.safeParse(
      await store.requestCandidateEnrichment(command),
    );
    if (!parsed.success)
      return failure("sourcing_enrichment_request_unavailable", "unavailable");
    const result = parsed.data;
    if (result.outcome === "requested" || result.outcome === "replayed") {
      return Object.freeze({
        enrichment: Object.freeze({
          completionRevision: result.completionRevision,
          enrichmentWorkItemId: result.enrichmentWorkItemId,
          generation: result.generation,
        }),
        ok: true as const,
        outcome: result.outcome,
      });
    }
    const error = failureErrors[result.outcome];
    return failure(error.code, error.kind);
  } catch {
    return failure("sourcing_enrichment_request_unavailable", "unavailable");
  }
}
