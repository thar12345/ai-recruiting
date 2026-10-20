import type {
  LinkedInProfileEnrichCallContext,
  LinkedInProfileEnrichErrorCode,
  LinkedInProfileEnrichOutcome,
  LinkedInProfileEnrichPort,
  LinkedInProfileEnrichRequest,
} from "@provena/application";

/**
 * What the fake LinkedIn profile adapter answers, named by what it decided
 * rather than by which field carries it, following `sourcing-run-fakes.ts`.
 */
export type LinkedInProfileEnrichFakeScenario =
  /** A synthetic profile whose name and address follow the requested URL. */
  | "matched"
  /** Caller-supplied provider data for an integration fixture. */
  | Readonly<{ kind: "matched"; personData: Record<string, unknown> }>
  /** The provider has no profile at that address. */
  | "not_found"
  /** The profile exists but is withheld by its owner. */
  | "redacted"
  /** The provider matched more than one person. */
  | "ambiguous_identity"
  /** A profile that reports a different canonical address than was asked. */
  | "mismatch"
  /** A profile the normalizer cannot accept (no name). */
  | "invalid_profile"
  /** The call outlived its deadline: whether it was paid is unknown. */
  | "timeout"
  /** The adapter itself throws. */
  | "throws"
  | Readonly<{ errorCode: LinkedInProfileEnrichErrorCode; kind: "failure" }>;

const matchedCreditsMilli = 1000;

function slugOf(profileUrl: string): string {
  return profileUrl.slice(profileUrl.lastIndexOf("/") + 1);
}

function displayName(slug: string): string {
  return slug
    .split("-")
    .filter((part) => part !== "")
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

/**
 * A synthetic provider profile for one canonical address. Names, ids and
 * employers are fixed synthetic replacements, not a captured provider
 * response; the keys are the ones `normalizeSourcingSearchRow` reads from a
 * Person Enrich answer.
 */
export function linkedInEnrichFakeProfile(
  profileUrl: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const slug = slugOf(profileUrl);
  return {
    basic_profile: {
      current_title: "Founding Account Executive",
      headline: "Sales @ Acme",
      location: "New York, NY",
      name: displayName(slug),
    },
    crustdata_person_id: `crust-enrich-fake-${slug}`,
    education: { schools: [] },
    experience: {
      employment_details: {
        current: [
          {
            crustdata_company_id: 5_002_001,
            end_date: null,
            name: "Acme",
            start_date: "2022-01-01T00:00:00",
            title: "Founding Account Executive",
          },
        ],
        past: [],
      },
    },
    social_handles: {
      professional_network_identifier: { profile_url: profileUrl },
    },
    ...overrides,
  };
}

/** Deterministic fake used only through explicit test composition. */
export class FakeCrustPersonEnrich implements LinkedInProfileEnrichPort {
  readonly provider = "crust" as const;
  readonly requests: {
    context: LinkedInProfileEnrichCallContext;
    request: LinkedInProfileEnrichRequest;
  }[] = [];
  #scenario: LinkedInProfileEnrichFakeScenario;
  #perUrl = new Map<string, LinkedInProfileEnrichFakeScenario>();

  constructor(scenario: LinkedInProfileEnrichFakeScenario = "matched") {
    this.#scenario = scenario;
  }

  setScenario(scenario: LinkedInProfileEnrichFakeScenario): void {
    this.#scenario = scenario;
  }

  /** Answers one address differently from the default scenario. */
  setScenarioFor(
    profileUrl: string,
    scenario: LinkedInProfileEnrichFakeScenario,
  ): void {
    this.#perUrl.set(profileUrl, scenario);
  }

  async enrich(
    request: LinkedInProfileEnrichRequest,
    context: LinkedInProfileEnrichCallContext,
  ): Promise<LinkedInProfileEnrichOutcome> {
    this.requests.push({ context, request });
    const scenario = this.#perUrl.get(request.profileUrl) ?? this.#scenario;
    const metadata = Object.freeze({ creditsUsedMilli: matchedCreditsMilli });
    const unknownMetadata = Object.freeze({ creditsUsedMilli: null });

    if (scenario === "throws") throw new Error("fake enrich failure");
    if (scenario === "timeout") {
      return Object.freeze({
        dispatched: true as const,
        errorCode: "provider_timeout" as const,
        metadata: unknownMetadata,
        outcome: "ambiguous" as const,
      });
    }
    if (scenario === "not_found" || scenario === "redacted") {
      return Object.freeze({
        dispatched: true as const,
        metadata,
        outcome: "accepted" as const,
        value: Object.freeze({
          matchStatus: scenario,
          personData: null,
        }),
      });
    }
    if (scenario === "ambiguous_identity") {
      return Object.freeze({
        dispatched: true,
        errorCode: "provider_identity_ambiguous" as const,
        metadata,
        outcome: "failed" as const,
      });
    }
    if (typeof scenario === "object" && scenario.kind === "failure") {
      return Object.freeze({
        dispatched: scenario.errorCode !== "provider_not_configured",
        errorCode: scenario.errorCode,
        metadata: unknownMetadata,
        outcome: "failed" as const,
      });
    }

    const personData =
      typeof scenario === "object" && scenario.kind === "matched"
        ? scenario.personData
        : scenario === "mismatch"
          ? linkedInEnrichFakeProfile(request.profileUrl, {
              social_handles: {
                professional_network_identifier: {
                  profile_url: "https://www.linkedin.com/in/someone-else",
                },
              },
            })
          : scenario === "invalid_profile"
            ? linkedInEnrichFakeProfile(request.profileUrl, {
                basic_profile: {},
              })
            : linkedInEnrichFakeProfile(request.profileUrl);
    return Object.freeze({
      dispatched: true as const,
      metadata,
      outcome: "accepted" as const,
      value: Object.freeze({ matchStatus: "matched" as const, personData }),
    });
  }
}
