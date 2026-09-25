import type { CompiledSourcingSearch } from "./sourcing-search-compiler.ts";

/**
 * F11 (PRO-261): the `find_companies` tool's one-search-per-call port,
 * declared locally rather than importing `packages/integrations` --
 * application owns ports, integrations implements them -- following
 * `sourcing-people-preview-port.ts` exactly. Narrower than the Crust
 * adapter's own `CrustCompanyCohortSearchOutcome`: no response checksum or
 * byte count, because an accepted outcome crosses into the tool executor
 * and, wrapped as an untrusted tool result, into the model's own context.
 */

export type SourcingFindCompaniesCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type SourcingFindCompaniesRequest = Readonly<{
  compiled: CompiledSourcingSearch;
  limit: number;
}>;

/** One returned company, already projected to the model-facing shape --
 * `packages/application/src/sourcing-chat-tools.ts`'s executor reads
 * `companyId`/`name` to ground the id and returns the rest unread. */
export type SourcingFindCompaniesCompany = Readonly<{
  acquisitionStatus: string | null;
  companyId: number;
  growth12mPercent: number | null;
  growth3mPercent: number | null;
  growth6mPercent: number | null;
  headcount: number | null;
  lastFundingRoundType: string | null;
  lastFundraiseOn: string | null;
  name: string;
}>;

export type SourcingFindCompaniesErrorCode =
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

export type SourcingFindCompaniesOutcome =
  | Readonly<{
      companies: readonly SourcingFindCompaniesCompany[];
      creditsUsedMilli: number | null;
      /** How many returned rows the adapter itself dropped for a name that
       * fails the filter-value literal rule (PRO-299) -- never rewritten,
       * because a `past_company`/`current_company` exclude filter compiles
       * to `company_name not_in` on the exact grounded string, so an edited
       * name would silently stop excluding the real company. */
      droppedCount: number;
      dispatched: true;
      outcome: "accepted";
      totalCount: number | null;
    }>
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: boolean;
      errorCode: SourcingFindCompaniesErrorCode;
      outcome: "failed";
    }>
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: true;
      outcome: "ambiguous";
    }>;

export interface SourcingFindCompaniesPort {
  readonly provider: "crust";
  /** Exactly one dispatch, never retried, paged or widened. */
  readonly findCompanies: (
    request: SourcingFindCompaniesRequest,
    context: SourcingFindCompaniesCallContext,
  ) => Promise<SourcingFindCompaniesOutcome>;
}

export const unavailableSourcingFindCompanies: SourcingFindCompaniesPort =
  Object.freeze({
    provider: "crust" as const,
    findCompanies: async (): Promise<SourcingFindCompaniesOutcome> =>
      Object.freeze({
        creditsUsedMilli: null,
        dispatched: false,
        errorCode: "provider_not_configured" as const,
        outcome: "failed" as const,
      }),
  });
