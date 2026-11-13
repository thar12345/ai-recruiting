import type {
  SourcingProfileJudgeOutcome,
  SourcingProfileJudgePort,
  SourcingProfileJudgementFailureCode,
  SourcingProfileJudgeRequest,
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
  SourcingRunSearchRequest,
} from "@provena/application";
import type { SourcingProfileJudgementVerdict } from "@provena/contracts";
import { syntheticModelUsage } from "./model-usage.ts";

/**
 * What the fake sourcing run search adapter returns, named by what it
 * decided rather than by which field carries it, following
 * `sourcing-chat-fakes.ts`.
 */
export type SourcingRunSearchFakeScenario =
  /** A fixed set of synthetic profile rows, as a real accepted response would carry. */
  | "accepted"
  /** Caller-supplied synthetic provider rows for an integration fixture. */
  | Readonly<{ kind: "accepted"; profiles: readonly unknown[] }>
  /** S2 (PRO-301): a fixed sequence of provider pages, served by the cursor
   * the caller supplies -- `null`/absent for page one, then each page's own
   * `nextCursor` for the next. Exhausting the array serves the last page's
   * `cursorState`/`nextCursor` again (a scan stops on `pool_exhausted`
   * before ever requesting a page past the end). */
  | Readonly<{
      kind: "paged";
      pages: readonly Readonly<{
        profiles: readonly unknown[];
        nextCursor: string | null;
        creditsUsedMilli: number | null;
        totalCount: number | null;
      }>[];
    }>
  /** An empty accepted response: the search ran and returned nobody. */
  | "empty"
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

/**
 * Two synthetic accepted-response profile rows. Names, ids and URLs are
 * fixed synthetic replacements; this is not a captured provider response.
 *
 * F7 (PRO-257) gave these rows dated job history so
 * `scoreSourcingRunRows` has something to compute against: employment key
 * names (`name`, `crustdata_company_id`, `start_date`, `end_date`) and date
 * shape (month-granularity ISO datetimes, always the first of the month)
 * follow the owner-authorized probe recorded in
 * `packages/integrations/test/fixtures/crust/sourcing-search-row.ts`. Sam
 * Rivera's single dateless current role deliberately keeps one row's history
 * unknown, so fixture-driven tests still exercise that path. Jane Doe's photo
 * sits under `basic_profile`, the object a real Search response nests it in
 * (observed 2026-10-05); Sam Rivera has none.
 */
export const sourcingRunFakeAcceptedProfiles: readonly unknown[] =
  Object.freeze([
    Object.freeze({
      basic_profile: Object.freeze({
        current_title: "Founding Account Executive",
        headline: "Sales @ Ramp",
        location: "New York, NY",
        name: "Jane Doe",
        profile_picture_permalink: "https://cdn.example.com/fixtures/jane.jpg",
      }),
      crustdata_person_id: "crust-fake-1",
      education: Object.freeze({
        schools: Object.freeze([
          Object.freeze({ end_year: 2016, school: "NYU", start_year: 2012 }),
        ]),
      }),
      experience: Object.freeze({
        employment_details: Object.freeze({
          current: Object.freeze([
            Object.freeze({
              crustdata_company_id: 5_001_001,
              end_date: null,
              name: "Ramp",
              start_date: "2022-01-01T00:00:00",
              title: "Founding Account Executive",
            }),
          ]),
          past: Object.freeze([
            Object.freeze({
              crustdata_company_id: 5_001_002,
              end_date: "2021-12-01T00:00:00",
              name: "Stripe",
              start_date: "2019-01-01T00:00:00",
              title: "SDR",
            }),
          ]),
        }),
      }),
      social_handles: Object.freeze({
        professional_network_identifier: Object.freeze({
          profile_url: "https://www.linkedin.com/in/jane-doe-fake",
        }),
      }),
    }),
    Object.freeze({
      basic_profile: Object.freeze({
        current_title: "Account Executive",
        headline: "AE @ Notion",
        location: "San Francisco, CA",
        name: "Sam Rivera",
      }),
      crustdata_person_id: null,
      education: Object.freeze({ schools: Object.freeze([]) }),
      experience: Object.freeze({
        employment_details: Object.freeze({
          current: Object.freeze([
            Object.freeze({
              crustdata_company_id: 5_001_003,
              end_date: null,
              name: "Notion",
              start_date: null,
              title: "AE",
            }),
          ]),
          past: Object.freeze([]),
        }),
      }),
      professional_network: Object.freeze({}),
      social_handles: Object.freeze({
        professional_network_identifier: Object.freeze({
          profile_url: "https://www.linkedin.com/in/sam-rivera-fake",
        }),
      }),
    }),
  ]);

/** Deterministic fake used only through explicit test composition. Never
 * calls Crustdata or any network. */
export class FakeSourcingRunSearch implements SourcingRunSearchPort {
  readonly provider = "crust" as const;
  readonly requests: SourcingRunSearchRequest[] = [];
  #scenario: SourcingRunSearchFakeScenario;
  #creditsUsedMilli: number | null;

  constructor(
    scenario: SourcingRunSearchFakeScenario = "accepted",
    creditsUsedMilli: number | null = 1500,
  ) {
    this.#scenario = scenario;
    this.#creditsUsedMilli = creditsUsedMilli;
  }

  setScenario(scenario: SourcingRunSearchFakeScenario): void {
    this.#scenario = scenario;
  }

  search: SourcingRunSearchPort["search"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    const metadata = Object.freeze({
      creditsUsedMilli: this.#creditsUsedMilli,
    });

    if (typeof scenario === "object" && scenario.kind === "accepted") {
      return Object.freeze({
        cursorState: "unreported" as const,
        dispatched: true,
        metadata,
        nextCursor: null,
        outcome: "accepted" as const,
        profiles: scenario.profiles.slice(0, request.limit),
        totalCount: null,
      }) satisfies SourcingRunSearchOutcome;
    }

    if (typeof scenario === "object" && scenario.kind === "paged") {
      const cursor = request.cursor ?? null;
      const index =
        cursor === null
          ? 0
          : Math.max(
              0,
              scenario.pages.findIndex((page) => page.nextCursor === cursor),
            );
      const page = scenario.pages[Math.min(index, scenario.pages.length - 1)];
      if (page === undefined) {
        return Object.freeze({
          cursorState: "provider_exhausted" as const,
          dispatched: true,
          metadata,
          nextCursor: null,
          outcome: "accepted" as const,
          profiles: Object.freeze([]),
          totalCount: null,
        }) satisfies SourcingRunSearchOutcome;
      }
      const cursorState: "more_available" | "provider_exhausted" =
        page.nextCursor === null ? "provider_exhausted" : "more_available";
      return Object.freeze({
        cursorState,
        dispatched: true,
        metadata: Object.freeze({ creditsUsedMilli: page.creditsUsedMilli }),
        nextCursor: page.nextCursor,
        outcome: "accepted" as const,
        profiles: page.profiles.slice(0, request.limit),
        totalCount: page.totalCount,
      }) satisfies SourcingRunSearchOutcome;
    }

    if (typeof scenario === "object") {
      return Object.freeze({
        dispatched: true,
        errorCode: scenario.errorCode,
        metadata,
        outcome: "failed" as const,
      }) satisfies SourcingRunSearchOutcome;
    }

    if (scenario === "ambiguous") {
      return Object.freeze({
        dispatched: true,
        metadata,
        outcome: "ambiguous" as const,
      }) satisfies SourcingRunSearchOutcome;
    }

    return Object.freeze({
      cursorState: "unreported" as const,
      dispatched: true,
      metadata,
      nextCursor: null,
      outcome: "accepted" as const,
      profiles:
        scenario === "empty"
          ? Object.freeze([])
          : sourcingRunFakeAcceptedProfiles.slice(
              0,
              Math.min(request.limit, sourcingRunFakeAcceptedProfiles.length),
            ),
      totalCount: null,
    }) satisfies SourcingRunSearchOutcome;
  };
}

// ---------------------------------------------------------------------------
// F13 (PRO-263): the profile judge fake
// ---------------------------------------------------------------------------

/** What the fake profile judge returns, named by what it decided rather than
 * by which field carries it, following `SourcingRunSearchFakeScenario`. */
export type SourcingProfileJudgeFakeScenario =
  | "succeeded"
  | Readonly<{
      errorCode: SourcingProfileJudgementFailureCode;
      kind: "failure";
      retryable?: boolean;
    }>;

/** `p1` (the batch's first row) reads "not"; every other ref reads "met" --
 * a deterministic split a test can use to prove a batch re-orders away from
 * provider order once the judgement pass finishes. Ignores `criterionIndex`
 * and `role`, so every criterion on a row shares one verdict by default. */
function defaultVerdictForRef(ref: string): SourcingProfileJudgementVerdict {
  return ref === "p1" ? "not" : "met";
}

/** Deterministic fake used only through explicit test composition. Never
 * calls OpenAI or any network. */
export class FakeSourcingProfileJudge implements SourcingProfileJudgePort {
  readonly requests: SourcingProfileJudgeRequest[] = [];
  #scenario: SourcingProfileJudgeFakeScenario;
  #verdictForRef: (
    ref: string,
    criterionIndex: number,
    role: "preference" | "requirement",
  ) => SourcingProfileJudgementVerdict;

  constructor(
    scenario: SourcingProfileJudgeFakeScenario = "succeeded",
    verdictForRef: (
      ref: string,
      criterionIndex: number,
      role: "preference" | "requirement",
    ) => SourcingProfileJudgementVerdict = defaultVerdictForRef,
  ) {
    this.#scenario = scenario;
    this.#verdictForRef = verdictForRef;
  }

  setScenario(scenario: SourcingProfileJudgeFakeScenario): void {
    this.#scenario = scenario;
  }

  judge: SourcingProfileJudgePort["judge"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;

    if (typeof scenario === "object") {
      return Object.freeze({
        errorCode: scenario.errorCode,
        outcome: "failed" as const,
        retryable: scenario.retryable ?? false,
      }) satisfies SourcingProfileJudgeOutcome;
    }

    const profiles = request.rows.map((row) => ({
      assessments: request.criteria.map((criterion, index) => ({
        criterion: index,
        explanation: `Synthetic explanation for ${row.ref}, criterion ${index}.`,
        verdict: this.#verdictForRef(row.ref, index, criterion.role),
      })),
      reason: `Synthetic reason for ${row.ref}.`,
      ref: row.ref,
    }));

    return Object.freeze({
      inputTokenCount: 10,
      outcome: "succeeded" as const,
      output: Object.freeze({ profiles }),
      outputTokenCount: 10,
      usage: syntheticModelUsage(10, 10),
    }) satisfies SourcingProfileJudgeOutcome;
  };
}
