import type { CompiledSourcingSearch } from "./sourcing-search-compiler.ts";

/**
 * The one-search-per-run port `runSourcingRun` depends on, declared locally
 * rather than importing `packages/integrations` -- application owns ports,
 * integrations implements them -- following `contact-enrichment-port.ts`.
 *
 * The request carries the already-compiled filter tree and sort tuple
 * (`compileSourcingSearch`'s own output) plus the batch size; the fixed V1
 * field projection and the wire request shape are the worker adapter's
 * concern, in `apps/workflows/src/lib/sourcing-run-search.ts`, which wraps
 * the real `createCrustProfessionalSearch` port to satisfy this interface.
 */
export type SourcingRunSearchRequest = Readonly<{
  compiled: CompiledSourcingSearch;
  limit: number;
}>;

export type SourcingRunSearchCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type SourcingRunSearchMetadata = Readonly<{
  /** Unknown cost is null, including failed and ambiguous outcomes; never guessed. */
  creditsUsedMilli: number | null;
}>;

export type SourcingRunSearchErrorCode =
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

/** The sensitive accepted value -- opaque provider rows -- may cross only
 * into the normalizer that builds allow-listed, quarantined rows from it. */
export type SourcingRunSearchOutcome =
  | Readonly<{
      outcome: "accepted";
      profiles: readonly unknown[];
      metadata: SourcingRunSearchMetadata;
      dispatched: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: SourcingRunSearchErrorCode;
      metadata: SourcingRunSearchMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      metadata: SourcingRunSearchMetadata;
      dispatched: true;
    }>;

export interface SourcingRunSearchPort {
  readonly provider: "crust";
  /** Exactly one dispatch. Paging, retries and enrichment are absent. */
  readonly search: (
    request: SourcingRunSearchRequest,
    context: SourcingRunSearchCallContext,
  ) => Promise<SourcingRunSearchOutcome>;
}

export const unavailableSourcingRunSearch: SourcingRunSearchPort =
  Object.freeze({
    provider: "crust",
    search: async (): Promise<SourcingRunSearchOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: Object.freeze({ creditsUsedMilli: null }),
    }),
  });
