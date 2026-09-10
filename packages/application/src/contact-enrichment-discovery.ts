import type {
  ContactEnrichmentCallContext,
  ContactEnrichmentErrorCode,
  ContactEnrichmentMetadata,
} from "./contact-enrichment-port.ts";

export type ContactEnrichmentDiscoveryContext = ContactEnrichmentCallContext &
  Readonly<{
    /** Last durable aggregate cap used for the staged discovery permit. */
    tokenLimitRpm: number | null;
  }>;

export type ContactEnrichmentDiscoveryEndpoint = "permissions" | "credits";

export type ContactEnrichmentDiscoveryReceipt = Readonly<{
  endpoint: ContactEnrichmentDiscoveryEndpoint;
  httpStatus: number | null;
  /** Usage/rate headers belong to this free account read, not contact enrichment. */
  metadata: ContactEnrichmentMetadata;
}>;

export type ContactEnrichmentAccountAccess = Readonly<{
  /** Observed account grants, not authorization to dispatch a paid call. */
  personalEmailGranted: true;
  personalEmailStatusGranted: true;
  /** Observed limits may tighten the stored ten/min ceiling, never raise it. */
  effectiveRateLimitRpm: number | null;
  tokenLimitRpm: number | null;
}>;

export type ContactEnrichmentDiscoveryErrorCode =
  ContactEnrichmentErrorCode | "provider_discovery_billed";

export type ContactEnrichmentDiscoveryOutcome =
  | Readonly<{
      outcome: "available";
      value: ContactEnrichmentAccountAccess &
        Readonly<{ creditsRemaining: number | null }>;
      receipts: readonly ContactEnrichmentDiscoveryReceipt[];
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ContactEnrichmentDiscoveryErrorCode;
      /** Partial evidence survives failure; it never permits paid work. */
      observedAccess: ContactEnrichmentAccountAccess | null;
      creditsRemaining: number | null;
      receipts: readonly ContactEnrichmentDiscoveryReceipt[];
    }>;

/** Free account reads only. No paid admission, health writes or local revocation changes. */
export interface ContactEnrichmentDiscoveryPort {
  readonly provider: "crust";
  discover(
    context: ContactEnrichmentDiscoveryContext,
  ): Promise<ContactEnrichmentDiscoveryOutcome>;
}

export const unavailableContactEnrichmentDiscovery: ContactEnrichmentDiscoveryPort =
  Object.freeze({
    provider: "crust",
    discover: async () => ({
      outcome: "failed" as const,
      errorCode: "provider_not_configured" as const,
      observedAccess: null,
      creditsRemaining: null,
      receipts: Object.freeze([]),
    }),
  });
