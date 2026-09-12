import {
  sourcingCrustSearchRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataGoldenVectors,
  strategyCrustdataMappingContractId,
  type SourcingProfessionalProfileSnapshot,
  type SourcingProfessionalProfileSnapshotV2,
} from "@provena/contracts";

type Availability = "absent" | "not_entitled" | "not_requested" | "unsupported";

const present = <T>(sourceFieldId: string, value: T) => ({
  availability: "present" as const,
  sourceFieldId,
  truncation: null,
  value,
});

const unavailable = (sourceFieldId: string, availability: Availability) => ({
  availability,
  sourceFieldId,
  truncation: null,
  value: null,
});

function employment(
  scope: "current" | "past",
  ordinal: number,
  input: Readonly<{
    company: string;
    descriptionAvailability?: Availability;
    description?: string;
    endDate?: Readonly<{
      precision: "day" | "month" | "year";
      value: string;
    }> | null;
    primary?: boolean;
    startDate: Readonly<{
      precision: "day" | "month" | "year";
      value: string;
    }>;
    title: string;
  }>,
) {
  const prefix = `employment.${scope}.${ordinal}`;
  return {
    ordinal,
    scope,
    positionId: present(
      `${prefix}.position_id`,
      `synthetic-position-${scope}-${ordinal}`,
    ),
    companyProviderId: present(
      `${prefix}.company_provider_id`,
      10_000 + ordinal,
    ),
    companyName: present(`${prefix}.company_name`, input.company),
    companyProfessionalNetworkId: present(
      `${prefix}.company_professional_network_id`,
      `synthetic-company-${scope}-${ordinal}`,
    ),
    companyWebsite: present(
      `${prefix}.company_website`,
      `https://${scope}-${ordinal}.example.test`,
    ),
    companyLogoUrl: present(
      `${prefix}.company_logo_url`,
      `https://assets.example.test/${scope}-${ordinal}.png`,
    ),
    title: present(`${prefix}.title`, input.title),
    description:
      input.description === undefined
        ? unavailable(
            `${prefix}.description`,
            input.descriptionAvailability ?? "absent",
          )
        : present(`${prefix}.description`, input.description),
    startDate: present(`${prefix}.start_date`, input.startDate),
    endDate: present(`${prefix}.end_date`, input.endDate ?? null),
    isPrimary: present(`${prefix}.is_primary`, input.primary ?? false),
    industries: present(`${prefix}.industries`, ["Software"]),
    companyType: present(`${prefix}.company_type`, "Privately Held"),
    companyHeadcount: present(`${prefix}.company_headcount`, 120),
  };
}

function education(ordinal: number) {
  const prefix = `education.${ordinal}`;
  return {
    ordinal,
    school: present(`${prefix}.school`, "Synthetic University"),
    degree: present(`${prefix}.degree`, "Bachelor of Science"),
    fieldOfStudy: unavailable(`${prefix}.field_of_study`, "not_entitled"),
    description: unavailable(`${prefix}.description`, "absent"),
    startDate: present(`${prefix}.start_date`, {
      precision: "year" as const,
      value: "2014",
    }),
    endDate: present(`${prefix}.end_date`, {
      precision: "year" as const,
      value: "2018",
    }),
    logoUrl: present(
      `${prefix}.logo_url`,
      "https://assets.example.test/synthetic-university.png",
    ),
  };
}

function profile(
  id: number,
  variant: Readonly<{
    currentEmployment?: readonly ReturnType<typeof employment>[];
    fullNameAvailability?: Availability;
    pastEmployment?: readonly ReturnType<typeof employment>[];
    photoValue?: string | null;
    profileSummaryAvailability?: Availability;
  }> = {},
): SourcingProfessionalProfileSnapshot {
  const currentEmployment = [...(variant.currentEmployment ?? [])];
  const pastEmployment = [...(variant.pastEmployment ?? [])];
  const educationHistory = [education(0)];
  return {
    schemaVersion: 1,
    apiVersion: "2025-11-01",
    evidenceScope: "search",
    providerPersonId: present("basic_profile.provider_person_id", id),
    professionalNetworkProfileUrl: present(
      "social_handles.professional_network_profile_url",
      `https://www.linkedin.com/in/synthetic-a5-${id}`,
    ),
    fullName:
      variant.fullNameAvailability === undefined
        ? present("basic_profile.full_name", `Synthetic Profile ${id}`)
        : unavailable("basic_profile.full_name", variant.fullNameAvailability),
    firstName: unavailable("basic_profile.first_name", "not_entitled"),
    lastName: unavailable("basic_profile.last_name", "not_entitled"),
    headline: present("basic_profile.headline", "Synthetic revenue operator"),
    profileSummary: unavailable(
      "basic_profile.profile_summary",
      variant.profileSummaryAvailability ?? "unsupported",
    ),
    photoUrl: present(
      "professional_network.photo_url",
      variant.photoValue === undefined
        ? "https://assets.example.test/synthetic-profile.png"
        : variant.photoValue,
    ),
    location: {
      raw: present("basic_profile.location_raw", "Toronto, Ontario, Canada"),
      city: present("basic_profile.location_city", "Toronto"),
      region: present("basic_profile.location_region", "Ontario"),
      country: present("basic_profile.location_country", "Canada"),
    },
    currentEmployment,
    pastEmployment,
    education: educationHistory,
    collectionEvidence: {
      currentEmployment: {
        originalCount: currentEmployment.length,
        retainedCount: currentEmployment.length,
        truncated: false,
      },
      pastEmployment: {
        originalCount: pastEmployment.length,
        retainedCount: pastEmployment.length,
        truncated: false,
      },
      education: {
        originalCount: educationHistory.length,
        retainedCount: educationHistory.length,
        truncated: false,
      },
    },
    // The normalizer and candidate import store these under basic_profile.
    skills: unavailable("basic_profile.skills", "unsupported"),
    honors: unavailable("basic_profile.honors", "not_requested"),
    certifications: unavailable("basic_profile.certifications", "not_entitled"),
  };
}

const strongCurrent = employment("current", 0, {
  company: "Synthetic Growth Systems",
  description: "Built a documented outbound program and coached a small team.",
  primary: true,
  startDate: { precision: "month", value: "2022-03" },
  title: "Senior Sales Development Representative",
});
const weakCurrent = employment("current", 0, {
  company: "Synthetic Enterprise Systems",
  descriptionAvailability: "not_entitled",
  primary: true,
  startDate: { precision: "year", value: "2025" },
  title: "Account Executive",
});

export const sourcingProfessionalProfileFixtures = Object.freeze({
  strong: profile(1001, { currentEmployment: [strongCurrent] }),
  weak: profile(1002, { currentEmployment: [weakCurrent] }),
  thin: profile(1003, {
    currentEmployment: [],
    pastEmployment: [],
    profileSummaryAvailability: "not_entitled",
  }),
  concurrentCurrentRoles: profile(1004, {
    currentEmployment: [
      strongCurrent,
      employment("current", 1, {
        company: "Synthetic Advisory Studio",
        description: "Advises a separate company on go-to-market systems.",
        startDate: { precision: "month", value: "2024-01" },
        title: "Advisor",
      }),
    ],
  }),
  withheldDescriptions: profile(1005, {
    currentEmployment: [weakCurrent],
    profileSummaryAvailability: "not_entitled",
  }),
  deniedFields: profile(1006, {
    currentEmployment: [weakCurrent],
    fullNameAvailability: "not_entitled",
    profileSummaryAvailability: "not_entitled",
  }),
  nullPhoto: profile(1007, {
    currentEmployment: [strongCurrent],
    photoValue: null,
  }),
} as const);

function withSnapshotV2Facts(
  snapshot: SourcingProfessionalProfileSnapshot,
  normalizedTitle: string,
): SourcingProfessionalProfileSnapshotV2 {
  const employmentV2 = (
    job: SourcingProfessionalProfileSnapshot["currentEmployment"][number],
  ) => {
    const prefix = `employment.${job.scope}.${job.ordinal}`;
    return {
      ...job,
      seniorityLevel: present(`${prefix}.seniority_level`, "Senior"),
      functionCategory: present(`${prefix}.function_category`, "Sales"),
      yearsAtCompanyRaw: present(`${prefix}.years_at_company_raw`, 3),
      companyStatus: present(`${prefix}.company_status`, "active"),
      companyHeadcountRange: present(
        `${prefix}.company_headcount_range`,
        "51-200",
      ),
      employmentType: unavailable(`${prefix}.employment_type`, "absent"),
      isDefault: present(`${prefix}.is_default`, job.scope === "current"),
      location: unavailable(`${prefix}.location`, "absent"),
    };
  };
  return {
    ...snapshot,
    schemaVersion: 2,
    currentEmployment: snapshot.currentEmployment.map(employmentV2),
    pastEmployment: snapshot.pastEmployment.map(employmentV2),
    profileUpdatedAt: present("basic_profile.profile_updated_at", {
      precision: "day" as const,
      value: "2026-08-30",
    }),
    profileRanking: unavailable("basic_profile.profile_ranking", "absent"),
    normalizedTitle: present("basic_profile.normalized_title", normalizedTitle),
  };
}

/** Snapshot schema v2 produced by the V2 Search projection. */
export const sourcingProfessionalProfileV2Fixtures = Object.freeze({
  strong: withSnapshotV2Facts(
    sourcingProfessionalProfileFixtures.strong,
    "Sales Development Representative",
  ),
  thin: withSnapshotV2Facts(
    sourcingProfessionalProfileFixtures.thin,
    "Account Executive",
  ),
} as const);

/**
 * A synthetic New York senior software engineer whose descriptions and summary
 * are withheld, so structured location, seniority and tenure can resolve while
 * prose criteria cannot. Used by the scorer prompt v3 canary.
 */
export const sourcingEngineerProfileV2Fixture: SourcingProfessionalProfileSnapshotV2 =
  (() => {
    const base = profile(1101, {
      currentEmployment: [
        employment("current", 0, {
          company: "Synthetic Payments Platform",
          descriptionAvailability: "not_entitled",
          primary: true,
          startDate: { precision: "month", value: "2023-04" },
          title: "Senior Software Engineer",
        }),
      ],
      pastEmployment: [
        employment("past", 0, {
          company: "Synthetic Logistics Cloud",
          descriptionAvailability: "not_entitled",
          endDate: { precision: "month", value: "2023-03" },
          startDate: { precision: "month", value: "2019-06" },
          title: "Software Engineer",
        }),
      ],
      profileSummaryAvailability: "not_entitled",
    });
    const snapshot = withSnapshotV2Facts(
      {
        ...base,
        headline: present("basic_profile.headline", "Senior Software Engineer"),
        location: {
          raw: present(
            "basic_profile.location_raw",
            "New York, New York, United States",
          ),
          city: present("basic_profile.location_city", "New York"),
          region: present("basic_profile.location_region", "New York"),
          country: present("basic_profile.location_country", "United States"),
        },
      },
      "Senior Software Engineer",
    );
    const engineering = <
      T extends
        SourcingProfessionalProfileSnapshotV2["currentEmployment"][number],
    >(
      job: T,
      seniority: string,
    ): T => ({
      ...job,
      functionCategory: present(
        `employment.${job.scope}.${job.ordinal}.function_category`,
        "Engineering",
      ),
      seniorityLevel: present(
        `employment.${job.scope}.${job.ordinal}.seniority_level`,
        seniority,
      ),
    });
    return {
      ...snapshot,
      currentEmployment: snapshot.currentEmployment.map((job) =>
        engineering(job, "Senior"),
      ),
      pastEmployment: snapshot.pastEmployment.map((job) =>
        engineering(job, "Mid-Senior"),
      ),
    };
  })();

const sourcingFixtureVector = strategyCrustdataGoldenVectors[0];
if (!sourcingFixtureVector)
  throw new TypeError("The sourcing fixture requires an A4 golden vector.");

export const sourcingCrustSearchCompilerInputFixture = Object.freeze({
  asOfDateUtc: sourcingFixtureVector.input.asOfDate,
  filters: sourcingFixtureVector.input.filters,
  mappingContractId: strategyCrustdataMappingContractId,
});

export const sourcingCrustSearchRequestFixture = Object.freeze(
  sourcingCrustSearchRequestSchema.parse({
    fields: [...sourcingProfessionalSearchProjectionV1],
    filters: sourcingFixtureVector.expected,
    limit: 300,
    post_processing: {
      exclude_profiles: [
        "https://www.linkedin.com/in/synthetic-a5-prior-result",
      ],
    },
    sorts: [
      { field: "metadata.updated_at", order: "desc" },
      { field: "crustdata_person_id", order: "asc" },
    ],
  }),
);

export const sourcingScoringBoundaryFixtures = Object.freeze([
  { score: 49.9999, expectedTier: 3 },
  { score: 50, expectedTier: 2 },
  { score: 79.9999, expectedTier: 2 },
  { score: 80, expectedTier: 1 },
] as const);

export const sourcingScoringArithmeticFixtures = Object.freeze([
  {
    id: "weighted_positive_boundary",
    positives: [
      { magnitude: 3, fulfillment: 1, outcome: "matched" },
      { magnitude: 2, fulfillment: 0.5, outcome: "matched" },
    ],
    penalties: [],
    expectedScore: 80,
    expectedCoverage: 1,
  },
  {
    id: "heavy_penalty",
    positives: [{ magnitude: 3, fulfillment: 1, outcome: "matched" }],
    penalties: [{ magnitude: 3, severity: 0.4, outcome: "matched" }],
    expectedScore: 80,
    expectedCoverage: 1,
  },
  {
    id: "unknown_preserves_denominator",
    positives: [
      { magnitude: 3, fulfillment: 1, outcome: "matched" },
      { magnitude: 2, fulfillment: 0, outcome: "unknown" },
    ],
    penalties: [{ magnitude: 3, severity: 0, outcome: "unknown" }],
    expectedScore: 60,
    expectedCoverage: 0.6,
  },
  {
    id: "all_unknown_manual_review",
    positives: [{ magnitude: 3, fulfillment: 0, outcome: "unknown" }],
    penalties: [],
    expectedScore: 0,
    expectedCoverage: 0,
  },
] as const);

/**
 * Scoring policy v2: a positive criterion unresolvable on the evidence scope
 * is unknown, leaves the score denominator and still counts against coverage;
 * Tier 1 needs coverage 0.50 and Tier 2 needs 0.35.
 */
export const sourcingScoringPolicyV2ArithmeticFixtures = Object.freeze([
  {
    id: "unresolvable_excluded_from_denominator",
    positives: [
      { magnitude: 3, fulfillment: 1, outcome: "matched", resolvable: true },
      { magnitude: 2, fulfillment: 0, outcome: "unknown", resolvable: false },
    ],
    penalties: [],
    expectedScore: 100,
    expectedCoverage: 0.6,
    expectedTier: 1,
    expectedNeedsEnrichedEvidence: false,
    expectedUnresolvableWeight: 2,
  },
  {
    id: "coverage_floor_caps_tier",
    positives: [
      { magnitude: 1, fulfillment: 1, outcome: "matched", resolvable: true },
      { magnitude: 3, fulfillment: 0, outcome: "unknown", resolvable: false },
    ],
    penalties: [],
    expectedScore: 100,
    expectedCoverage: 0.25,
    expectedTier: 3,
    expectedNeedsEnrichedEvidence: true,
    expectedUnresolvableWeight: 3,
  },
] as const);

/**
 * Synthetic reconstruction of the fifteen criteria behind the 2026-09-10
 * String AI Sourcing Run diagnosis: location, a senior title and two
 * management/founder title penalties are resolvable on Search; the remaining
 * eleven need prose evidence Search does not return. `expected` is classifier
 * v1; an entry whose v2 classification differs also carries `expectedV2`.
 */
export const sourcingStringAiCriterionEvidenceFixture = Object.freeze([
  {
    id: "nyc_area_or_relocation_fit",
    effect: "positive",
    magnitude: 3,
    label: "NYC area or relocation fit",
    description:
      "Lives in the New York City metro area or states willingness to relocate there.",
    expected: { evidenceKinds: ["location"], resolvableOnSearch: true },
    // Classifier v2 files the willingness-to-relocate clause separately.
    expectedV2: {
      evidenceKinds: ["location", "relocation"],
      resolvableOnSearch: true,
    },
  },
  {
    id: "production_software_ownership",
    effect: "positive",
    magnitude: 3,
    label: "Production software ownership",
    description: "Owned production software used by customers.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "end_to_end_delivery",
    effect: "positive",
    magnitude: 2,
    label: "End-to-end delivery",
    description: "Delivered features end-to-end from design through launch.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "hands_on_ic_judgment",
    effect: "positive",
    magnitude: 3,
    label: "Hands-on independent IC judgment",
    description:
      "Makes hands-on technical decisions independently as an individual contributor.",
    expected: { evidenceKinds: ["prose", "title"], resolvableOnSearch: false },
  },
  {
    id: "broad_responsibility_environment",
    effect: "positive",
    magnitude: 2,
    label: "Broad responsibility environment",
    description: "Took broad responsibility in a small team environment.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "senior_software_engineer_title",
    effect: "positive",
    magnitude: 2,
    label: "Senior software engineering title",
    description: "Holds or held a senior software engineer title.",
    expected: {
      evidenceKinds: ["seniority", "title"],
      resolvableOnSearch: true,
    },
  },
  {
    id: "backend_typescript_expertise",
    effect: "positive",
    magnitude: 2,
    label: "Backend TypeScript expertise",
    description: "Builds backend services in TypeScript.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "distributed_systems_depth",
    effect: "positive",
    magnitude: 2,
    label: "Distributed systems depth",
    description: "Designed and operated distributed systems at scale.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "early_stage_startup_pace",
    effect: "positive",
    magnitude: 1,
    label: "Early-stage startup pace",
    description:
      "Thrives with ambiguity and fast iteration at early-stage startups.",
    expected: {
      evidenceKinds: ["company_size", "prose"],
      resolvableOnSearch: false,
    },
  },
  {
    id: "product_collaboration",
    effect: "positive",
    magnitude: 1,
    label: "Product collaboration",
    description: "Collaborates closely with product and design partners.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "peer_mentoring",
    effect: "positive",
    magnitude: 1,
    label: "Peer mentoring",
    description: "Mentors other engineers through code review.",
    expected: { evidenceKinds: ["prose", "title"], resolvableOnSearch: false },
  },
  {
    id: "founder_or_executive_title",
    effect: "penalty",
    magnitude: 3,
    label: "Founder or executive title",
    description:
      "Current title is founder, co-founder, CEO, CTO or another chief executive title.",
    expected: { evidenceKinds: ["title"], resolvableOnSearch: true },
  },
  {
    id: "people_management_track",
    effect: "penalty",
    magnitude: 2,
    label: "People management track",
    description:
      "Current title is engineering manager, director, VP or head of engineering.",
    expected: { evidenceKinds: ["title"], resolvableOnSearch: true },
  },
  {
    id: "no_recent_hands_on_coding",
    effect: "penalty",
    magnitude: 2,
    label: "No recent hands-on coding",
    description: "Has not written production code hands-on in recent roles.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
  {
    id: "consulting_only_background",
    effect: "penalty",
    magnitude: 1,
    label: "Consulting-only background",
    description:
      "Career consists only of agency or consulting engagements without product ownership.",
    expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
  },
] as const);

export const sourcingReceiptConformanceFixtures = Object.freeze({
  malformedEnvelope: { profiles: "not-an-array", total_count: -1 },
  duplicateProviderId: {
    profiles: [{ crustdata_person_id: 1001 }, { crustdata_person_id: 1001 }],
    next_cursor: null,
    total_count: 2,
  },
  mismatchedIdentity: {
    expectedProviderPersonId: 1001,
    observedProviderPersonId: 1002,
    expectedProfileUrl: "https://www.linkedin.com/in/synthetic-a5-1001",
    observedProfileUrl: "https://www.linkedin.com/in/synthetic-a5-1002",
  },
} as const);

export const sourcingImportResolutionFixtures = Object.freeze({
  ambiguous: { matchCount: 2, state: "ambiguous" },
  notFoundWithEvidence: {
    suppliedFields: ["full_name", "company", "title", "profile_text"],
    state: "not_found_limited_evidence",
  },
  notFoundUrlOnly: {
    suppliedFields: ["linkedin_url"],
    state: "needs_information",
  },
  redacted: { state: "redacted" },
} as const);
