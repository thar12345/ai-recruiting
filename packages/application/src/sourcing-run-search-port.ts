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
 *
 * S2 (PRO-301): `cursor` is the provider's own opaque page cursor from a
 * prior page's accepted `nextCursor`, forwarded only when non-null -- page
 * one omits it. One dispatch per call remains true; paging across several
 * calls is the caller's (the scan worker's) concern, never this port's.
 */
export type SourcingRunSearchRequest = Readonly<{
  compiled: CompiledSourcingSearch;
  cursor?: string | null;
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
      /** S2 (PRO-301): null when the provider reported the pool exhausted or
       * never reported a cursor at all -- `cursorState` distinguishes those. */
      nextCursor: string | null;
      cursorState: "more_available" | "provider_exhausted" | "unreported";
      totalCount: number | null;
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

export type ExaDateRange = Readonly<{
  /** Provider text kept as received: "YYYY-MM-01" for work, "YYYY" for education. */
  from: string | null;
  to: string | null;
}>;

export type ExaPersonWorkHistoryEntry = Readonly<{
  title: string | null;
  location: string | null;
  dates: ExaDateRange | null;
  company: Readonly<{ id: string | null; name: string | null }> | null;
}>;

export type ExaPersonEducationEntry = Readonly<{
  degree: string | null;
  dates: ExaDateRange | null;
  institution: Readonly<{ id: string | null; name: string | null }> | null;
}>;

/** The structured person Exa attaches to a `category: "people"` result. */
export type ExaPersonEntity = Readonly<{
  id: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  location: string | null;
  workHistory: readonly ExaPersonWorkHistoryEntry[];
  educationHistory: readonly ExaPersonEducationEntry[];
}>;

/**
 * Receipt facts every Exa call reports. Unknown is null, including on failed
 * and ambiguous outcomes; never guessed. The adapter reports spend and the
 * caller owns any cap.
 */
export type ExaCallMetadata = Readonly<{
  costMicroUsd: number | null;
  requestId: string | null;
  retryAfterMs: number | null;
}>;

export type ExaSourcingRunSearchRequest = Readonly<{
  query: string;
  /** 1-100. Exa has no pagination, so one call is one page. */
  numResults: number;
}>;

export type ExaSourcingRunSearchRow = Readonly<{
  url: string | null;
  title: string | null;
  publishedDate: string | null;
  /** Null when the result carried no usable person entity; the normalizer,
   * not the adapter, decides to quarantine it. */
  entity: ExaPersonEntity | null;
  /** The result's picture as Exa sent it; the normalizer decides whether it
   * is a photo of this person. */
  image: string | null;
  /** The result's markdown profile, up to the 12,000 characters the request
   * asks for; null when the result carried none. Only the normalizer reads it,
   * and only to build the bounded, scrubbed `profileText`. */
  text: string | null;
}>;

/** Exa is a one-shot paid read with no idempotency key, so a transport
 * failure after dispatch is `ambiguous` rather than retryable. */
export type ExaCallOutcome<Value> =
  | Readonly<{
      outcome: "accepted";
      value: Value;
      metadata: ExaCallMetadata;
      dispatched: true;
      /** Results the adapter left out because their entity failed its schema;
       * absent when it left out none. Only the company lookup drops any. */
      droppedCount?: number;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: SourcingRunSearchErrorCode;
      retryable: boolean;
      metadata: ExaCallMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: ExaCallMetadata;
      dispatched: true;
    }>;

export type ExaSourcingRunSearchOutcome = ExaCallOutcome<
  readonly ExaSourcingRunSearchRow[]
>;

export interface ExaSourcingRunSearchPort {
  readonly provider: "exa";
  /** Exactly one dispatch. Paging and retries are absent. */
  readonly search: (
    request: ExaSourcingRunSearchRequest,
    context: SourcingRunSearchCallContext,
  ) => Promise<ExaSourcingRunSearchOutcome>;
}

/** Either provider's one-search port, for the scan ticket that selects one. */
export type AnySourcingRunSearchPort =
  SourcingRunSearchPort | ExaSourcingRunSearchPort;

export const unknownExaCallMetadata: ExaCallMetadata = Object.freeze({
  costMicroUsd: null,
  requestId: null,
  retryAfterMs: null,
});

export const unavailableExaSourcingRunSearch: ExaSourcingRunSearchPort =
  Object.freeze({
    provider: "exa",
    search: async (): Promise<ExaSourcingRunSearchOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
      metadata: unknownExaCallMetadata,
    }),
  });
