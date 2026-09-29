import type {
  SourcingFindCompaniesOutcome,
  SourcingFindCompaniesPort,
  SourcingFindCompaniesRequest,
} from "@provena/application";

/**
 * F11 (PRO-261). Deterministic fake `SourcingFindCompaniesPort`, used only
 * through explicit test composition, following `sourcing-people-preview-fakes.ts`.
 * Named by what it decided rather than by which field carries it.
 */
export type SourcingFindCompaniesFakeScenario =
  /** A matched pool with two synthetic companies and no remarks. */
  | "accepted"
  /** Zero results: an empty companies array. */
  | "empty"
  | Readonly<{
      errorCode:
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
      kind: "failure";
    }>;

/** Two synthetic company rows, shaped like the real Company Search response
 * the F11 Step 0 probe confirmed. Not a captured provider response. */
export const sourcingFindCompaniesFakeCompanies = Object.freeze([
  Object.freeze({
    acquisitionStatus: null,
    companyId: 900_202,
    growth12mPercent: 220,
    growth3mPercent: 40,
    growth6mPercent: 90,
    headcount: 120,
    lastFundingRoundType: "series_a",
    lastFundraiseOn: "2026-03-12",
    name: "Fake Fast Co",
  }),
  Object.freeze({
    acquisitionStatus: "acquired",
    companyId: 900_203,
    growth12mPercent: 15,
    growth3mPercent: 3,
    growth6mPercent: 6,
    headcount: 480,
    lastFundingRoundType: "series_b",
    lastFundraiseOn: "2025-11-01",
    name: "Fake Steady Co",
  }),
]);

export class FakeSourcingFindCompanies implements SourcingFindCompaniesPort {
  readonly provider = "crust" as const;
  readonly requests: SourcingFindCompaniesRequest[] = [];
  #scenario: SourcingFindCompaniesFakeScenario;
  #creditsUsedMilli: number | null;

  constructor(
    scenario: SourcingFindCompaniesFakeScenario = "accepted",
    creditsUsedMilli: number | null = 60,
  ) {
    this.#scenario = scenario;
    this.#creditsUsedMilli = creditsUsedMilli;
  }

  setScenario(scenario: SourcingFindCompaniesFakeScenario): void {
    this.#scenario = scenario;
  }

  findCompanies: SourcingFindCompaniesPort["findCompanies"] = async (
    request,
  ) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    const creditsUsedMilli = this.#creditsUsedMilli;

    if (typeof scenario === "object") {
      return Object.freeze({
        creditsUsedMilli,
        dispatched: true,
        errorCode: scenario.errorCode,
        outcome: "failed" as const,
      }) satisfies SourcingFindCompaniesOutcome;
    }

    if (scenario === "empty") {
      return Object.freeze({
        companies: Object.freeze([]),
        creditsUsedMilli,
        dispatched: true as const,
        droppedCount: 0,
        outcome: "accepted" as const,
        totalCount: 0,
      }) satisfies SourcingFindCompaniesOutcome;
    }

    return Object.freeze({
      companies: sourcingFindCompaniesFakeCompanies,
      creditsUsedMilli,
      dispatched: true as const,
      droppedCount: 0,
      outcome: "accepted" as const,
      totalCount: 4_753,
    }) satisfies SourcingFindCompaniesOutcome;
  };
}
