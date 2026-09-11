import {
  sourcingCrustSearchRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataGoldenVectors,
  strategyCrustdataMappingContractId,
  type SourcingProfessionalProfileSnapshot,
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
    skills: unavailable("professional_network.skills", "unsupported"),
    honors: unavailable("professional_network.honors", "not_requested"),
    certifications: unavailable(
      "professional_network.certifications",
      "not_entitled",
    ),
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
