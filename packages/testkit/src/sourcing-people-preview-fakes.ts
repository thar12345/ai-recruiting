import type {
  SourcingPeoplePreviewOutcome,
  SourcingPeoplePreviewPort,
  SourcingPeoplePreviewRequest,
} from "@provena/application";

/**
 * F9 (PRO-259). Deterministic fake `SourcingPeoplePreviewPort`, used only
 * through explicit test composition, following `sourcing-run-fakes.ts` and
 * `sourcing-resolve-fakes.ts`. Named by what it decided rather than by which
 * field carries it.
 */
export type SourcingPeoplePreviewFakeScenario =
  /** A matched pool with one synthetic sample row and no remarks. */
  | "accepted"
  /** Zero results, with one synthetic zero-result remark. */
  | "empty_with_remarks"
  | "ambiguous"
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

/** One synthetic accepted-preview profile row, shaped like the real
 * `/person/search` wire response `packages/integrations/test/fixtures/crust/preview-people.ts`
 * confirmed. Not a captured provider response. */
export const sourcingPeoplePreviewFakeRow = Object.freeze({
  basic_profile: Object.freeze({
    current_title: "Founding Account Executive",
    headline: "Founding AE @ Fake Fintech Co",
    location: "New York, NY",
    name: "Fake Preview Person",
  }),
  crustdata_person_id: "crust-fake-preview-1",
  education: Object.freeze({ schools: Object.freeze([]) }),
  experience: Object.freeze({
    employment_details: Object.freeze({ current: [], past: [] }),
  }),
  professional_network: Object.freeze({}),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/fake-preview-person",
    }),
  }),
});

export class FakeSourcingPeoplePreview implements SourcingPeoplePreviewPort {
  readonly provider = "crust" as const;
  readonly requests: SourcingPeoplePreviewRequest[] = [];
  #scenario: SourcingPeoplePreviewFakeScenario;
  #creditsUsedMilli: number | null;

  constructor(
    scenario: SourcingPeoplePreviewFakeScenario = "accepted",
    creditsUsedMilli: number | null = 30,
  ) {
    this.#scenario = scenario;
    this.#creditsUsedMilli = creditsUsedMilli;
  }

  setScenario(scenario: SourcingPeoplePreviewFakeScenario): void {
    this.#scenario = scenario;
  }

  previewPeople: SourcingPeoplePreviewPort["previewPeople"] = async (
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
      }) satisfies SourcingPeoplePreviewOutcome;
    }

    if (scenario === "ambiguous") {
      return Object.freeze({
        creditsUsedMilli,
        dispatched: true,
        outcome: "ambiguous" as const,
      }) satisfies SourcingPeoplePreviewOutcome;
    }

    if (scenario === "empty_with_remarks") {
      return Object.freeze({
        creditsUsedMilli,
        dispatched: true,
        outcome: "accepted" as const,
        profiles: Object.freeze([]),
        remarks: Object.freeze([
          Object.freeze({
            code: "condition_eliminates_all",
            hint: "Resolve the company and filter by its id instead.",
            matchesWithout: 12_000,
            message: "current_company_name = 'Fake Co' removes every result.",
            path: "filters.conditions[0]",
          }),
        ]),
        totalCount: 0,
        totalCountRelation: null,
      }) satisfies SourcingPeoplePreviewOutcome;
    }

    return Object.freeze({
      creditsUsedMilli,
      dispatched: true,
      outcome: "accepted" as const,
      profiles: Object.freeze([sourcingPeoplePreviewFakeRow]),
      remarks: Object.freeze([]),
      totalCount: 1_240,
      totalCountRelation: null,
    }) satisfies SourcingPeoplePreviewOutcome;
  };
}
