import type { ContactEnrichmentValue } from "@provena/domain";

export type ContactEnrichmentRequest = Readonly<{
  /** Exactly one stored professional profile URL; sensitive, server-side only. */
  profileUrl: string;
}>;

export type ContactEnrichmentCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type ContactEnrichmentMetadata = Readonly<{
  /** Unknown cost is null, including failed and ambiguous requests; never guessed. */
  creditsUsed: number | null;
  requestId: string | null;
  /** Bounded reset duration plus jitter, not an epoch or absolute timestamp. */
  retryAfterMs: number | null;
  rateRemaining: number | null;
}>;

export type ContactEnrichmentErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed";

/** The sensitive accepted value may cross only into the atomic settlement step. */
export type ContactEnrichmentOutcome =
  | Readonly<{
      outcome: "accepted";
      value: ContactEnrichmentValue;
      metadata: ContactEnrichmentMetadata;
      dispatched: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ContactEnrichmentErrorCode;
      metadata: ContactEnrichmentMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: ContactEnrichmentMetadata;
      dispatched: true;
    }>;

export interface ContactEnrichmentPort {
  readonly provider: "crust";
  /** One dispatch maximum. Durable admission, retry budgets and settlement belong to the caller. */
  readonly enrich: (
    request: ContactEnrichmentRequest,
    context: ContactEnrichmentCallContext,
  ) => Promise<ContactEnrichmentOutcome>;
}

export const unavailableContactEnrichment: ContactEnrichmentPort =
  Object.freeze({
    provider: "crust",
    enrich: async (): Promise<ContactEnrichmentOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      },
    }),
  });
