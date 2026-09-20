import type { CompiledSourcingSearch } from "./sourcing-search-compiler.ts";

/**
 * F9 (PRO-259): the `preview_people` tool's one-search-per-call port,
 * declared locally rather than importing `packages/integrations` --
 * application owns ports, integrations implements them -- following
 * `sourcing-resolve-port.ts` and `sourcing-run-search-port.ts`. This port is
 * narrower than the Crust adapter's own `ProfessionalSearchReceipt`: no
 * `privateRequestId` or `responseChecksum`, because an accepted outcome
 * crosses into the tool executor and, wrapped as an untrusted tool result,
 * into the model's own context.
 */

export type SourcingPeoplePreviewCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type SourcingPeoplePreviewRequest = Readonly<{
  compiled: CompiledSourcingSearch;
  limit: number;
}>;

/** One zero-result diagnostic the provider returns instead of a profile row.
 * `code` is a bounded-open string, not a closed enum -- see
 * `ProfessionalSearchRemark`'s own doc comment for what the F9 probe
 * observed and did not observe. */
export type SourcingPeoplePreviewRemark = Readonly<{
  code: string;
  hint: string | null;
  matchesWithout: number | null;
  message: string;
  path: string | null;
}>;

export type SourcingPeoplePreviewErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed"
  | "provider_response_oversized"
  | "provider_response_over_cardinality";

export type SourcingPeoplePreviewOutcome =
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: true;
      /** Opaque provider rows; only `normalizeSourcingSearchRows` may open one. */
      profiles: readonly unknown[];
      outcome: "accepted";
      remarks: readonly SourcingPeoplePreviewRemark[];
      totalCount: number | null;
      totalCountRelation: string | null;
    }>
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: boolean;
      errorCode: SourcingPeoplePreviewErrorCode;
      outcome: "failed";
    }>
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: true;
      outcome: "ambiguous";
    }>;

export interface SourcingPeoplePreviewPort {
  readonly provider: "crust";
  /** Exactly one dispatch, never retried. Paging and enrichment are absent. */
  readonly previewPeople: (
    request: SourcingPeoplePreviewRequest,
    context: SourcingPeoplePreviewCallContext,
  ) => Promise<SourcingPeoplePreviewOutcome>;
}

export const unavailableSourcingPeoplePreview: SourcingPeoplePreviewPort =
  Object.freeze({
    provider: "crust" as const,
    previewPeople: async (): Promise<SourcingPeoplePreviewOutcome> =>
      Object.freeze({
        creditsUsedMilli: null,
        dispatched: false,
        errorCode: "provider_not_configured" as const,
        outcome: "failed" as const,
      }),
  });
