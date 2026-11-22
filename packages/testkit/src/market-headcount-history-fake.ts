import type {
  MarketHeadcountCallContext,
  MarketHeadcountFetchOutcome,
  MarketHeadcountHistoryPort,
  MarketHeadcountIdentifyOutcome,
} from "@provena/application";

/**
 * PRO-653. A deterministic `MarketHeadcountHistoryPort`. A name or a Crustdata id
 * answers what the scenario scripts for it, and anything unscripted answers as a
 * company with no candidate and a paid fetch of two credits with no points, so a
 * test that forgets a company fails on what it counts and not on a surprise.
 * It records every call, which is how a test proves that a company with no
 * confident match never reached the paid call.
 */
export type MarketHeadcountHistoryFakeScenario = Readonly<{
  /** By the company name the adapter would send. */
  identify?: Readonly<Record<string, MarketHeadcountIdentifyOutcome>>;
  /** By the Crustdata id the adapter would send. */
  fetch?: Readonly<Record<string, MarketHeadcountFetchOutcome>>;
}>;

export const unscriptedMarketHeadcountIdentify: MarketHeadcountIdentifyOutcome =
  Object.freeze({ outcome: "accepted", candidates: Object.freeze([]) });

export const unscriptedMarketHeadcountFetch: MarketHeadcountFetchOutcome =
  Object.freeze({
    outcome: "accepted",
    creditsUsedMilli: 2_000,
    points: Object.freeze([]),
  });

export class FakeMarketHeadcountHistory implements MarketHeadcountHistoryPort {
  readonly identifyCalls: string[] = [];
  readonly fetchCalls: string[] = [];

  constructor(
    private readonly scenario: MarketHeadcountHistoryFakeScenario = {},
  ) {}

  identify = async (
    name: string,
    _context: MarketHeadcountCallContext,
  ): Promise<MarketHeadcountIdentifyOutcome> => {
    void _context;
    this.identifyCalls.push(name);
    return this.scenario.identify?.[name] ?? unscriptedMarketHeadcountIdentify;
  };

  fetchHistory = async (
    crustCompanyId: string,
    _context: MarketHeadcountCallContext,
  ): Promise<MarketHeadcountFetchOutcome> => {
    void _context;
    this.fetchCalls.push(crustCompanyId);
    return (
      this.scenario.fetch?.[crustCompanyId] ?? unscriptedMarketHeadcountFetch
    );
  };
}
