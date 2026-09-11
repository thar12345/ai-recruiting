import {
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataApiVersion,
  strategyCrustdataFilterCapabilityMatrixV2,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataPreflightPolicyVersion,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  crustSearchCapabilityFields,
  type CrustAccountCapabilityObservation,
  type CrustFieldAvailability,
  type CrustKnownResponseField,
} from "./crust-capabilities.ts";
import { strategyCrustdataCompilerIdV2 } from "./strategy-crustdata-compiler.ts";

export const strategyCrustCapabilityContextSchemaVersion = 1 as const;

export const strategyCrustdataValueCheckFieldsV1 = Object.freeze([
  "any_company_domain",
  "any_company_industry",
  "any_company_name",
  "any_title",
  "current_company_domain",
  "current_company_headcount",
  "current_company_industry",
  "current_company_name",
  "current_company_type",
  "current_role_description",
  "current_role_is_primary",
  "current_role_tenure",
  "current_title",
  "headline",
  "past_company_domain",
  "past_company_industry",
  "past_company_name",
  "past_title",
  "person_city",
  "person_country",
  "person_location",
  "person_region",
  "profile_summary",
  "skill",
] as const);

export type StrategyCrustdataValueCheckFieldV1 =
  (typeof strategyCrustdataValueCheckFieldsV1)[number];

export type StrategyCrustCapabilityContextV1 = Readonly<{
  capturedAt: string;
  provider: "crust";
  responseEvidence: readonly Readonly<{
    availability: CrustFieldAvailability;
    field: CrustKnownResponseField;
  }>[];
  schemaVersion: typeof strategyCrustCapabilityContextSchemaVersion;
  search: Readonly<{
    creditsRemaining: number | null;
    effectiveRateLimitRpm: number | null;
    endpointAccess: "denied" | "granted" | "unknown";
    expiresAt: string | null;
    observedAt: string | null;
    selectedResponseFields: typeof sourcingProfessionalSearchProjectionV1;
    status: "available" | "denied" | "not_configured" | "stale" | "unavailable";
    tokenLimitRpm: number | null;
  }>;
  target: Readonly<{
    apiVersion: typeof strategyCrustdataApiVersion;
    compilerContractId: typeof strategyCrustdataCompilerIdV2;
    filtersSchemaVersion: 2;
    mappingContractId: typeof strategyCrustdataMappingContractIdV2;
    preflightPolicyVersion: typeof strategyCrustdataPreflightPolicyVersion;
  }>;
  valueCheckSupport: readonly Readonly<{
    field: StrategyCrustdataValueCheckFieldV1;
    support: "documented" | "not_applicable" | "unverified";
  }>[];
}>;

const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;
const valueCheckFieldSet = new Set<string>(strategyCrustdataValueCheckFieldsV1);
const responseFieldSet = new Set<string>(crustSearchCapabilityFields);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    [...expected]
      .sort()
      .every((expectedKey, index) => expectedKey === actual[index])
  );
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    timestampPattern.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isNullableNatural(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
  );
}

function isNullableCreditBalance(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= Number.MAX_SAFE_INTEGER)
  );
}

function cloneContext(
  value: StrategyCrustCapabilityContextV1,
): StrategyCrustCapabilityContextV1 {
  return Object.freeze({
    capturedAt: value.capturedAt,
    provider: "crust" as const,
    responseEvidence: Object.freeze(
      value.responseEvidence.map((entry) => Object.freeze({ ...entry })),
    ),
    schemaVersion: strategyCrustCapabilityContextSchemaVersion,
    search: Object.freeze({
      ...value.search,
      selectedResponseFields: sourcingProfessionalSearchProjectionV1,
    }),
    target: Object.freeze({ ...value.target }),
    valueCheckSupport: Object.freeze(
      value.valueCheckSupport.map((entry) => Object.freeze({ ...entry })),
    ),
  });
}

/** Strictly parse the immutable capability facts pinned to one Strategy job. */
export function parseStrategyCrustCapabilityContextV1(
  input: unknown,
): StrategyCrustCapabilityContextV1 | null {
  if (
    !isRecord(input) ||
    !hasExactKeys(input, [
      "capturedAt",
      "provider",
      "responseEvidence",
      "schemaVersion",
      "search",
      "target",
      "valueCheckSupport",
    ]) ||
    input.schemaVersion !== strategyCrustCapabilityContextSchemaVersion ||
    input.provider !== "crust" ||
    !isTimestamp(input.capturedAt) ||
    !isRecord(input.target) ||
    !hasExactKeys(input.target, [
      "apiVersion",
      "compilerContractId",
      "filtersSchemaVersion",
      "mappingContractId",
      "preflightPolicyVersion",
    ]) ||
    input.target.apiVersion !== strategyCrustdataApiVersion ||
    input.target.compilerContractId !== strategyCrustdataCompilerIdV2 ||
    input.target.filtersSchemaVersion !== 2 ||
    input.target.mappingContractId !== strategyCrustdataMappingContractIdV2 ||
    input.target.preflightPolicyVersion !==
      strategyCrustdataPreflightPolicyVersion ||
    !isRecord(input.search) ||
    !hasExactKeys(input.search, [
      "creditsRemaining",
      "effectiveRateLimitRpm",
      "endpointAccess",
      "expiresAt",
      "observedAt",
      "selectedResponseFields",
      "status",
      "tokenLimitRpm",
    ]) ||
    !["available", "denied", "not_configured", "stale", "unavailable"].includes(
      String(input.search.status),
    ) ||
    !["denied", "granted", "unknown"].includes(
      String(input.search.endpointAccess),
    ) ||
    (input.search.observedAt !== null &&
      !isTimestamp(input.search.observedAt)) ||
    (input.search.expiresAt !== null && !isTimestamp(input.search.expiresAt)) ||
    !isNullableCreditBalance(input.search.creditsRemaining) ||
    !isNullableNatural(input.search.effectiveRateLimitRpm) ||
    !isNullableNatural(input.search.tokenLimitRpm) ||
    !Array.isArray(input.search.selectedResponseFields) ||
    input.search.selectedResponseFields.length !==
      sourcingProfessionalSearchProjectionV1.length ||
    input.search.selectedResponseFields.some(
      (field, index) => field !== sourcingProfessionalSearchProjectionV1[index],
    ) ||
    !Array.isArray(input.responseEvidence) ||
    input.responseEvidence.length !== crustSearchCapabilityFields.length ||
    !Array.isArray(input.valueCheckSupport) ||
    input.valueCheckSupport.length !==
      strategyCrustdataValueCheckFieldsV1.length
  ) {
    return null;
  }

  const responseEvidence: Array<{
    availability: CrustFieldAvailability;
    field: CrustKnownResponseField;
  }> = [];
  for (const [index, entry] of input.responseEvidence.entries()) {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, ["availability", "field"]) ||
      !responseFieldSet.has(String(entry.field)) ||
      entry.field !== crustSearchCapabilityFields[index] ||
      !["disabled", "enabled", "unknown"].includes(String(entry.availability))
    ) {
      return null;
    }
    responseEvidence.push({
      availability: entry.availability as CrustFieldAvailability,
      field: entry.field as CrustKnownResponseField,
    });
  }

  const valueCheckSupport: Array<{
    field: StrategyCrustdataValueCheckFieldV1;
    support: "documented" | "not_applicable" | "unverified";
  }> = [];
  for (const [index, entry] of input.valueCheckSupport.entries()) {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, ["field", "support"]) ||
      !valueCheckFieldSet.has(String(entry.field)) ||
      entry.field !== strategyCrustdataValueCheckFieldsV1[index] ||
      !["documented", "not_applicable", "unverified"].includes(
        String(entry.support),
      )
    ) {
      return null;
    }
    valueCheckSupport.push({
      field: entry.field as StrategyCrustdataValueCheckFieldV1,
      support: entry.support as "documented" | "not_applicable" | "unverified",
    });
  }

  const status = input.search
    .status as StrategyCrustCapabilityContextV1["search"]["status"];
  const endpointAccess = input.search
    .endpointAccess as StrategyCrustCapabilityContextV1["search"]["endpointAccess"];
  if (
    (status === "available" &&
      (endpointAccess !== "granted" ||
        input.search.observedAt === null ||
        input.search.expiresAt === null ||
        Date.parse(input.search.expiresAt) <= Date.parse(input.capturedAt) ||
        input.search.effectiveRateLimitRpm === null ||
        input.search.effectiveRateLimitRpm === 0 ||
        input.search.creditsRemaining === 0)) ||
    (status === "denied" && endpointAccess !== "denied") ||
    (status === "stale" &&
      (input.search.observedAt === null || input.search.expiresAt === null))
  ) {
    return null;
  }

  return cloneContext({
    capturedAt: input.capturedAt,
    provider: "crust",
    responseEvidence,
    schemaVersion: strategyCrustCapabilityContextSchemaVersion,
    search: {
      creditsRemaining: input.search.creditsRemaining,
      effectiveRateLimitRpm: input.search.effectiveRateLimitRpm,
      endpointAccess,
      expiresAt: input.search.expiresAt,
      observedAt: input.search.observedAt,
      selectedResponseFields: sourcingProfessionalSearchProjectionV1,
      status,
      tokenLimitRpm: input.search.tokenLimitRpm,
    },
    target: {
      apiVersion: strategyCrustdataApiVersion,
      compilerContractId: strategyCrustdataCompilerIdV2,
      filtersSchemaVersion: 2,
      mappingContractId: strategyCrustdataMappingContractIdV2,
      preflightPolicyVersion: strategyCrustdataPreflightPolicyVersion,
    },
    valueCheckSupport,
  });
}

function valueCheckSupport(): StrategyCrustCapabilityContextV1["valueCheckSupport"] {
  const text = strategyCrustdataFilterCapabilityMatrixV2.text;
  const set = strategyCrustdataFilterCapabilityMatrixV2.set;
  const supportByField = new Map<
    string,
    "documented" | "not_applicable" | "unverified"
  >([
    ...Object.entries(text).map(
      ([field, capability]) => [field, capability.autocomplete] as const,
    ),
    ...Object.entries(set).map(
      ([field, capability]) => [field, capability.autocomplete] as const,
    ),
    [
      "current_company_headcount",
      strategyCrustdataFilterCapabilityMatrixV2.currentCompanyHeadcount
        .autocomplete,
    ],
    [
      "current_role_is_primary",
      strategyCrustdataFilterCapabilityMatrixV2.currentRoleIsPrimary
        .autocomplete,
    ],
    [
      "current_role_tenure",
      strategyCrustdataFilterCapabilityMatrixV2.currentRoleTenure.autocomplete,
    ],
    [
      "person_location",
      strategyCrustdataFilterCapabilityMatrixV2.personLocationRadius
        .autocomplete,
    ],
  ]);
  return Object.freeze(
    strategyCrustdataValueCheckFieldsV1.map((field) =>
      Object.freeze({
        field,
        support: supportByField.get(field) ?? "unverified",
      }),
    ),
  );
}

export type ProjectStrategyCrustCapabilityContextInput = Readonly<{
  capturedAt: string;
  observation: CrustAccountCapabilityObservation | null;
}>;

/** Project selected-account evidence without turning response grants into filter grants. */
export function projectStrategyCrustCapabilityContextV1(
  input: ProjectStrategyCrustCapabilityContextInput,
): StrategyCrustCapabilityContextV1 | null {
  if (!isTimestamp(input.capturedAt)) return null;
  const observation = input.observation;
  const endpoint = observation?.endpoints.search;
  let status: StrategyCrustCapabilityContextV1["search"]["status"] =
    "not_configured";
  if (observation !== null && endpoint !== undefined) {
    if (endpoint.access === "denied") status = "denied";
    else if (
      Date.parse(observation.expiresAt) <= Date.parse(input.capturedAt)
    ) {
      status = "stale";
    } else if (
      observation.globalStatus === "connected" &&
      endpoint.access === "granted" &&
      endpoint.effectiveRateLimitRpm !== null &&
      endpoint.effectiveRateLimitRpm > 0 &&
      observation.creditsRemaining !== 0
    ) {
      status = "available";
    } else if (observation.globalErrorCode === "provider_not_configured") {
      status = "not_configured";
    } else {
      status = "unavailable";
    }
  }
  const evidenceByField = new Map(
    endpoint?.fields.map((entry) => [entry.field, entry.availability]) ?? [],
  );
  return parseStrategyCrustCapabilityContextV1({
    capturedAt: input.capturedAt,
    provider: "crust",
    responseEvidence: crustSearchCapabilityFields.map((field) => ({
      availability: evidenceByField.get(field) ?? "unknown",
      field,
    })),
    schemaVersion: strategyCrustCapabilityContextSchemaVersion,
    search: {
      creditsRemaining: observation?.creditsRemaining ?? null,
      effectiveRateLimitRpm: endpoint?.effectiveRateLimitRpm ?? null,
      endpointAccess: endpoint?.access ?? "unknown",
      expiresAt: observation?.expiresAt ?? null,
      observedAt: observation?.observedAt ?? null,
      selectedResponseFields: sourcingProfessionalSearchProjectionV1,
      status,
      tokenLimitRpm: observation?.tokenLimitRpm ?? null,
    },
    target: {
      apiVersion: strategyCrustdataApiVersion,
      compilerContractId: strategyCrustdataCompilerIdV2,
      filtersSchemaVersion: 2,
      mappingContractId: strategyCrustdataMappingContractIdV2,
      preflightPolicyVersion: strategyCrustdataPreflightPolicyVersion,
    },
    valueCheckSupport: valueCheckSupport(),
  });
}

export async function checksumStrategyCrustCapabilityContextV1(
  input: StrategyCrustCapabilityContextV1,
): Promise<string> {
  const parsed = parseStrategyCrustCapabilityContextV1(input);
  if (parsed === null)
    throw new TypeError("Invalid Strategy capability context");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(parsed)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
