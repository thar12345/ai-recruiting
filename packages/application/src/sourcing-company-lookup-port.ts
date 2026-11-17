import type {
  ExaCallOutcome,
  SourcingRunSearchCallContext,
} from "./sourcing-run-search-port.ts";
import { unknownExaCallMetadata } from "./sourcing-run-search-port.ts";

/**
 * The chat agent's company lookup, declared here rather than importing
 * `packages/integrations`: application owns ports, integrations implements
 * them. Backed by Exa `category: "company"`; the bounds match the tool schema.
 */
export type SourcingCompanyLookupRequest = Readonly<{
  /** 1-200 characters. */
  query: string;
  /** 1-10. */
  numResults: number;
}>;

export type SourcingCompanyLookupCompany = Readonly<{
  providerCompanyId: string | null;
  name: string | null;
  /** Display-only image from the same provider result as this entity. */
  logoUrl?: string | null;
  /** The provider result's page address, as reported. It may name an
   * aggregator rather than the company; `runAgentCompanyLookup` decides. */
  website?: string | null;
  /** What the company says it does, bounded by
   * `boundSourcingCompanyDescription`; null when Exa gave none. */
  description: string | null;
  foundedYear: number | null;
  headcount: number | null;
  fundingTotalUsd: number | null;
  /** Null when Exa reports no financials or no round. */
  latestRound: Readonly<{
    name: string | null;
    date: string | null;
    amountUsd: number | null;
  }> | null;
  headquarters: Readonly<{
    address: string | null;
    city: string | null;
    postalCode: string | null;
    country: string | null;
  }> | null;
}>;

export type SourcingCompanyLookupOutcome = ExaCallOutcome<
  readonly SourcingCompanyLookupCompany[]
>;

export interface SourcingCompanyLookupPort {
  readonly provider: "exa";
  /** Exactly one dispatch. */
  readonly lookup: (
    request: SourcingCompanyLookupRequest,
    context: SourcingRunSearchCallContext,
  ) => Promise<SourcingCompanyLookupOutcome>;
}

export const unavailableSourcingCompanyLookup: SourcingCompanyLookupPort =
  Object.freeze({
    provider: "exa",
    lookup: async (): Promise<SourcingCompanyLookupOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
      metadata: unknownExaCallMetadata,
    }),
  });

export const sourcingCompanyDescriptionMaximumLength = 1_000;

/** A provider's company description as the cache and the judge may hold it:
 * control characters become spaces, whitespace collapses, and the text is cut
 * at 1,000 characters. Anything absent, not text, or empty is null. */
export function boundSourcingCompanyDescription(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/gu, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (cleaned === "") return null;
  const characters = [...cleaned];
  return characters.length <= sourcingCompanyDescriptionMaximumLength
    ? cleaned
    : characters
        .slice(0, sourcingCompanyDescriptionMaximumLength)
        .join("")
        .trimEnd();
}
