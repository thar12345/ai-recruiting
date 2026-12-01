import type {
  MarketCompanyEnrichmentCallContext,
  MarketCompanyEnrichmentFetchOutcome,
  MarketCompanyEnrichmentIdentifyOutcome,
  MarketCompanyEnrichmentProviderPort,
} from "@provena/application";

/**
 * PRO-754. A deterministic `MarketCompanyEnrichmentProviderPort`. A name or a Crustdata id answers what the
 * scenario scripts for it, and anything unscripted answers as a company with no candidate and a paid call of
 * two credits whose answer holds nothing, so a test that forgets a company fails on what it counts and not
 * on a surprise. It records every call, which is how a test proves that a company already fetched this month
 * never reached the paid call.
 */
export type MarketCompanyEnrichmentFakeScenario = Readonly<{
  /** By the company name the adapter would send. */
  identify?: Readonly<Record<string, MarketCompanyEnrichmentIdentifyOutcome>>;
  /** By the Crustdata id the adapter would send. */
  fetch?: Readonly<Record<string, MarketCompanyEnrichmentFetchOutcome>>;
}>;

export const unscriptedMarketCompanyEnrichmentIdentify: MarketCompanyEnrichmentIdentifyOutcome =
  Object.freeze({ outcome: "accepted", candidates: Object.freeze([]) });

export const unscriptedMarketCompanyEnrichmentFetch: MarketCompanyEnrichmentFetchOutcome =
  Object.freeze({
    outcome: "accepted",
    matched: true,
    creditsUsedMilli: 2_000,
    answer: Object.freeze({
      droppedCount: 0,
      fundingRounds: Object.freeze([]),
      fundingStatus: "stored",
      functionHeadcount: Object.freeze([]),
      functionHeadcountStatus: "stored",
      openJobs: Object.freeze([]),
      openJobsStatus: "stored",
    }),
  });

export class FakeMarketCompanyEnrichment implements MarketCompanyEnrichmentProviderPort {
  readonly identifyCalls: string[] = [];
  readonly fetchCalls: string[] = [];

  constructor(
    private readonly scenario: MarketCompanyEnrichmentFakeScenario = {},
  ) {}

  identify = async (
    name: string,
    _context: MarketCompanyEnrichmentCallContext,
  ): Promise<MarketCompanyEnrichmentIdentifyOutcome> => {
    void _context;
    this.identifyCalls.push(name);
    return (
      this.scenario.identify?.[name] ??
      unscriptedMarketCompanyEnrichmentIdentify
    );
  };

  fetchEnrichment = async (
    crustCompanyId: string,
    _context: MarketCompanyEnrichmentCallContext,
  ): Promise<MarketCompanyEnrichmentFetchOutcome> => {
    void _context;
    this.fetchCalls.push(crustCompanyId);
    return (
      this.scenario.fetch?.[crustCompanyId] ??
      unscriptedMarketCompanyEnrichmentFetch
    );
  };
}
