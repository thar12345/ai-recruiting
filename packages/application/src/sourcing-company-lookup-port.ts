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
