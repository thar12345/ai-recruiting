import { z } from "zod";

import {
  strategyCompanyStatusVocabularyV3,
  strategyFunctionVocabularyV3,
  strategySeniorityVocabularyV3,
  type StrategyBooleanFieldV3,
  type StrategyEnumSetFieldV3,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
  type StrategyIntegerBoundFieldV3,
  type StrategyRecencyFieldV3,
  type StrategySetFieldV1,
  type StrategyTextFieldV1,
  type StrategyTextFieldV3,
} from "@provena/domain";

import {
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  strategyFiltersV1Schema,
  strategyFiltersV2Schema,
  strategyFiltersV3Schema,
  strategyLatitudeSchema,
  strategyLongitudeSchema,
} from "./strategy.ts";

export const strategyCrustdataApiVersion = "2025-11-01" as const;
export const strategyCrustdataContractVerifiedAt = "2026-09-07" as const;
export const strategyCrustdataContractVerifiedAtV2 = "2026-09-08" as const;
/** Source review date only; account vocabulary and operators await a canary. */
export const strategyCrustdataContractVerifiedAtV3 = "2026-09-11" as const;
export const strategyCrustdataPrimaryReferences = Object.freeze([
  "https://docs.crustdata.com/person-docs/search/reference",
  "https://docs.crustdata.com/openapi-specs/2025-11-01/introduction",
  "https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields",
] as const);

const textPaths = Object.freeze({
  any_title: "experience.employment_details.title",
  current_role_description: "experience.employment_details.current.description",
  current_title: "experience.employment_details.current.title",
  headline: "basic_profile.headline",
  past_title: "experience.employment_details.past.title",
  profile_summary: "basic_profile.summary",
  skill: "skills.professional_network_skills",
} as const satisfies Readonly<Record<StrategyTextFieldV1, string>>);

const setPaths = Object.freeze({
  any_company_domain: "experience.employment_details.company_website_domain",
  any_company_industry: "experience.employment_details.company_industries",
  any_company_name: "experience.employment_details.company_name",
  any_title: "experience.employment_details.title",
  current_company_domain:
    "experience.employment_details.current.company_website_domain",
  current_company_industry:
    "experience.employment_details.current.company_industries",
  current_company_name: "experience.employment_details.current.company_name",
  current_company_type: "experience.employment_details.current.company_type",
  current_title: "experience.employment_details.current.title",
  past_company_domain:
    "experience.employment_details.past.company_website_domain",
  past_company_industry:
    "experience.employment_details.past.company_industries",
  past_company_name: "experience.employment_details.past.company_name",
  past_title: "experience.employment_details.past.title",
  person_city: "basic_profile.location.city",
  person_country: "basic_profile.location.country",
  person_region: "basic_profile.location.state",
} as const satisfies Readonly<Record<StrategySetFieldV1, string>>);

export const strategyCrustdataPreflightPolicyVersion = 2 as const;

type FilterCapability = Readonly<{
  accountFilterGrant: "not_reported_by_permissions_endpoint";
  autocomplete: "documented" | "not_applicable" | "unverified";
  execution:
    | "supported_by_published_registry"
    | "strategy_requires_compatibility_review";
  responseEvidence:
    | "observed_enabled"
    | "observed_not_entitled"
    | "published_not_returned"
    | "unverified";
  scope: "any_employment" | "current_employment" | "past_employment" | "person";
}>;

const supported = (
  scope: FilterCapability["scope"],
  responseEvidence: FilterCapability["responseEvidence"],
  autocomplete: FilterCapability["autocomplete"],
): FilterCapability =>
  Object.freeze({
    accountFilterGrant: "not_reported_by_permissions_endpoint",
    autocomplete,
    execution: "supported_by_published_registry",
    responseEvidence,
    scope,
  });

/**
 * Reviewed execution evidence for every A4 leaf field. Account response-field
 * grants never authorize a filter. A differing autocomplete suggestion is a
 * repair proposal, not a replacement literal.
 */
export const strategyCrustdataFilterCapabilityMatrix = Object.freeze({
  text: Object.freeze({
    any_title: supported("any_employment", "observed_enabled", "unverified"),
    current_role_description: Object.freeze({
      accountFilterGrant: "not_reported_by_permissions_endpoint",
      autocomplete: "not_applicable",
      execution: "strategy_requires_compatibility_review",
      responseEvidence: "observed_not_entitled",
      scope: "current_employment",
    } as const satisfies FilterCapability),
    current_title: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    headline: supported("person", "observed_enabled", "documented"),
    past_title: supported("past_employment", "observed_enabled", "documented"),
    profile_summary: supported(
      "person",
      "published_not_returned",
      "not_applicable",
    ),
    skill: supported("person", "published_not_returned", "documented"),
  } satisfies Readonly<Record<StrategyTextFieldV1, FilterCapability>>),
  set: Object.freeze({
    any_company_domain: supported(
      "any_employment",
      "observed_enabled",
      "unverified",
    ),
    any_company_industry: supported(
      "any_employment",
      "observed_enabled",
      "unverified",
    ),
    any_company_name: supported(
      "any_employment",
      "observed_enabled",
      "unverified",
    ),
    any_title: supported("any_employment", "observed_enabled", "unverified"),
    current_company_domain: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    current_company_industry: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    current_company_name: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    current_company_type: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    current_title: supported(
      "current_employment",
      "observed_enabled",
      "documented",
    ),
    past_company_domain: supported(
      "past_employment",
      "observed_enabled",
      "unverified",
    ),
    past_company_industry: supported(
      "past_employment",
      "observed_enabled",
      "unverified",
    ),
    past_company_name: supported(
      "past_employment",
      "observed_enabled",
      "documented",
    ),
    past_title: supported("past_employment", "observed_enabled", "documented"),
    person_city: supported("person", "observed_enabled", "documented"),
    person_country: supported("person", "observed_enabled", "documented"),
    person_region: supported("person", "observed_enabled", "documented"),
  } satisfies Readonly<Record<StrategySetFieldV1, FilterCapability>>),
  currentCompanyHeadcount: supported(
    "current_employment",
    "observed_enabled",
    "not_applicable",
  ),
  currentRoleIsPrimary: supported(
    "current_employment",
    "observed_enabled",
    "not_applicable",
  ),
  currentRoleTenure: supported(
    "current_employment",
    "observed_enabled",
    "not_applicable",
  ),
  personLocationRadius: supported(
    "person",
    "observed_enabled",
    "not_applicable",
  ),
} as const);

/**
 * Data-only mapping handed to A5. It deliberately contains no compiler, client,
 * endpoint entitlement, request defaults, or fallback semantics.
 */
export const strategyCrustdataMappingManifest = Object.freeze({
  apiVersion: strategyCrustdataApiVersion,
  boolean: Object.freeze({
    field: "current_role_is_primary",
    operator: "=",
    path: "experience.employment_details.current.is_default",
    value: true,
  } as const),
  contractId: strategyCrustdataMappingContractId,
  endpoint: Object.freeze({
    method: "POST",
    path: "/person/search",
    versionHeader: "x-api-version",
  } as const),
  groups: Object.freeze({
    all: "and",
    any: "or",
    same_employment: Object.freeze({ all: "and", any: "or" }),
    same_employment_hard: Object.freeze({ all: "and", any: "or" }),
  } as const),
  headcount: Object.freeze({
    field: "current_company_headcount",
    operators: Object.freeze({ gt: ">", gte: "=>", lt: "<", lte: "=<" }),
    path: "experience.employment_details.current.company_headcount_latest",
  } as const),
  radius: Object.freeze({
    field: "person_location",
    operators: Object.freeze({
      outside: "geo_exclude",
      within: "geo_distance",
    }),
    path: "professional_network.location.raw",
    unit: "km",
  } as const),
  set: Object.freeze({
    fields: setPaths,
    operators: Object.freeze({ exclude: "not_in", include: "in" }),
  } as const),
  tenureMonths: Object.freeze({
    boundary: "subtract_clamped_calendar_months_from_as_of_date_utc",
    field: "current_role_tenure",
    operators: Object.freeze({ gt: "<", gte: "=<", lt: ">", lte: "=>" }),
    path: "experience.employment_details.current.start_date",
  } as const),
  text: Object.freeze({
    fields: textPaths,
    operators: Object.freeze({
      exclude: Object.freeze({ phrase: "(!)" }),
      include: Object.freeze({ all_words: "(.)", phrase: "[.]" }),
    }),
  } as const),
  valuePolicy: Object.freeze({
    autocomplete: Object.freeze({
      coverage: "allowlisted_and_incomplete",
      currentPastAnyVocabularyEquivalence: "unverified",
      differingSuggestionOutcome: "fail_before_call",
      equality: "exact_utf8_bytes",
      substitution: "forbidden",
    } as const),
    canonicalLiteral: "trim_nfc_preserve_case",
    companyName: "exact_approved_literal_never_provider_id",
    companyDomain: "lowercase_bare_domain",
    locationValues: "full_human_labels",
    selectedAccountPreflight: Object.freeze({
      accountEvidenceEndpoint: "/account/endpoints",
      apiVersion: "required_exact_match",
      endpointEvidenceScope: "endpoint_response_fields_and_rpm_only",
      endpointPermission: "required",
      filterPermissionEvidence: "reviewed_published_registry",
      filtersSchemaVersion: 1,
      freeTextAutocomplete: "not_required",
      indexedLiteral:
        "required_only_for_reviewed_autocomplete_backed_categorical_fields",
      keyPermission: "required",
      mappingContractId: "required_exact_match",
      preflightPolicyVersion: strategyCrustdataPreflightPolicyVersion,
      rateLimit: "required",
      responseFieldDenialEffect: "evidence_unknown_never_filter_removal",
      suggestionMismatch: "member_confirmed_repair_required",
      unknownOutcome: "fail_before_call",
    } as const),
    setDuplicates: "reject_exact_post_normalization",
    setOrder: "utf8_bytes_ascending",
  } as const),
  verifiedAt: strategyCrustdataContractVerifiedAt,
} as const);

/**
 * Filters V2 changes only current-role-description correlation. Provider paths,
 * operators, canonicalization and endpoint semantics remain the reviewed V1
 * meanings and are referenced rather than redefined.
 */
export const strategyCrustdataMappingManifestV2 = Object.freeze({
  ...strategyCrustdataMappingManifest,
  contractId: strategyCrustdataMappingContractIdV2,
  valuePolicy: Object.freeze({
    ...strategyCrustdataMappingManifest.valuePolicy,
    selectedAccountPreflight: Object.freeze({
      ...strategyCrustdataMappingManifest.valuePolicy.selectedAccountPreflight,
      filtersSchemaVersion: 2,
    }),
  }),
  verifiedAt: strategyCrustdataContractVerifiedAtV2,
} as const);

export const strategyCrustdataFilterCapabilityMatrixV2 = Object.freeze({
  ...strategyCrustdataFilterCapabilityMatrix,
  text: Object.freeze({
    ...strategyCrustdataFilterCapabilityMatrix.text,
    current_role_description: supported(
      "current_employment",
      "observed_not_entitled",
      "not_applicable",
    ),
  }),
} as const);

const textPathsV3 = Object.freeze({
  ...textPaths,
  education_field_of_study: "education.schools.field_of_study",
} as const satisfies Readonly<Record<StrategyTextFieldV3, string>>);

const enumSetPathsV3 = Object.freeze({
  any_function: "experience.employment_details.function_category",
  any_seniority: "experience.employment_details.seniority_level",
  current_company_status:
    "experience.employment_details.current.company_status",
  current_function: "experience.employment_details.current.function_category",
  current_seniority: "experience.employment_details.current.seniority_level",
  past_function: "experience.employment_details.past.function_category",
  past_seniority: "experience.employment_details.past.seniority_level",
} as const satisfies Readonly<Record<StrategyEnumSetFieldV3, string>>);

const integerBoundPathsV3 = Object.freeze({
  current_company_headcount:
    "experience.employment_details.current.company_headcount_latest",
  current_company_tenure_years:
    "experience.employment_details.current.years_at_company_raw",
  past_company_headcount:
    "experience.employment_details.past.company_headcount_latest",
  years_of_experience: "years_of_experience_raw",
} as const satisfies Readonly<Record<StrategyIntegerBoundFieldV3, string>>);

const recencyPathsV3 = Object.freeze({
  // The account refuses `past.end_date` as a filter field (2026-09-11). Any
  // employment end date works because a current role carries no end date.
  past_role_ended_within: "experience.employment_details.end_date",
  profile_updated_within: "metadata.updated_at",
} as const satisfies Readonly<Record<StrategyRecencyFieldV3, string>>);

const booleanConditionsV3 = Object.freeze({
  current_role_is_primary: Object.freeze({
    operator: "=",
    path: "experience.employment_details.current.is_default",
    value: true,
  } as const),
  // A profile without a current title has no current employment entry.
  no_current_employment: Object.freeze({
    operator: "is_null",
    path: "experience.employment_details.current.title",
    value: null,
  } as const),
  open_to_work: Object.freeze({
    operator: "in",
    path: "professional_network.open_to_cards",
    value: Object.freeze(["CAREER_INTEREST"] as const),
  } as const),
  recently_changed_jobs: Object.freeze({
    operator: "=",
    path: "recently_changed_jobs",
    value: true,
  } as const),
} as const satisfies Readonly<
  Record<
    StrategyBooleanFieldV3,
    Readonly<{ operator: string; path: string; value: unknown }>
  >
>);

/**
 * Filters V3 widens the vocabulary without redefining any V2 leaf. New
 * paths, operators and the closed vocabularies are published documentation
 * that a free canary must observe before a gate is enabled.
 */
export const strategyCrustdataMappingManifestV3 = Object.freeze({
  ...strategyCrustdataMappingManifestV2,
  booleans: booleanConditionsV3,
  contractId: strategyCrustdataMappingContractIdV3,
  enumSet: Object.freeze({
    fields: enumSetPathsV3,
    // One equality per value keeps enum matching exact; several values OR.
    multipleValues: "or_group_of_equalities",
    operator: "=",
    vocabularies: Object.freeze({
      companyStatus: strategyCompanyStatusVocabularyV3,
      function: strategyFunctionVocabularyV3,
      seniority: strategySeniorityVocabularyV3,
    }),
  } as const),
  integerBounds: Object.freeze({
    fields: integerBoundPathsV3,
    operators: Object.freeze({ gt: ">", gte: "=>", lt: "<", lte: "=<" }),
  } as const),
  recencyMonths: Object.freeze({
    boundary: "subtract_clamped_calendar_months_from_as_of_date_utc",
    fields: recencyPathsV3,
    operator: "=>",
  } as const),
  text: Object.freeze({
    ...strategyCrustdataMappingManifestV2.text,
    fields: textPathsV3,
  }),
  valuePolicy: Object.freeze({
    ...strategyCrustdataMappingManifestV2.valuePolicy,
    selectedAccountPreflight: Object.freeze({
      ...strategyCrustdataMappingManifestV2.valuePolicy
        .selectedAccountPreflight,
      filtersSchemaVersion: 3,
    }),
  }),
  verifiedAt: strategyCrustdataContractVerifiedAtV3,
} as const);

/**
 * Search returns seniority, function, company status, headcount, tenure,
 * end date and update time, but only filters on open-to-work, recent job
 * change, total years and field of study: those are observed_not_entitled.
 */
export const strategyCrustdataFilterCapabilityMatrixV3 = Object.freeze({
  ...strategyCrustdataFilterCapabilityMatrixV2,
  boolean: Object.freeze({
    current_role_is_primary: supported(
      "current_employment",
      "observed_enabled",
      "not_applicable",
    ),
    no_current_employment: supported(
      "current_employment",
      "observed_enabled",
      "not_applicable",
    ),
    open_to_work: supported(
      "person",
      "observed_not_entitled",
      "not_applicable",
    ),
    recently_changed_jobs: supported(
      "person",
      "observed_not_entitled",
      "not_applicable",
    ),
  } satisfies Readonly<Record<StrategyBooleanFieldV3, FilterCapability>>),
  enumSet: Object.freeze({
    any_function: supported("any_employment", "observed_enabled", "unverified"),
    any_seniority: supported(
      "any_employment",
      "observed_enabled",
      "unverified",
    ),
    current_company_status: supported(
      "current_employment",
      "observed_enabled",
      "unverified",
    ),
    current_function: supported(
      "current_employment",
      "observed_enabled",
      "unverified",
    ),
    current_seniority: supported(
      "current_employment",
      "observed_enabled",
      "unverified",
    ),
    past_function: supported(
      "past_employment",
      "observed_enabled",
      "unverified",
    ),
    past_seniority: supported(
      "past_employment",
      "observed_enabled",
      "unverified",
    ),
  } satisfies Readonly<Record<StrategyEnumSetFieldV3, FilterCapability>>),
  integerBound: Object.freeze({
    current_company_headcount: supported(
      "current_employment",
      "observed_enabled",
      "not_applicable",
    ),
    current_company_tenure_years: supported(
      "current_employment",
      "observed_enabled",
      "not_applicable",
    ),
    past_company_headcount: supported(
      "past_employment",
      "observed_enabled",
      "not_applicable",
    ),
    years_of_experience: supported(
      "person",
      "observed_not_entitled",
      "not_applicable",
    ),
  } satisfies Readonly<Record<StrategyIntegerBoundFieldV3, FilterCapability>>),
  recencyMonths: Object.freeze({
    past_role_ended_within: supported(
      "past_employment",
      "observed_enabled",
      "not_applicable",
    ),
    profile_updated_within: supported(
      "person",
      "observed_enabled",
      "not_applicable",
    ),
  } satisfies Readonly<Record<StrategyRecencyFieldV3, FilterCapability>>),
  text: Object.freeze({
    ...strategyCrustdataFilterCapabilityMatrixV2.text,
    education_field_of_study: supported(
      "person",
      "observed_not_entitled",
      "not_applicable",
    ),
  } satisfies Readonly<Record<StrategyTextFieldV3, FilterCapability>>),
} as const);

const checksumPattern = /^[0-9a-f]{64}$/u;
const wireDomainPattern =
  /^(?=.{1,200}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

function codePointLength(value: string): number {
  return [...value].length;
}

function isCanonicalWireLiteral(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    codePointLength(value) <= 200 &&
    !value.includes("|") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const sharedLength = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = (leftBytes[index] ?? 0) - (rightBytes[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

function isUniqueAndSorted(values: readonly string[]): boolean {
  return values.every(
    (value, index) =>
      index === 0 || compareUtf8(values[index - 1] ?? "", value) < 0,
  );
}

const wireLiteralSchema = z.string().refine(isCanonicalWireLiteral, {
  message:
    "Wire literals must be trim-stable NFC, control-free, pipe-free, and at most 200 code points.",
});

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Date must be a real UTC calendar date.");

const crustTextConditionSchema = z
  .object({
    field: z.enum([
      "experience.employment_details.current.title",
      "experience.employment_details.past.title",
      "experience.employment_details.title",
      "basic_profile.headline",
      "basic_profile.summary",
      "experience.employment_details.current.description",
      "skills.professional_network_skills",
    ]),
    type: z.enum(["(.)", "[.]", "(!)"]),
    value: wireLiteralSchema,
  })
  .strict();
const crustSetConditionSchema = z
  .object({
    field: z.enum([
      "experience.employment_details.current.title",
      "experience.employment_details.past.title",
      "experience.employment_details.title",
      "experience.employment_details.current.company_name",
      "experience.employment_details.past.company_name",
      "experience.employment_details.company_name",
      "experience.employment_details.current.company_website_domain",
      "experience.employment_details.past.company_website_domain",
      "experience.employment_details.company_website_domain",
      "experience.employment_details.current.company_industries",
      "experience.employment_details.past.company_industries",
      "experience.employment_details.company_industries",
      "experience.employment_details.current.company_type",
      "basic_profile.location.country",
      "basic_profile.location.state",
      "basic_profile.location.city",
    ]),
    type: z.enum(["in", "not_in"]),
    value: z.array(wireLiteralSchema).min(1).max(25).refine(isUniqueAndSorted, {
      message: "Wire set values must be unique and sorted by UTF-8 bytes.",
    }),
  })
  .strict()
  .superRefine((condition, context) => {
    if (
      condition.field.endsWith(".company_website_domain") ||
      condition.field === "experience.employment_details.company_website_domain"
    ) {
      condition.value.forEach((value, index) => {
        if (!wireDomainPattern.test(value)) {
          context.addIssue({
            code: "custom",
            message: "Wire company domains must be lower-case bare domains.",
            path: ["value", index],
          });
        }
      });
    }
  });
const crustNumberConditionSchema = z
  .object({
    field: z.literal(
      "experience.employment_details.current.company_headcount_latest",
    ),
    type: z.enum([">", "=>", "<", "=<"]),
    value: z.number().int().min(1).max(10_000_000),
  })
  .strict();
const crustDateConditionSchema = z
  .object({
    field: z.literal("experience.employment_details.current.start_date"),
    type: z.enum([">", "=>", "<", "=<"]),
    value: isoDateSchema,
  })
  .strict();
const crustBooleanConditionSchema = z
  .object({
    field: z.literal("experience.employment_details.current.is_default"),
    type: z.literal("="),
    value: z.literal(true),
  })
  .strict();
const crustRadiusValueSchema = z.union([
  z
    .object({
      distance: z.number().finite().min(1).max(500),
      location: wireLiteralSchema,
      unit: z.literal("km"),
    })
    .strict(),
  z
    .object({
      distance: z.number().finite().min(1).max(500),
      lat_lng: z.tuple([
        z.number().min(-90).max(90),
        z.number().min(-180).max(180),
      ]),
      unit: z.literal("km"),
    })
    .strict(),
]);
const crustRadiusConditionSchema = z
  .object({
    field: z.literal("professional_network.location.raw"),
    type: z.enum(["geo_distance", "geo_exclude"]),
    value: crustRadiusValueSchema,
  })
  .strict();

type StrategyCrustdataWireNode =
  | z.output<typeof crustTextConditionSchema>
  | z.output<typeof crustSetConditionSchema>
  | z.output<typeof crustNumberConditionSchema>
  | z.output<typeof crustDateConditionSchema>
  | z.output<typeof crustBooleanConditionSchema>
  | z.output<typeof crustRadiusConditionSchema>
  | Readonly<{
      conditions: readonly StrategyCrustdataWireNode[];
      op: "and" | "or";
    }>;

const strategyCrustdataWireLeafSchema: z.ZodType<StrategyCrustdataWireNode> =
  z.union([
    crustTextConditionSchema,
    crustSetConditionSchema,
    crustNumberConditionSchema,
    crustDateConditionSchema,
    crustBooleanConditionSchema,
    crustRadiusConditionSchema,
  ]);

function createWireGroupSchema(
  childSchema: z.ZodType<StrategyCrustdataWireNode>,
): z.ZodType<StrategyCrustdataWireNode> {
  return z
    .object({
      conditions: z.array(childSchema).min(1).max(20),
      op: z.enum(["and", "or"]),
    })
    .strict();
}

function includeOneMoreWireGroupLevel(
  childSchema: z.ZodType<StrategyCrustdataWireNode>,
): z.ZodType<StrategyCrustdataWireNode> {
  return z.union([
    strategyCrustdataWireLeafSchema,
    createWireGroupSchema(childSchema),
  ]);
}

// StrategyFiltersV1 permits at most four semantic group levels. Building the
// schema bottom-up keeps hostile deeply nested JSON from reaching z.lazy.
const strategyCrustdataWireNodeDepthOneSchema = includeOneMoreWireGroupLevel(
  strategyCrustdataWireLeafSchema,
);
const strategyCrustdataWireNodeDepthTwoSchema = includeOneMoreWireGroupLevel(
  strategyCrustdataWireNodeDepthOneSchema,
);
const strategyCrustdataWireNodeDepthThreeSchema = includeOneMoreWireGroupLevel(
  strategyCrustdataWireNodeDepthTwoSchema,
);
const strategyCrustdataWireNodeDepthFourSchema = includeOneMoreWireGroupLevel(
  strategyCrustdataWireNodeDepthThreeSchema,
);

export type StrategyCrustdataWireFilter = Readonly<{
  conditions: readonly StrategyCrustdataWireNode[];
  op: "and";
}>;

function inspectWireNode(
  node: StrategyCrustdataWireNode,
): Readonly<{ leafCount: number }> {
  if (!("conditions" in node)) {
    return Object.freeze({ leafCount: 1 });
  }
  return node.conditions.reduce(
    (result, child) => {
      const inspected = inspectWireNode(child);
      return {
        leafCount: result.leafCount + inspected.leafCount,
      };
    },
    { leafCount: 0 },
  );
}

export const strategyCrustdataWireFilterSchema: z.ZodType<StrategyCrustdataWireFilter> =
  z
    .object({
      conditions: z
        .array(strategyCrustdataWireNodeDepthFourSchema)
        .min(1)
        .max(21),
      op: z.literal("and"),
    })
    .strict()
    .superRefine((filter, context) => {
      const compiledRoot = filter.conditions[0];
      if (compiledRoot === undefined || !("conditions" in compiledRoot)) {
        context.addIssue({
          code: "custom",
          message:
            "A4 wire output must preserve the compiled root group as its first outer conjunction condition.",
          path: ["conditions", 0],
        });
      }
      const inspected = inspectWireNode(filter);
      if (inspected.leafCount > 40) {
        context.addIssue({
          code: "custom",
          message: "A4 wire output may contain at most 40 scalar conditions.",
          path: ["conditions"],
        });
      }
    });

const crustTextConditionV3Schema = z
  .object({
    field: z.enum([
      "experience.employment_details.current.title",
      "experience.employment_details.past.title",
      "experience.employment_details.title",
      "basic_profile.headline",
      "basic_profile.summary",
      "experience.employment_details.current.description",
      "skills.professional_network_skills",
      "education.schools.field_of_study",
    ]),
    type: z.enum(["(.)", "[.]", "(!)"]),
    value: wireLiteralSchema,
  })
  .strict();

const crustEnumConditionV3Schema = z
  .object({
    field: z.enum([
      "experience.employment_details.current.seniority_level",
      "experience.employment_details.past.seniority_level",
      "experience.employment_details.seniority_level",
      "experience.employment_details.current.function_category",
      "experience.employment_details.past.function_category",
      "experience.employment_details.function_category",
      "experience.employment_details.current.company_status",
    ]),
    type: z.literal("="),
    value: wireLiteralSchema,
  })
  .strict()
  .superRefine((condition, context) => {
    const vocabulary: readonly string[] = condition.field.endsWith(
      ".seniority_level",
    )
      ? strategySeniorityVocabularyV3
      : condition.field.endsWith(".function_category")
        ? strategyFunctionVocabularyV3
        : strategyCompanyStatusVocabularyV3;
    if (!vocabulary.includes(condition.value)) {
      context.addIssue({
        code: "custom",
        message: "Enum wire values must use a canonical vocabulary label.",
        path: ["value"],
      });
    }
  });

const crustPersonNumberConditionV3Schema = z
  .object({
    field: z.enum([
      "experience.employment_details.past.company_headcount_latest",
      "experience.employment_details.current.years_at_company_raw",
      "years_of_experience_raw",
    ]),
    type: z.enum([">", "=>", "<", "=<"]),
    value: z.number().int().min(0).max(10_000_000),
  })
  .strict()
  .superRefine((condition, context) => {
    const years =
      condition.field !==
      "experience.employment_details.past.company_headcount_latest";
    if (years ? condition.value > 60 : condition.value < 1) {
      context.addIssue({
        code: "custom",
        message: "The wire bound is outside the range its field accepts.",
        path: ["value"],
      });
    }
  });

const crustRecencyDateConditionV3Schema = z
  .object({
    field: z.enum([
      "experience.employment_details.end_date",
      "metadata.updated_at",
    ]),
    type: z.literal("=>"),
    value: isoDateSchema,
  })
  .strict();

const crustSignalConditionV3Schema = z.union([
  z
    .object({
      field: z.literal("recently_changed_jobs"),
      type: z.literal("="),
      value: z.literal(true),
    })
    .strict(),
  z
    .object({
      field: z.literal("professional_network.open_to_cards"),
      type: z.literal("in"),
      value: z.tuple([z.literal("CAREER_INTEREST")]),
    })
    .strict(),
]);

const crustNullCheckConditionV3Schema = z
  .object({
    field: z.literal("experience.employment_details.current.title"),
    type: z.literal("is_null"),
    value: z.null(),
  })
  .strict();

/**
 * Only a resolved company cohort adds this condition to a route's person
 * request; the Strategy compiler never emits a provider company identity.
 */
const crustCompanyIdConditionV3Schema = z
  .object({
    field: z.enum([
      "experience.employment_details.current.company_id",
      "experience.employment_details.past.company_id",
    ]),
    type: z.literal("in"),
    value: z
      .array(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER))
      .min(1)
      .max(50)
      .refine(
        (ids) => ids.every((id, index) => index === 0 || ids[index - 1]! < id),
        { message: "Company identities must be ascending and unique." },
      ),
  })
  .strict();

type StrategyCrustdataWireNodeV3 =
  | z.output<typeof crustCompanyIdConditionV3Schema>
  | z.output<typeof crustTextConditionV3Schema>
  | z.output<typeof crustSetConditionSchema>
  | z.output<typeof crustNumberConditionSchema>
  | z.output<typeof crustDateConditionSchema>
  | z.output<typeof crustBooleanConditionSchema>
  | z.output<typeof crustRadiusConditionSchema>
  | z.output<typeof crustEnumConditionV3Schema>
  | z.output<typeof crustPersonNumberConditionV3Schema>
  | z.output<typeof crustRecencyDateConditionV3Schema>
  | z.output<typeof crustSignalConditionV3Schema>
  | z.output<typeof crustNullCheckConditionV3Schema>
  | Readonly<{
      conditions: readonly StrategyCrustdataWireNodeV3[];
      op: "and" | "or";
    }>;

const strategyCrustdataWireLeafV3Schema: z.ZodType<StrategyCrustdataWireNodeV3> =
  z.union([
    crustCompanyIdConditionV3Schema,
    crustTextConditionV3Schema,
    crustSetConditionSchema,
    crustNumberConditionSchema,
    crustDateConditionSchema,
    crustBooleanConditionSchema,
    crustRadiusConditionSchema,
    crustEnumConditionV3Schema,
    crustPersonNumberConditionV3Schema,
    crustRecencyDateConditionV3Schema,
    crustSignalConditionV3Schema,
    crustNullCheckConditionV3Schema,
  ]);

function includeOneMoreWireGroupLevelV3(
  childSchema: z.ZodType<StrategyCrustdataWireNodeV3>,
): z.ZodType<StrategyCrustdataWireNodeV3> {
  return z.union([
    strategyCrustdataWireLeafV3Schema,
    z
      .object({
        conditions: z.array(childSchema).min(1).max(20),
        op: z.enum(["and", "or"]),
      })
      .strict(),
  ]);
}

// Filters V3 keeps four semantic group levels; one more wire level is the OR
// of equalities a multi-value closed-vocabulary leaf compiles to.
let strategyCrustdataWireNodeDepthV3Schema = strategyCrustdataWireLeafV3Schema;
for (let level = 1; level <= 5; level += 1) {
  strategyCrustdataWireNodeDepthV3Schema = includeOneMoreWireGroupLevelV3(
    strategyCrustdataWireNodeDepthV3Schema,
  );
}

export type StrategyCrustdataWireFilterV3 = Readonly<{
  conditions: readonly StrategyCrustdataWireNodeV3[];
  op: "and";
}>;

/** Forty leaves of at most twelve closed-vocabulary equalities each. */
export const strategyCrustdataWireFilterV3MaximumScalarConditions =
  480 as const;

function countWireScalarConditionsV3(
  node: StrategyCrustdataWireNodeV3,
): number {
  return "conditions" in node
    ? node.conditions.reduce(
        (count, child) => count + countWireScalarConditionsV3(child),
        0,
      )
    : 1;
}

/**
 * The superset wire grammar: every historical V1/V2 compiled filter parses
 * unchanged, so frozen Run requests remain valid beside V3 requests.
 */
export const strategyCrustdataWireFilterSchemaV3: z.ZodType<StrategyCrustdataWireFilterV3> =
  z
    .object({
      // A root group and twenty hard constraints, plus one company cohort
      // condition a resolved cohort route appends.
      conditions: z
        .array(strategyCrustdataWireNodeDepthV3Schema)
        .min(1)
        .max(22),
      op: z.literal("and"),
    })
    .strict()
    .superRefine((filter, context) => {
      const compiledRoot = filter.conditions[0];
      if (compiledRoot === undefined || !("conditions" in compiledRoot)) {
        context.addIssue({
          code: "custom",
          message:
            "Wire output must preserve the compiled root group as its first outer conjunction condition.",
          path: ["conditions", 0],
        });
      }
      if (
        countWireScalarConditionsV3(filter) >
        strategyCrustdataWireFilterV3MaximumScalarConditions
      ) {
        context.addIssue({
          code: "custom",
          message: `Wire output may contain at most ${strategyCrustdataWireFilterV3MaximumScalarConditions} scalar conditions.`,
          path: ["conditions"],
        });
      }
    });

const brainCoordinateEvidenceSchema = z
  .object({
    contentChecksum: z.string().regex(checksumPattern),
    latitude: strategyLatitudeSchema,
    longitude: strategyLongitudeSchema,
    sourceKey: wireLiteralSchema,
    sourceKind: z.enum(["role_brain_item", "company_brain_item"]),
  })
  .strict();

const strategyGenerationContextSchema = z
  .object({
    brainCoordinateEvidence: z
      .array(brainCoordinateEvidenceSchema)
      .max(40)
      .refine(
        (entries) =>
          new Set(
            entries.map(
              (entry) =>
                `${entry.latitude}\u0000${entry.longitude}\u0000${entry.sourceKind}\u0000${entry.sourceKey}`,
            ),
          ).size === entries.length,
        { message: "Brain coordinate evidence must be unique." },
      ),
    kind: z.literal("brain_generation"),
  })
  .strict();

function collectCoordinateCenters(value: unknown): readonly Readonly<{
  latitude: number;
  longitude: number;
}>[] {
  if (typeof value !== "object" || value === null) return [];
  if (
    "kind" in value &&
    value.kind === "radius" &&
    "center" in value &&
    typeof value.center === "object" &&
    value.center !== null &&
    "kind" in value.center &&
    value.center.kind === "coordinates" &&
    "latitude" in value.center &&
    "longitude" in value.center &&
    typeof value.center.latitude === "number" &&
    typeof value.center.longitude === "number"
  ) {
    return [
      Object.freeze({
        latitude: value.center.latitude,
        longitude: value.center.longitude,
      }),
    ];
  }
  return Object.values(value).flatMap((child) =>
    Array.isArray(child)
      ? child.flatMap((entry) => collectCoordinateCenters(entry))
      : collectCoordinateCenters(child),
  );
}

export const strategyCrustdataConformanceInputSchema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV1Schema,
  })
  .strict();

export const strategyCrustdataConformanceInputV2Schema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV2Schema,
  })
  .strict();

export const strategyCrustdataGeneratedConformanceInputSchema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV1Schema,
    generationContext: strategyGenerationContextSchema,
  })
  .strict()
  .superRefine((input, context) => {
    const coordinates = collectCoordinateCenters(input.filters);
    coordinates.forEach((coordinate, index) => {
      const hasExactBrainEvidence =
        input.generationContext.brainCoordinateEvidence.some(
          (evidence) =>
            evidence.latitude === coordinate.latitude &&
            evidence.longitude === coordinate.longitude,
        );
      if (!hasExactBrainEvidence) {
        context.addIssue({
          code: "custom",
          message:
            "Brain-generated coordinates require an exact structured Brain source pair.",
          path: ["filters", "coordinateCenters", index],
        });
      }
    });
  });

export const strategyCrustdataGeneratedConformanceInputV2Schema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV2Schema,
    generationContext: strategyGenerationContextSchema,
  })
  .strict()
  .superRefine((input, context) => {
    const coordinates = collectCoordinateCenters(input.filters);
    coordinates.forEach((coordinate, index) => {
      const hasExactBrainEvidence =
        input.generationContext.brainCoordinateEvidence.some(
          (evidence) =>
            evidence.latitude === coordinate.latitude &&
            evidence.longitude === coordinate.longitude,
        );
      if (!hasExactBrainEvidence) {
        context.addIssue({
          code: "custom",
          message:
            "Brain-generated coordinates require an exact structured Brain source pair.",
          path: ["filters", "coordinateCenters", index],
        });
      }
    });
  });

export const strategyCrustdataGoldenVectorSchema = z
  .object({
    expected: strategyCrustdataWireFilterSchema,
    id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    input: strategyCrustdataConformanceInputSchema,
    mappingCoverage: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const strategyCrustdataGoldenVectorV2Schema = z
  .object({
    expected: strategyCrustdataWireFilterSchema,
    id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    input: strategyCrustdataConformanceInputV2Schema,
    mappingCoverage: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const strategyCrustdataRejectedVectorSchema = z
  .object({
    expectedReason: z.enum([
      "invalid_filter",
      "invalid_as_of_date",
      "strategy_requires_compatibility_review",
      "ungrounded_generated_coordinates",
    ]),
    id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    input: z
      .object({
        asOfDate: z.unknown(),
        filters: z.unknown(),
        generationContext: z.unknown().optional(),
      })
      .strict(),
  })
  .strict();

const fullFieldCoverageInput = {
  asOfDate: "2024-03-31",
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          id: "current_employment",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "current_title",
                id: "current_title_words",
                kind: "text",
                match: "all_words",
                polarity: "include",
                value: "sales leader",
              },
              {
                field: "current_title",
                id: "current_title_set",
                kind: "set",
                polarity: "include",
                values: ["VP", "vp"],
              },
              {
                field: "current_company_name",
                id: "current_company",
                kind: "set",
                polarity: "include",
                values: ["Example Dynamics"],
              },
              {
                field: "current_company_domain",
                id: "current_domain",
                kind: "set",
                polarity: "include",
                values: ["example.test"],
              },
              {
                field: "current_company_industry",
                id: "current_industry",
                kind: "set",
                polarity: "include",
                values: ["Software"],
              },
              {
                field: "current_company_type",
                id: "current_type",
                kind: "set",
                polarity: "include",
                values: ["Privately Held"],
              },
              {
                comparison: "lt",
                field: "current_company_headcount",
                id: "headcount_lt",
                kind: "integer_bound",
                value: 500,
              },
              {
                comparison: "gte",
                field: "current_role_tenure",
                id: "tenure_gte",
                kind: "tenure_months",
                months: 1,
              },
              {
                field: "current_role_is_primary",
                id: "primary_role",
                kind: "boolean",
                value: true,
              },
            ],
            id: "current_predicate",
            kind: "all",
          },
          scope: "current",
        },
        {
          id: "past_employment",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "past_title",
                id: "past_title_phrase",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "Account Executive",
              },
              {
                field: "past_title",
                id: "past_title_set",
                kind: "set",
                polarity: "include",
                values: ["Seller"],
              },
              {
                field: "past_company_name",
                id: "past_company",
                kind: "set",
                polarity: "include",
                values: ["Synthetic Systems"],
              },
              {
                field: "past_company_domain",
                id: "past_domain",
                kind: "set",
                polarity: "include",
                values: ["synthetic.test"],
              },
              {
                field: "past_company_industry",
                id: "past_industry",
                kind: "set",
                polarity: "include",
                values: ["Technology"],
              },
            ],
            id: "past_predicate",
            kind: "all",
          },
          scope: "past",
        },
        {
          id: "any_employment",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "any_title",
                id: "any_title_words",
                kind: "text",
                match: "all_words",
                polarity: "include",
                value: "revenue operations",
              },
              {
                field: "any_title",
                id: "any_title_set",
                kind: "set",
                polarity: "include",
                values: ["Operator"],
              },
              {
                field: "any_company_name",
                id: "any_company",
                kind: "set",
                polarity: "include",
                values: ["Example Works"],
              },
              {
                field: "any_company_domain",
                id: "any_domain",
                kind: "set",
                polarity: "include",
                values: ["works.test"],
              },
              {
                field: "any_company_industry",
                id: "any_industry",
                kind: "set",
                polarity: "include",
                values: ["Internet"],
              },
            ],
            id: "any_predicate",
            kind: "any",
          },
          scope: "any",
        },
        {
          field: "headline",
          id: "headline",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "Revenue leader",
        },
        {
          field: "profile_summary",
          id: "summary",
          kind: "text",
          match: "all_words",
          polarity: "include",
          value: "builds teams",
        },
        {
          field: "skill",
          id: "skill",
          kind: "text",
          match: "all_words",
          polarity: "include",
          value: "pipeline generation",
        },
        {
          field: "person_country",
          id: "country",
          kind: "set",
          polarity: "include",
          values: ["Canada"],
        },
        {
          field: "person_region",
          id: "region",
          kind: "set",
          polarity: "include",
          values: ["Ontario"],
        },
        {
          field: "person_city",
          id: "city",
          kind: "set",
          polarity: "include",
          values: ["Toronto"],
        },
        {
          center: { kind: "label", value: "Toronto, Ontario, Canada" },
          field: "person_location",
          id: "radius_label",
          kind: "radius",
          radiusKm: 50,
          relation: "within",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  },
} as const;

const fullFieldCoverageExpected = {
  conditions: [
    {
      conditions: [
        {
          conditions: [
            {
              field: "experience.employment_details.current.title",
              type: "(.)",
              value: "sales leader",
            },
            {
              field: "experience.employment_details.current.title",
              type: "in",
              value: ["VP", "vp"],
            },
            {
              field: "experience.employment_details.current.company_name",
              type: "in",
              value: ["Example Dynamics"],
            },
            {
              field:
                "experience.employment_details.current.company_website_domain",
              type: "in",
              value: ["example.test"],
            },
            {
              field: "experience.employment_details.current.company_industries",
              type: "in",
              value: ["Software"],
            },
            {
              field: "experience.employment_details.current.company_type",
              type: "in",
              value: ["Privately Held"],
            },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: "<",
              value: 500,
            },
            {
              field: "experience.employment_details.current.start_date",
              type: "=<",
              value: "2024-02-29",
            },
            {
              field: "experience.employment_details.current.is_default",
              type: "=",
              value: true,
            },
          ],
          op: "and",
        },
        {
          conditions: [
            {
              field: "experience.employment_details.past.title",
              type: "[.]",
              value: "Account Executive",
            },
            {
              field: "experience.employment_details.past.title",
              type: "in",
              value: ["Seller"],
            },
            {
              field: "experience.employment_details.past.company_name",
              type: "in",
              value: ["Synthetic Systems"],
            },
            {
              field:
                "experience.employment_details.past.company_website_domain",
              type: "in",
              value: ["synthetic.test"],
            },
            {
              field: "experience.employment_details.past.company_industries",
              type: "in",
              value: ["Technology"],
            },
          ],
          op: "and",
        },
        {
          conditions: [
            {
              field: "experience.employment_details.title",
              type: "(.)",
              value: "revenue operations",
            },
            {
              field: "experience.employment_details.title",
              type: "in",
              value: ["Operator"],
            },
            {
              field: "experience.employment_details.company_name",
              type: "in",
              value: ["Example Works"],
            },
            {
              field: "experience.employment_details.company_website_domain",
              type: "in",
              value: ["works.test"],
            },
            {
              field: "experience.employment_details.company_industries",
              type: "in",
              value: ["Internet"],
            },
          ],
          op: "or",
        },
        {
          field: "basic_profile.headline",
          type: "[.]",
          value: "Revenue leader",
        },
        { field: "basic_profile.summary", type: "(.)", value: "builds teams" },
        {
          field: "skills.professional_network_skills",
          type: "(.)",
          value: "pipeline generation",
        },
        {
          field: "basic_profile.location.country",
          type: "in",
          value: ["Canada"],
        },
        {
          field: "basic_profile.location.state",
          type: "in",
          value: ["Ontario"],
        },
        {
          field: "basic_profile.location.city",
          type: "in",
          value: ["Toronto"],
        },
        {
          field: "professional_network.location.raw",
          type: "geo_distance",
          value: {
            distance: 50,
            location: "Toronto, Ontario, Canada",
            unit: "km",
          },
        },
      ],
      op: "and",
    },
  ],
  op: "and",
} as const;

const remainingPositiveLeafCases = Object.freeze([
  Object.freeze({
    expected: {
      field: "experience.employment_details.title",
      type: "[.]",
      value: "Revenue Operations",
    } as const,
    leaf: {
      field: "any_title",
      id: "any_title_phrase",
      kind: "text",
      match: "phrase",
      polarity: "include",
      value: "Revenue Operations",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.title",
      type: "[.]",
      value: "Sales Development Representative",
    } as const,
    leaf: {
      field: "current_title",
      id: "current_title_phrase",
      kind: "text",
      match: "phrase",
      polarity: "include",
      value: "Sales Development Representative",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.title",
      type: "(.)",
      value: "account executive",
    } as const,
    leaf: {
      field: "past_title",
      id: "past_title_words",
      kind: "text",
      match: "all_words",
      polarity: "include",
      value: "account executive",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "basic_profile.summary",
      type: "[.]",
      value: "built a sales team",
    } as const,
    leaf: {
      field: "profile_summary",
      id: "summary_phrase",
      kind: "text",
      match: "phrase",
      polarity: "include",
      value: "built a sales team",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "skills.professional_network_skills",
      type: "[.]",
      value: "Pipeline Generation",
    } as const,
    leaf: {
      field: "skill",
      id: "skill_phrase",
      kind: "text",
      match: "phrase",
      polarity: "include",
      value: "Pipeline Generation",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "professional_network.location.raw",
      type: "geo_distance",
      value: { distance: 25, lat_lng: [43.6532, -79.3832], unit: "km" },
    } as const,
    leaf: {
      center: {
        kind: "coordinates",
        latitude: 43.6532,
        longitude: -79.3832,
      },
      field: "person_location",
      id: "radius_coordinates_within",
      kind: "radius",
      radiusKm: 25,
      relation: "within",
    } as const,
  }),
] as const);

const remainingSetExclusionLeafCases = Object.freeze([
  Object.freeze({
    expected: {
      field: "experience.employment_details.company_website_domain",
      type: "not_in",
      value: ["excluded.test"],
    } as const,
    leaf: {
      field: "any_company_domain",
      id: "exclude_any_domain",
      kind: "set",
      polarity: "exclude",
      values: ["excluded.test"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.company_industries",
      type: "not_in",
      value: ["Staffing"],
    } as const,
    leaf: {
      field: "any_company_industry",
      id: "exclude_any_industry",
      kind: "set",
      polarity: "exclude",
      values: ["Staffing"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.company_name",
      type: "not_in",
      value: ["Excluded Works"],
    } as const,
    leaf: {
      field: "any_company_name",
      id: "exclude_any_company",
      kind: "set",
      polarity: "exclude",
      values: ["Excluded Works"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.title",
      type: "not_in",
      value: ["Intern"],
    } as const,
    leaf: {
      field: "any_title",
      id: "exclude_any_title",
      kind: "set",
      polarity: "exclude",
      values: ["Intern"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.company_website_domain",
      type: "not_in",
      value: ["agency.test"],
    } as const,
    leaf: {
      field: "current_company_domain",
      id: "exclude_current_domain",
      kind: "set",
      polarity: "exclude",
      values: ["agency.test"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.company_industries",
      type: "not_in",
      value: ["Recruiting"],
    } as const,
    leaf: {
      field: "current_company_industry",
      id: "exclude_current_industry",
      kind: "set",
      polarity: "exclude",
      values: ["Recruiting"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.company_name",
      type: "not_in",
      value: ["Example Agency"],
    } as const,
    leaf: {
      field: "current_company_name",
      id: "exclude_current_company",
      kind: "set",
      polarity: "exclude",
      values: ["Example Agency"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.company_type",
      type: "not_in",
      value: ["Self-Employed"],
    } as const,
    leaf: {
      field: "current_company_type",
      id: "exclude_current_type",
      kind: "set",
      polarity: "exclude",
      values: ["Self-Employed"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.company_website_domain",
      type: "not_in",
      value: ["legacy.test"],
    } as const,
    leaf: {
      field: "past_company_domain",
      id: "exclude_past_domain",
      kind: "set",
      polarity: "exclude",
      values: ["legacy.test"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.company_industries",
      type: "not_in",
      value: ["Consulting"],
    } as const,
    leaf: {
      field: "past_company_industry",
      id: "exclude_past_industry",
      kind: "set",
      polarity: "exclude",
      values: ["Consulting"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.company_name",
      type: "not_in",
      value: ["Past Agency"],
    } as const,
    leaf: {
      field: "past_company_name",
      id: "exclude_past_company",
      kind: "set",
      polarity: "exclude",
      values: ["Past Agency"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.title",
      type: "not_in",
      value: ["Student"],
    } as const,
    leaf: {
      field: "past_title",
      id: "exclude_past_title",
      kind: "set",
      polarity: "exclude",
      values: ["Student"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "basic_profile.location.city",
      type: "not_in",
      value: ["Example City"],
    } as const,
    leaf: {
      field: "person_city",
      id: "exclude_city",
      kind: "set",
      polarity: "exclude",
      values: ["Example City"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "basic_profile.location.country",
      type: "not_in",
      value: ["Example Country"],
    } as const,
    leaf: {
      field: "person_country",
      id: "exclude_country",
      kind: "set",
      polarity: "exclude",
      values: ["Example Country"],
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "basic_profile.location.state",
      type: "not_in",
      value: ["Example Region"],
    } as const,
    leaf: {
      field: "person_region",
      id: "exclude_region",
      kind: "set",
      polarity: "exclude",
      values: ["Example Region"],
    } as const,
  }),
] as const);

const remainingTextAndRadiusExclusionLeafCases = Object.freeze([
  Object.freeze({
    expected: {
      field: "experience.employment_details.title",
      type: "(!)",
      value: "Intern",
    } as const,
    leaf: {
      field: "any_title",
      id: "exclude_any_title_phrase",
      kind: "text",
      match: "phrase",
      polarity: "exclude",
      value: "Intern",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.current.title",
      type: "(!)",
      value: "Account Executive",
    } as const,
    leaf: {
      field: "current_title",
      id: "exclude_current_title_phrase",
      kind: "text",
      match: "phrase",
      polarity: "exclude",
      value: "Account Executive",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "experience.employment_details.past.title",
      type: "(!)",
      value: "Intern",
    } as const,
    leaf: {
      field: "past_title",
      id: "exclude_past_title_phrase",
      kind: "text",
      match: "phrase",
      polarity: "exclude",
      value: "Intern",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "basic_profile.summary",
      type: "(!)",
      value: "seeking internship",
    } as const,
    leaf: {
      field: "profile_summary",
      id: "exclude_summary",
      kind: "text",
      match: "phrase",
      polarity: "exclude",
      value: "seeking internship",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "skills.professional_network_skills",
      type: "(!)",
      value: "Inbound Sales",
    } as const,
    leaf: {
      field: "skill",
      id: "exclude_skill",
      kind: "text",
      match: "phrase",
      polarity: "exclude",
      value: "Inbound Sales",
    } as const,
  }),
  Object.freeze({
    expected: {
      field: "professional_network.location.raw",
      type: "geo_exclude",
      value: {
        distance: 10,
        location: "Example City, Ontario, Canada",
        unit: "km",
      },
    } as const,
    leaf: {
      center: { kind: "label", value: "Example City, Ontario, Canada" },
      field: "person_location",
      id: "radius_label_outside",
      kind: "radius",
      radiusKm: 10,
      relation: "outside",
    } as const,
  }),
] as const);

export const strategyCrustdataGoldenVectors = Object.freeze([
  {
    expected: fullFieldCoverageExpected,
    id: "all_fields_current_past_any",
    input: fullFieldCoverageInput,
    mappingCoverage: [
      ...Object.keys(textPaths)
        .filter((field) => field !== "current_role_description")
        .map((field) => `text:${field}`),
      ...Object.keys(setPaths).map((field) => `set:${field}`),
      "headcount:lt",
      "tenure_months:gte",
      "radius:label:within",
      "boolean:current_role_is_primary",
      "group:all",
      "group:any",
      "group:same_employment:current",
      "group:same_employment:past",
      "group:same_employment:any",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.location.country",
              type: "in",
              value: ["Canada"],
            },
            {
              field: "basic_profile.location.country",
              type: "in",
              value: ["United States"],
            },
          ],
          op: "or",
        },
        {
          field: "experience.employment_details.current.title",
          type: "not_in",
          value: ["Account Executive"],
        },
        {
          field: "basic_profile.headline",
          type: "(!)",
          value: "agency recruiter",
        },
      ],
      op: "and",
    },
    id: "or_rescue_hard_exclusions",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [
          {
            field: "current_title",
            id: "exclude_ae",
            kind: "set",
            polarity: "exclude",
            values: ["Account Executive"],
          },
          {
            field: "headline",
            id: "exclude_agency",
            kind: "text",
            match: "phrase",
            polarity: "exclude",
            value: "agency recruiter",
          },
        ],
        root: {
          children: [
            {
              field: "person_country",
              id: "canada",
              kind: "set",
              polarity: "include",
              values: ["Canada"],
            },
            {
              field: "person_country",
              id: "united_states",
              kind: "set",
              polarity: "include",
              values: ["United States"],
            },
          ],
          id: "country_any",
          kind: "any",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "set:include",
      "set:exclude",
      "text:exclude:phrase",
      "hard_constraints",
      "group:any",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            { field: "basic_profile.headline", type: "(.)", value: "seller" },
            {
              field: "experience.employment_details.current.start_date",
              type: "=<",
              value: "2024-02-29",
            },
            {
              field: "experience.employment_details.current.start_date",
              type: "<",
              value: "2024-02-29",
            },
            {
              field: "experience.employment_details.current.start_date",
              type: "=>",
              value: "2024-02-29",
            },
            {
              field: "experience.employment_details.current.start_date",
              type: ">",
              value: "2024-02-29",
            },
          ],
          op: "or",
        },
      ],
      op: "and",
    },
    id: "tenure_all_bounds_leap_clamp",
    input: {
      asOfDate: "2024-03-31",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "headline",
              id: "seller",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "seller",
            },
            {
              comparison: "gte",
              field: "current_role_tenure",
              id: "tenure_gte",
              kind: "tenure_months",
              months: 1,
            },
            {
              comparison: "gt",
              field: "current_role_tenure",
              id: "tenure_gt",
              kind: "tenure_months",
              months: 1,
            },
            {
              comparison: "lte",
              field: "current_role_tenure",
              id: "tenure_lte",
              kind: "tenure_months",
              months: 1,
            },
            {
              comparison: "lt",
              field: "current_role_tenure",
              id: "tenure_lt",
              kind: "tenure_months",
              months: 1,
            },
          ],
          id: "tenure_any",
          kind: "any",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "tenure_months:gte",
      "tenure_months:gt",
      "tenure_months:lte",
      "tenure_months:lt",
      "calendar_clamp:leap",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            { field: "basic_profile.headline", type: "(.)", value: "seller" },
            {
              field: "experience.employment_details.current.start_date",
              type: "=<",
              value: "2023-02-28",
            },
          ],
          op: "or",
        },
      ],
      op: "and",
    },
    id: "tenure_nonleap_month_end",
    input: {
      asOfDate: "2023-03-31",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "headline",
              id: "seller",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "seller",
            },
            {
              comparison: "gte",
              field: "current_role_tenure",
              id: "tenure",
              kind: "tenure_months",
              months: 1,
            },
          ],
          id: "root_any",
          kind: "any",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: ["calendar_clamp:nonleap"],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            { field: "basic_profile.headline", type: "(.)", value: "seller" },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: ">",
              value: 10,
            },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: "=>",
              value: 20,
            },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: "<",
              value: 500,
            },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: "=<",
              value: 1_000,
            },
          ],
          op: "or",
        },
      ],
      op: "and",
    },
    id: "headcount_all_bounds",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "headline",
              id: "seller",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "seller",
            },
            {
              comparison: "gt",
              field: "current_company_headcount",
              id: "headcount_gt",
              kind: "integer_bound",
              value: 10,
            },
            {
              comparison: "gte",
              field: "current_company_headcount",
              id: "headcount_gte",
              kind: "integer_bound",
              value: 20,
            },
            {
              comparison: "lt",
              field: "current_company_headcount",
              id: "headcount_lt",
              kind: "integer_bound",
              value: 500,
            },
            {
              comparison: "lte",
              field: "current_company_headcount",
              id: "headcount_lte",
              kind: "integer_bound",
              value: 1_000,
            },
          ],
          id: "headcount_any",
          kind: "any",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "headcount:gt",
      "headcount:gte",
      "headcount:lt",
      "headcount:lte",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.location.country",
              type: "in",
              value: ["Canada"],
            },
          ],
          op: "and",
        },
        {
          conditions: [
            {
              field: "experience.employment_details.current.title",
              type: "in",
              value: ["BDR", "SDR"],
            },
            {
              field:
                "experience.employment_details.current.company_headcount_latest",
              type: "<",
              value: 500,
            },
          ],
          op: "and",
        },
        {
          field: "professional_network.location.raw",
          type: "geo_exclude",
          value: { distance: 25, lat_lng: [43.6532, -79.3832], unit: "km" },
        },
      ],
      op: "and",
    },
    id: "correlated_hard_and_coordinate_radius",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [
          {
            hardLeafIds: ["headcount_hard"],
            id: "current_hard",
            kind: "same_employment_hard",
            predicate: {
              children: [
                {
                  field: "current_title",
                  id: "target_titles",
                  kind: "set",
                  polarity: "include",
                  values: ["BDR", "SDR"],
                },
                {
                  comparison: "lt",
                  field: "current_company_headcount",
                  id: "headcount_hard",
                  kind: "integer_bound",
                  value: 500,
                },
              ],
              id: "current_hard_predicate",
              kind: "all",
            },
            scope: "current",
          },
          {
            center: {
              kind: "coordinates",
              latitude: 43.6532,
              longitude: -79.3832,
            },
            field: "person_location",
            id: "outside_toronto",
            kind: "radius",
            radiusKm: 25,
            relation: "outside",
          },
        ],
        root: {
          children: [
            {
              field: "person_country",
              id: "country",
              kind: "set",
              polarity: "include",
              values: ["Canada"],
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "same_employment_hard",
      "hard_leaf_ids_stripped",
      "radius:coordinates:outside",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: remainingPositiveLeafCases.map(
            ({ expected }) => expected,
          ),
          op: "or",
        },
      ],
      op: "and",
    },
    id: "remaining_positive_leaf_variants",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: remainingPositiveLeafCases.map(({ leaf }) => leaf),
          id: "remaining_positive_any",
          kind: "any",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "text:remaining_include_operators",
      "radius:coordinates:within",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.headline",
              type: "(.)",
              value: "coverage anchor",
            },
          ],
          op: "and",
        },
        ...remainingSetExclusionLeafCases.map(({ expected }) => expected),
      ],
      op: "and",
    },
    id: "remaining_set_exclusion_variants",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: remainingSetExclusionLeafCases.map(({ leaf }) => leaf),
        root: {
          children: [
            {
              field: "headline",
              id: "coverage_anchor",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "coverage anchor",
            },
          ],
          id: "root_only_all",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: ["set:remaining_exclude_operators"],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.headline",
              type: "(.)",
              value: "coverage anchor",
            },
          ],
          op: "and",
        },
        ...remainingTextAndRadiusExclusionLeafCases.map(
          ({ expected }) => expected,
        ),
      ],
      op: "and",
    },
    id: "remaining_text_and_radius_exclusions",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: remainingTextAndRadiusExclusionLeafCases.map(
          ({ leaf }) => leaf,
        ),
        root: {
          children: [
            {
              field: "headline",
              id: "coverage_anchor",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "coverage anchor",
            },
          ],
          id: "root_only_all",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: [
      "text:remaining_exclude_phrase_operators",
      "radius:label:outside",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.location.country",
              type: "in",
              value: ["Canada"],
            },
          ],
          op: "and",
        },
        {
          field: "experience.employment_details.current.title",
          type: "not_in",
          value: ["Intern"],
        },
      ],
      op: "and",
    },
    id: "root_only_all_one_hard_constraint",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [
          {
            field: "current_title",
            id: "exclude_intern",
            kind: "set",
            polarity: "exclude",
            values: ["Intern"],
          },
        ],
        root: {
          children: [
            {
              field: "person_country",
              id: "country",
              kind: "set",
              polarity: "include",
              values: ["Canada"],
            },
          ],
          id: "root_only_all",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: ["shape:root_only_all", "shape:one_hard_constraint"],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.location.country",
              type: "in",
              value: ["Canada"],
            },
          ],
          op: "and",
        },
      ],
      op: "and",
    },
    id: "root_only_all_no_hard_constraints",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "person_country",
              id: "country",
              kind: "set",
              polarity: "include",
              values: ["Canada"],
            },
          ],
          id: "root_only_all",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
    mappingCoverage: ["shape:root_only_all", "shape:no_hard_constraints"],
  },
] as const);

/** Immutable V2-only vectors; the historical V1 corpus above is unchanged. */
export const strategyCrustdataGoldenVectorsV2 = Object.freeze([
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "experience.employment_details.current.description",
              type: "(.)",
              value: "builds outbound systems",
            },
          ],
          op: "and",
        },
      ],
      op: "and",
    },
    id: "current_role_description_only",
    input: {
      asOfDate: "2026-09-08",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_role_description",
              id: "description",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "builds outbound systems",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 2,
      },
    },
    mappingCoverage: [
      "text:current_role_description:include:all_words",
      "shape:root_only_all",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              conditions: [
                {
                  field: "experience.employment_details.current.title",
                  type: "in",
                  value: ["Sales Director"],
                },
                {
                  field: "experience.employment_details.current.company_name",
                  type: "in",
                  value: ["Example Alpha"],
                },
                {
                  field: "experience.employment_details.current.description",
                  type: "[.]",
                  value: "enterprise expansion",
                },
              ],
              op: "and",
            },
            {
              conditions: [
                {
                  field: "experience.employment_details.current.title",
                  type: "in",
                  value: ["Revenue Operations Lead"],
                },
                {
                  field: "experience.employment_details.current.company_name",
                  type: "in",
                  value: ["Example Beta"],
                },
                {
                  field: "experience.employment_details.current.description",
                  type: "[.]",
                  value: "go-to-market analytics",
                },
              ],
              op: "and",
            },
          ],
          op: "or",
        },
        {
          field: "basic_profile.headline",
          type: "(!)",
          value: "agency recruiter",
        },
      ],
      op: "and",
    },
    id: "divergent_current_roles_or_with_outer_hard_constraint",
    input: {
      asOfDate: "2026-09-08",
      filters: {
        hardConstraints: [
          {
            field: "headline",
            id: "exclude_agency",
            kind: "text",
            match: "phrase",
            polarity: "exclude",
            value: "agency recruiter",
          },
        ],
        root: {
          children: [
            {
              id: "alpha_employment",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "current_title",
                    id: "alpha_title",
                    kind: "set",
                    polarity: "include",
                    values: ["Sales Director"],
                  },
                  {
                    field: "current_company_name",
                    id: "alpha_company",
                    kind: "set",
                    polarity: "include",
                    values: ["Example Alpha"],
                  },
                  {
                    field: "current_role_description",
                    id: "alpha_description",
                    kind: "text",
                    match: "phrase",
                    polarity: "include",
                    value: "enterprise expansion",
                  },
                ],
                id: "alpha_predicate",
                kind: "all",
              },
              scope: "current",
            },
            {
              id: "beta_employment",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "current_title",
                    id: "beta_title",
                    kind: "set",
                    polarity: "include",
                    values: ["Revenue Operations Lead"],
                  },
                  {
                    field: "current_company_name",
                    id: "beta_company",
                    kind: "set",
                    polarity: "include",
                    values: ["Example Beta"],
                  },
                  {
                    field: "current_role_description",
                    id: "beta_description",
                    kind: "text",
                    match: "phrase",
                    polarity: "include",
                    value: "go-to-market analytics",
                  },
                ],
                id: "beta_predicate",
                kind: "all",
              },
              scope: "current",
            },
          ],
          id: "role_routes",
          kind: "any",
        },
        schemaVersion: 2,
      },
    },
    mappingCoverage: [
      "text:current_role_description:include:phrase",
      "group:same_employment:current",
      "group:any",
      "hard_constraints_outside_root_or",
    ],
  },
] as const satisfies readonly Readonly<{
  expected: StrategyCrustdataWireFilter;
  id: string;
  input: Readonly<{ asOfDate: string; filters: StrategyFiltersV2 }>;
  mappingCoverage: readonly string[];
}>[]);

const validMinimum = {
  hardConstraints: [],
  root: {
    children: [
      {
        field: "headline",
        id: "headline",
        kind: "text",
        match: "all_words",
        polarity: "include",
        value: "seller",
      },
    ],
    id: "root",
    kind: "all",
  },
  schemaVersion: 1,
} as const;

export const strategyCrustdataRejectedVectors = Object.freeze([
  {
    expectedReason: "invalid_filter",
    id: "provider_path_is_not_a_field",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        root: {
          children: [
            {
              field: "basic_profile.normalized_title.matched_title",
              id: "beta_title",
              kind: "set",
              polarity: "include",
              values: ["Seller"],
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "unsupported_remote_field",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        root: {
          children: [
            { field: "remote", id: "remote", kind: "boolean", value: true },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "pipe_syntax_rejected",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        root: {
          children: [
            {
              field: "headline",
              id: "headline",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "VP|Director",
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "negative_leaf_inside_any",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        root: {
          children: [
            {
              field: "current_title",
              id: "exclude_ae",
              kind: "set",
              polarity: "exclude",
              values: ["Account Executive"],
            },
          ],
          id: "root",
          kind: "any",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "positive_flat_employment_hard_leaf",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        hardConstraints: [
          {
            field: "current_title",
            id: "seller",
            kind: "set",
            polarity: "include",
            values: ["Seller"],
          },
        ],
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "hard_id_below_any",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        ...validMinimum,
        hardConstraints: [
          {
            hardLeafIds: ["sdr"],
            id: "current_hard",
            kind: "same_employment_hard",
            predicate: {
              children: [
                {
                  children: [
                    {
                      field: "current_title",
                      id: "sdr",
                      kind: "set",
                      polarity: "include",
                      values: ["SDR"],
                    },
                    {
                      field: "current_title",
                      id: "bdr",
                      kind: "set",
                      polarity: "include",
                      values: ["BDR"],
                    },
                  ],
                  id: "title_any",
                  kind: "any",
                },
                {
                  comparison: "lt",
                  field: "current_company_headcount",
                  id: "headcount",
                  kind: "integer_bound",
                  value: 500,
                },
              ],
              id: "predicate",
              kind: "all",
            },
            scope: "current",
          },
        ],
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "split_current_scope",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_title",
              id: "title",
              kind: "set",
              polarity: "include",
              values: ["Seller"],
            },
            {
              field: "current_company_name",
              id: "company",
              kind: "set",
              polarity: "include",
              values: ["Example Dynamics"],
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "cross_history_conjunction",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "past_company_name",
              id: "company_a",
              kind: "set",
              polarity: "include",
              values: ["Example A"],
            },
            {
              field: "past_company_name",
              id: "company_b",
              kind: "set",
              polarity: "include",
              values: ["Example B"],
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "same_scope_split_between_root_and_hard",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [
          {
            hardLeafIds: ["hard_headcount"],
            id: "current_hard",
            kind: "same_employment_hard",
            predicate: {
              children: [
                {
                  comparison: "lt",
                  field: "current_company_headcount",
                  id: "hard_headcount",
                  kind: "integer_bound",
                  value: 500,
                },
              ],
              id: "hard_predicate",
              kind: "all",
            },
            scope: "current",
          },
        ],
        root: {
          children: [
            {
              field: "current_title",
              id: "current_title",
              kind: "set",
              polarity: "include",
              values: ["Seller"],
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "strategy_requires_compatibility_review",
    id: "description_all_words_requires_compatibility_review",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_role_description",
              id: "description_words",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "build outbound",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "strategy_requires_compatibility_review",
    id: "description_phrase_requires_compatibility_review",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_role_description",
              id: "description_phrase",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "enterprise sales",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "strategy_requires_compatibility_review",
    id: "description_exclusion_requires_compatibility_review",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [
          {
            field: "current_role_description",
            id: "exclude_description",
            kind: "text",
            match: "phrase",
            polarity: "exclude",
            value: "inbound only",
          },
        ],
        root: {
          children: [
            {
              field: "headline",
              id: "headline",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "sales leader",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
    },
  },
  {
    expectedReason: "invalid_as_of_date",
    id: "invalid_calendar_date",
    input: { asOfDate: "2024-02-30", filters: validMinimum },
  },
  {
    expectedReason: "ungrounded_generated_coordinates",
    id: "generated_coordinate_needs_source_context",
    input: {
      asOfDate: "2026-09-03",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              center: {
                kind: "coordinates",
                latitude: 43.6532,
                longitude: -79.3832,
              },
              field: "person_location",
              id: "radius",
              kind: "radius",
              radiusKm: 25,
              relation: "within",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 1,
      },
      generationContext: {
        brainCoordinateEvidence: [],
        kind: "brain_generation",
      },
    },
  },
] as const);

export const strategyCrustdataConformanceInputV3Schema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV3Schema,
  })
  .strict();

export const strategyCrustdataGeneratedConformanceInputV3Schema = z
  .object({
    asOfDate: isoDateSchema,
    filters: strategyFiltersV3Schema,
    generationContext: strategyGenerationContextSchema,
  })
  .strict()
  .superRefine((input, context) => {
    const coordinates = collectCoordinateCenters(input.filters);
    coordinates.forEach((coordinate, index) => {
      const hasExactBrainEvidence =
        input.generationContext.brainCoordinateEvidence.some(
          (evidence) =>
            evidence.latitude === coordinate.latitude &&
            evidence.longitude === coordinate.longitude,
        );
      if (!hasExactBrainEvidence) {
        context.addIssue({
          code: "custom",
          message:
            "Brain-generated coordinates require an exact structured Brain source pair.",
          path: ["filters", "coordinateCenters", index],
        });
      }
    });
  });

export const strategyCrustdataGoldenVectorV3Schema = z
  .object({
    expected: strategyCrustdataWireFilterSchemaV3,
    id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    input: strategyCrustdataConformanceInputV3Schema,
    mappingCoverage: z.array(z.string().min(1)).min(1),
  })
  .strict();

/** Mapping keys a complete V3 corpus must exercise at least once. */
export const strategyCrustdataMappingCoverageV3 = Object.freeze([
  ...Object.keys(enumSetPathsV3).map((field) => `enum_set:${field}`),
  "integer_bound:past_company_headcount",
  "integer_bound:years_of_experience",
  "integer_bound:current_company_tenure_years",
  ...Object.keys(recencyPathsV3).map((field) => `recency_months:${field}`),
  "boolean:recently_changed_jobs",
  "boolean:open_to_work",
  "boolean:no_current_employment",
  "text:education_field_of_study",
]);

/** Immutable V3-only vectors; the V1 and V2 corpora above are unchanged. */
export const strategyCrustdataGoldenVectorsV3 = Object.freeze([
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              conditions: [
                {
                  field: "experience.employment_details.current.title",
                  type: "in",
                  value: ["Senior Software Engineer", "Software Engineer"],
                },
                {
                  field:
                    "experience.employment_details.current.seniority_level",
                  type: "=",
                  value: "Senior",
                },
                {
                  conditions: [
                    {
                      field:
                        "experience.employment_details.current.function_category",
                      type: "=",
                      value: "Engineering",
                    },
                    {
                      field:
                        "experience.employment_details.current.function_category",
                      type: "=",
                      value: "Research",
                    },
                  ],
                  op: "or",
                },
              ],
              op: "and",
            },
            {
              field: "experience.employment_details.current.title",
              type: "[.]",
              value: "Staff Software Engineer",
            },
          ],
          op: "or",
        },
        {
          field: "basic_profile.location.state",
          type: "in",
          value: ["Connecticut", "New Jersey", "New York"],
        },
        {
          field: "experience.employment_details.current.title",
          type: "(!)",
          value: "Founder",
        },
        { field: "years_of_experience_raw", type: "=>", value: 5 },
      ],
      op: "and",
    },
    id: "nyc_senior_ic",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        hardConstraints: [
          {
            field: "person_region",
            id: "nyc_area",
            kind: "set",
            polarity: "include",
            values: ["Connecticut", "New Jersey", "New York"],
          },
          {
            field: "current_title",
            id: "exclude_founder",
            kind: "text",
            match: "phrase",
            polarity: "exclude",
            value: "Founder",
          },
          {
            comparison: "gte",
            field: "years_of_experience",
            id: "experienced",
            kind: "integer_bound",
            value: 5,
          },
        ],
        root: {
          children: [
            {
              id: "senior_engineer",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "current_title",
                    id: "engineer_titles",
                    kind: "set",
                    polarity: "include",
                    values: ["Senior Software Engineer", "Software Engineer"],
                  },
                  {
                    field: "current_seniority",
                    id: "senior_level",
                    kind: "enum_set",
                    values: ["Senior"],
                  },
                  {
                    field: "current_function",
                    id: "engineering_function",
                    kind: "enum_set",
                    values: ["Engineering", "Research"],
                  },
                ],
                id: "senior_engineer_predicate",
                kind: "all",
              },
              scope: "current",
            },
            {
              field: "current_title",
              id: "staff_title",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "Staff Software Engineer",
            },
          ],
          id: "ic_routes",
          kind: "any",
        },
        schemaVersion: 3,
      },
    },
    mappingCoverage: [
      "enum_set:current_seniority:single_value",
      "enum_set:current_function:or_group",
      "integer_bound:years_of_experience:gte",
      "route:nyc_senior_ic",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              conditions: [
                {
                  field: "experience.employment_details.past.title",
                  type: "(.)",
                  value: "software engineer",
                },
                {
                  field: "experience.employment_details.end_date",
                  type: "=>",
                  value: "2026-03-11",
                },
              ],
              op: "and",
            },
            {
              field: "experience.employment_details.current.title",
              type: "is_null",
              value: null,
            },
          ],
          op: "and",
        },
        {
          field: "basic_profile.location.country",
          type: "in",
          value: ["United States"],
        },
      ],
      op: "and",
    },
    id: "recently_left",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        hardConstraints: [
          {
            field: "person_country",
            id: "united_states",
            kind: "set",
            polarity: "include",
            values: ["United States"],
          },
        ],
        root: {
          children: [
            {
              id: "left_engineering_role",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "past_title",
                    id: "past_engineer",
                    kind: "text",
                    match: "all_words",
                    polarity: "include",
                    value: "software engineer",
                  },
                  {
                    field: "past_role_ended_within",
                    id: "ended_recently",
                    kind: "recency_months",
                    months: 6,
                  },
                ],
                id: "left_role_predicate",
                kind: "all",
              },
              scope: "past",
            },
            {
              field: "no_current_employment",
              id: "between_roles",
              kind: "boolean",
              value: true,
            },
          ],
          id: "recently_left_routes",
          kind: "all",
        },
        schemaVersion: 3,
      },
    },
    mappingCoverage: [
      "recency_months:past_role_ended_within",
      "boolean:no_current_employment",
      "route:recently_left",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              field: "basic_profile.headline",
              type: "(.)",
              value: "data engineer",
            },
            {
              field: "professional_network.open_to_cards",
              type: "in",
              value: ["CAREER_INTEREST"],
            },
            {
              field: "metadata.updated_at",
              type: "=>",
              value: "2024-02-29",
            },
            { field: "recently_changed_jobs", type: "=", value: true },
          ],
          op: "and",
        },
      ],
      op: "and",
    },
    id: "open_to_work",
    input: {
      asOfDate: "2024-03-31",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "headline",
              id: "data_engineer",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "data engineer",
            },
            {
              field: "open_to_work",
              id: "open_to_work",
              kind: "boolean",
              value: true,
            },
            {
              field: "profile_updated_within",
              id: "active_profile",
              kind: "recency_months",
              months: 1,
            },
            {
              field: "recently_changed_jobs",
              id: "changed_jobs",
              kind: "boolean",
              value: true,
            },
          ],
          id: "receptive",
          kind: "all",
        },
        schemaVersion: 3,
      },
    },
    mappingCoverage: [
      "boolean:open_to_work",
      "boolean:recently_changed_jobs",
      "recency_months:profile_updated_within",
      "calendar_clamp:leap",
      "route:open_to_work",
    ],
  },
  {
    expected: {
      conditions: [
        {
          conditions: [
            {
              conditions: [
                {
                  conditions: [
                    {
                      conditions: [
                        {
                          field:
                            "experience.employment_details.current.seniority_level",
                          type: "=",
                          value: "Director",
                        },
                        {
                          field:
                            "experience.employment_details.current.seniority_level",
                          type: "=",
                          value: "Vice President",
                        },
                      ],
                      op: "or",
                    },
                    {
                      field:
                        "experience.employment_details.current.function_category",
                      type: "=",
                      value: "Sales",
                    },
                    {
                      field:
                        "experience.employment_details.current.company_status",
                      type: "=",
                      value: "active",
                    },
                    {
                      field:
                        "experience.employment_details.current.years_at_company_raw",
                      type: "<",
                      value: 3,
                    },
                  ],
                  op: "and",
                },
                {
                  conditions: [
                    {
                      field:
                        "experience.employment_details.past.seniority_level",
                      type: "=",
                      value: "Senior",
                    },
                    {
                      field:
                        "experience.employment_details.past.function_category",
                      type: "=",
                      value: "Consulting",
                    },
                    {
                      field:
                        "experience.employment_details.past.company_headcount_latest",
                      type: "=>",
                      value: 1000,
                    },
                    {
                      field: "experience.employment_details.end_date",
                      type: "=>",
                      value: "2024-09-11",
                    },
                  ],
                  op: "and",
                },
                {
                  conditions: [
                    {
                      field: "experience.employment_details.seniority_level",
                      type: "=",
                      value: "Experienced Manager",
                    },
                    {
                      field: "experience.employment_details.function_category",
                      type: "=",
                      value: "Marketing",
                    },
                  ],
                  op: "and",
                },
                { field: "years_of_experience_raw", type: "=<", value: 20 },
                {
                  field: "education.schools.field_of_study",
                  type: "(.)",
                  value: "computer science",
                },
                {
                  field: "professional_network.open_to_cards",
                  type: "in",
                  value: ["CAREER_INTEREST"],
                },
                { field: "recently_changed_jobs", type: "=", value: true },
                {
                  field: "metadata.updated_at",
                  type: "=>",
                  value: "2025-09-11",
                },
              ],
              op: "and",
            },
            {
              conditions: [
                {
                  field: "experience.employment_details.current.title",
                  type: "is_null",
                  value: null,
                },
                {
                  field: "basic_profile.headline",
                  type: "[.]",
                  value: "Account Executive",
                },
              ],
              op: "and",
            },
          ],
          op: "or",
        },
      ],
      op: "and",
    },
    id: "all_v3_fields",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              children: [
                {
                  id: "current_job",
                  kind: "same_employment",
                  predicate: {
                    children: [
                      {
                        field: "current_seniority",
                        id: "current_level",
                        kind: "enum_set",
                        values: ["Director", "Vice President"],
                      },
                      {
                        field: "current_function",
                        id: "current_function",
                        kind: "enum_set",
                        values: ["Sales"],
                      },
                      {
                        field: "current_company_status",
                        id: "current_status",
                        kind: "enum_set",
                        values: ["active"],
                      },
                      {
                        comparison: "lt",
                        field: "current_company_tenure_years",
                        id: "current_tenure",
                        kind: "integer_bound",
                        value: 3,
                      },
                    ],
                    id: "current_job_predicate",
                    kind: "all",
                  },
                  scope: "current",
                },
                {
                  id: "past_job",
                  kind: "same_employment",
                  predicate: {
                    children: [
                      {
                        field: "past_seniority",
                        id: "past_level",
                        kind: "enum_set",
                        values: ["Senior"],
                      },
                      {
                        field: "past_function",
                        id: "past_function",
                        kind: "enum_set",
                        values: ["Consulting"],
                      },
                      {
                        comparison: "gte",
                        field: "past_company_headcount",
                        id: "past_headcount",
                        kind: "integer_bound",
                        value: 1000,
                      },
                      {
                        field: "past_role_ended_within",
                        id: "past_ended",
                        kind: "recency_months",
                        months: 24,
                      },
                    ],
                    id: "past_job_predicate",
                    kind: "all",
                  },
                  scope: "past",
                },
                {
                  id: "any_job",
                  kind: "same_employment",
                  predicate: {
                    children: [
                      {
                        field: "any_seniority",
                        id: "any_level",
                        kind: "enum_set",
                        values: ["Experienced Manager"],
                      },
                      {
                        field: "any_function",
                        id: "any_function",
                        kind: "enum_set",
                        values: ["Marketing"],
                      },
                    ],
                    id: "any_job_predicate",
                    kind: "all",
                  },
                  scope: "any",
                },
                {
                  comparison: "lte",
                  field: "years_of_experience",
                  id: "years_cap",
                  kind: "integer_bound",
                  value: 20,
                },
                {
                  field: "education_field_of_study",
                  id: "field_of_study",
                  kind: "text",
                  match: "all_words",
                  polarity: "include",
                  value: "computer science",
                },
                {
                  field: "open_to_work",
                  id: "open_signal",
                  kind: "boolean",
                  value: true,
                },
                {
                  field: "recently_changed_jobs",
                  id: "changed_signal",
                  kind: "boolean",
                  value: true,
                },
                {
                  field: "profile_updated_within",
                  id: "updated_signal",
                  kind: "recency_months",
                  months: 12,
                },
              ],
              id: "active_route",
              kind: "all",
            },
            {
              children: [
                {
                  field: "no_current_employment",
                  id: "unemployed_signal",
                  kind: "boolean",
                  value: true,
                },
                {
                  field: "headline",
                  id: "headline_anchor",
                  kind: "text",
                  match: "phrase",
                  polarity: "include",
                  value: "Account Executive",
                },
              ],
              id: "between_jobs_route",
              kind: "all",
            },
          ],
          id: "coverage_routes",
          kind: "any",
        },
        schemaVersion: 3,
      },
    },
    mappingCoverage: [...strategyCrustdataMappingCoverageV3],
  },
] as const satisfies readonly Readonly<{
  expected: StrategyCrustdataWireFilterV3;
  id: string;
  input: Readonly<{ asOfDate: string; filters: StrategyFiltersV3 }>;
  mappingCoverage: readonly string[];
}>[]);

const validMinimumV3 = {
  hardConstraints: [],
  root: {
    children: [
      {
        field: "headline",
        id: "headline",
        kind: "text",
        match: "all_words",
        polarity: "include",
        value: "seller",
      },
    ],
    id: "root",
    kind: "all",
  },
  schemaVersion: 3,
} as const;

export const strategyCrustdataRejectedVectorsV3 = Object.freeze([
  {
    expectedReason: "invalid_filter",
    id: "enum_value_outside_vocabulary",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        root: {
          children: [
            {
              field: "headline",
              id: "headline",
              kind: "text",
              match: "all_words",
              polarity: "include",
              value: "engineer",
            },
            {
              field: "any_seniority",
              id: "level",
              kind: "enum_set",
              values: ["Senior IC"],
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "no_current_employment_conflicts_with_current_title",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        root: {
          children: [
            {
              field: "current_title",
              id: "title",
              kind: "set",
              polarity: "include",
              values: ["Software Engineer"],
            },
            {
              field: "no_current_employment",
              id: "between_roles",
              kind: "boolean",
              value: true,
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "disjoint_years_of_experience",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        hardConstraints: [
          {
            comparison: "gt",
            field: "years_of_experience",
            id: "senior_years",
            kind: "integer_bound",
            value: 10,
          },
          {
            comparison: "lt",
            field: "years_of_experience",
            id: "junior_years",
            kind: "integer_bound",
            value: 5,
          },
        ],
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "disjoint_seniority_in_one_employment",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        root: {
          children: [
            {
              id: "current_job",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    field: "current_seniority",
                    id: "senior_level",
                    kind: "enum_set",
                    values: ["Senior"],
                  },
                  {
                    field: "current_seniority",
                    id: "director_level",
                    kind: "enum_set",
                    values: ["Director"],
                  },
                ],
                id: "current_predicate",
                kind: "all",
              },
              scope: "current",
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "education_phrase_match",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        root: {
          children: [
            {
              field: "education_field_of_study",
              id: "study",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "computer science",
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "flat_positive_enum_hard_constraint",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        hardConstraints: [
          {
            field: "current_seniority",
            id: "senior_level",
            kind: "enum_set",
            values: ["Senior"],
          },
        ],
      },
    },
  },
  {
    expectedReason: "invalid_filter",
    id: "recency_months_out_of_range",
    input: {
      asOfDate: "2026-09-11",
      filters: {
        ...validMinimumV3,
        root: {
          children: [
            {
              field: "profile_updated_within",
              id: "updated",
              kind: "recency_months",
              months: 0,
            },
          ],
          id: "root",
          kind: "all",
        },
      },
    },
  },
] as const);

export type StrategyCrustdataConformanceInputV3 = z.output<
  typeof strategyCrustdataConformanceInputV3Schema
>;
export type StrategyCrustdataGeneratedConformanceInputV3 = z.output<
  typeof strategyCrustdataGeneratedConformanceInputV3Schema
>;
export type StrategyCrustdataGoldenVectorV3 = z.output<
  typeof strategyCrustdataGoldenVectorV3Schema
>;

export type StrategyCrustdataConformanceInput = z.output<
  typeof strategyCrustdataConformanceInputSchema
>;
export type StrategyCrustdataConformanceInputV2 = z.output<
  typeof strategyCrustdataConformanceInputV2Schema
>;
export type StrategyCrustdataGeneratedConformanceInput = z.output<
  typeof strategyCrustdataGeneratedConformanceInputSchema
>;
export type StrategyCrustdataGeneratedConformanceInputV2 = z.output<
  typeof strategyCrustdataGeneratedConformanceInputV2Schema
>;
export type StrategyCrustdataGoldenVector = z.output<
  typeof strategyCrustdataGoldenVectorSchema
>;
export type StrategyCrustdataGoldenVectorV2 = z.output<
  typeof strategyCrustdataGoldenVectorV2Schema
>;
export type StrategyCrustdataRejectedVector = z.output<
  typeof strategyCrustdataRejectedVectorSchema
>;
