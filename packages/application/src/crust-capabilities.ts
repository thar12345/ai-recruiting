import type { ContactEnrichmentMetadata } from "./contact-enrichment-port.ts";
import type {
  ContactEnrichmentAccountAccess,
  ContactEnrichmentDiscoveryContext,
  ContactEnrichmentDiscoveryErrorCode,
  ContactEnrichmentDiscoveryOutcome,
  ContactEnrichmentDiscoveryReceipt,
} from "./contact-enrichment-discovery.ts";
import { crustAccountProofLifetimeMs } from "./enrichment-connection.ts";
import {
  parseEnrichmentDiscoveryBillingEvidence,
  projectEnrichmentDiscoveryObservation,
  readEnrichmentDiscoveryBillingEvidence,
  type EnrichmentDiscoveryBillingEvidence,
  type EnrichmentDiscoveryObservation,
} from "./enrichment-discovery-observation.ts";
import {
  parseEnrichmentDiscoveryObservation,
  type LatchEnrichmentDiscoveryBilling,
  type LatchEnrichmentDiscoveryBillingResult,
  type ReserveEnrichmentDiscoveryProbe,
  type ReserveEnrichmentDiscoveryProbeResult,
  type SettleEnrichmentDiscoveryProbeResult,
} from "./enrichment-discovery-probe.ts";
import { parseEnrichmentMetadata } from "./enrichment-work-commands.ts";
import type { OutreachActor } from "./outreach-sending.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";

/**
 * The professional Search projection and mapping contract identity the
 * deleted A5 Sourcing lane pinned. The shared Crust capability probe and the
 * kept contact-enrichment admission proof still compare an observed Search
 * response against this exact projection, so the literal values are kept
 * here rather than resurrecting the lane's contract module.
 */
const sourcingProfessionalSearchProjectionV1 = Object.freeze([
  "crustdata_person_id",
  "basic_profile.name",
  "basic_profile.headline",
  "basic_profile.current_title",
  "basic_profile.location",
  "professional_network.profile_picture_permalink",
  "social_handles.professional_network_identifier.profile_url",
  "experience.employment_details.current",
  "experience.employment_details.past",
  "education.schools",
] as const);

const sourcingCapabilityGatedSearchProjectionV1 = Object.freeze([
  "experience.employment_details.current.description",
  "experience.employment_details.past.description",
] as const);

const strategyCrustdataMappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v1" as const;

/**
 * Employer-facts account requirements the deleted A5-19 employer-facts slice
 * pinned. `admitEmployerFactsAdmissionProof` below still measures Company
 * Search/Enrich capability against this exact tier shape, so the literal
 * requirement fields are kept here rather than resurrecting the lane's
 * contract module.
 */
export const employerFactsAccountRequirementsV1 = Object.freeze({
  search: Object.freeze({
    path: "/company/search",
    minimumRateLimitRpm: 30,
    responseFields: Object.freeze([
      "companies.crustdata_company_id",
      "companies.basic_info.name",
      "companies.headcount.total",
      "companies.headcount.growth_percent.1m",
      "companies.headcount.growth_percent.3m",
      "companies.headcount.growth_percent.6m",
      "companies.headcount.growth_percent.12m",
      "companies.funding.last_round_type",
      "companies.funding.last_fundraise_date",
      "companies.revenue.acquisition_status",
    ] as const),
  }),
  enrich: Object.freeze({
    path: "/company/enrich",
    minimumRateLimitRpm: 15,
    responseFields: Object.freeze([
      "crustdata_company_id",
      "basic_info.name",
      "headcount.total",
      "headcount.growth_percent",
      "funding.last_round_type",
      "funding.last_fundraise_date",
      "funding.milestones.round_type",
      "funding.milestones.funding_date",
      "funding.milestones.date",
      "funding.milestones.amount_usd",
      "funding.milestones.is_fund",
      "revenue.acquisition_status",
      "hiring.openings_count",
      "hiring.openings_growth_percent",
      "news.article_title",
      "news.article_publish_date",
    ] as const),
  }),
} as const);

export const crustCapabilityApiVersion = "2025-11-01" as const;

export const crustCapabilities = Object.freeze([
  "search",
  "profile_enrich",
  "contact_enrichment",
] as const);
export type CrustCapability = (typeof crustCapabilities)[number];

export const crustEndpointPaths = Object.freeze({
  search: "/person/search",
  profile_enrich: "/person/enrich",
  contact_enrichment: "/person/contact/enrich",
} as const satisfies Readonly<Record<CrustCapability, string>>);
export type CrustEndpointPath = (typeof crustEndpointPaths)[CrustCapability];

export const crustFieldAvailabilities = Object.freeze([
  "enabled",
  "disabled",
  "unknown",
] as const);
export type CrustFieldAvailability = (typeof crustFieldAvailabilities)[number];

export const crustContactCapabilityFields = Object.freeze([
  "contact.personal_emails.email",
  "contact.personal_emails.status",
] as const);

export const crustProfileCapabilityFields = Object.freeze([
  "crustdata_person_id",
  "basic_profile.name",
  "basic_profile.first_name",
  "basic_profile.last_name",
  "basic_profile.headline",
  "basic_profile.current_title",
  "basic_profile.location",
  "basic_profile.summary",
  "professional_network.profile_picture_permalink",
  "social_handles.professional_network_identifier.profile_url",
  "experience.employment_details.current",
  "experience.employment_details.past",
  "experience.employment_details.current.description",
  "experience.employment_details.past.description",
  "education.schools",
  "skills",
  "honors",
  "certifications",
] as const);

export const crustSearchCapabilityFields = Object.freeze([
  ...sourcingProfessionalSearchProjectionV1,
  ...sourcingCapabilityGatedSearchProjectionV1,
] as const);

export const crustKnownResponseFields = Object.freeze([
  ...new Set([
    ...crustSearchCapabilityFields,
    ...crustProfileCapabilityFields,
    ...crustContactCapabilityFields,
  ]),
] as const);

export type CrustKnownResponseField = (typeof crustKnownResponseFields)[number];

export type CrustFieldEvidence = Readonly<{
  field: CrustKnownResponseField;
  availability: CrustFieldAvailability;
}>;

export type CrustEndpointCapability = Readonly<{
  capability: CrustCapability;
  path: CrustEndpointPath;
  access: "granted" | "denied" | "unknown";
  effectiveRateLimitRpm: number | null;
  fields: readonly CrustFieldEvidence[];
}>;

export type CrustAccountCapabilityInventory = Readonly<{
  apiVersion: typeof crustCapabilityApiVersion;
  tokenLimitRpm: number | null;
  endpoints: Readonly<{
    search: CrustEndpointCapability;
    profileEnrich: CrustEndpointCapability;
    contactEnrichment: CrustEndpointCapability;
  }>;
}>;

export type CrustCompanyEndpointAccess = Readonly<{
  access: "granted" | "denied" | "unknown";
  effectiveRateLimitRpm: number | null;
  requiredFieldsEnabled: boolean;
}>;

/** Company endpoint grants, read from the same free inventory as person grants. */
export type CrustCompanyAccountAccess = Readonly<{
  search: CrustCompanyEndpointAccess;
  enrich: CrustCompanyEndpointAccess;
}>;

export type EmployerFactsAdmissionTierProofV1 = Readonly<{
  endpointGranted: true;
  effectiveRateLimitRpm: number;
  responseFields: readonly string[];
}>;

/**
 * Employer-facts admission evidence, independent of person Search. A tier is
 * null unless its endpoint is granted at the fixed call spacing with every
 * response field the adapter reads enabled.
 */
export type EmployerFactsAdmissionProofV1 = Readonly<{
  schemaVersion: 1;
  apiVersion: typeof crustCapabilityApiVersion;
  observedAt: string;
  expiresAt: string;
  creditsRemaining: number | null;
  tokenLimitRpm: number | null;
  search: EmployerFactsAdmissionTierProofV1 | null;
  enrich: EmployerFactsAdmissionTierProofV1 | null;
}>;

export type CrustAccountCapabilityObservation = Readonly<{
  schemaVersion: 1;
  apiVersion: typeof crustCapabilityApiVersion;
  observedAt: string;
  expiresAt: string;
  globalStatus: "connected" | "degraded" | "disconnected";
  globalErrorCode: ContactEnrichmentDiscoveryErrorCode | null;
  creditsRemaining: number | null;
  tokenLimitRpm: number | null;
  endpoints: CrustAccountCapabilityInventory["endpoints"];
  retryAfterMs: number | null;
  billingEvidence: EnrichmentDiscoveryBillingEvidence | null;
}>;

export type CrustCapabilityDiscoveryEndpoint = "permissions" | "credits";

export type CrustCapabilityDiscoveryReceipt = Readonly<{
  endpoint: CrustCapabilityDiscoveryEndpoint;
  httpStatus: number | null;
  metadata: ContactEnrichmentMetadata;
}>;

export type CrustCapabilityDiscoveryOutcome =
  | Readonly<{
      outcome: "available";
      value: Readonly<{
        inventory: CrustAccountCapabilityInventory;
        creditsRemaining: number | null;
        /** Absent from observations made before company grants were read. */
        companyAccess?: CrustCompanyAccountAccess;
      }>;
      receipts: readonly CrustCapabilityDiscoveryReceipt[];
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ContactEnrichmentDiscoveryErrorCode;
      observedInventory: CrustAccountCapabilityInventory | null;
      creditsRemaining: number | null;
      receipts: readonly CrustCapabilityDiscoveryReceipt[];
    }>;

export type CrustCapabilityDiscoveryContext = ContactEnrichmentDiscoveryContext;

export interface CrustCapabilityDiscoveryPort {
  readonly provider: "crust";
  discover(
    context: CrustCapabilityDiscoveryContext,
  ): Promise<CrustCapabilityDiscoveryOutcome>;
}

export const unavailableCrustCapabilityDiscovery: CrustCapabilityDiscoveryPort =
  Object.freeze({
    provider: "crust",
    discover: async () => ({
      outcome: "failed" as const,
      errorCode: "provider_not_configured" as const,
      observedInventory: null,
      creditsRemaining: null,
      receipts: Object.freeze([]),
    }),
  });

export const crustCapabilityReadStatuses = Object.freeze([
  "available",
  "denied",
  "stale",
  "not_configured",
  "unavailable",
] as const);
export type CrustCapabilityReadStatus =
  (typeof crustCapabilityReadStatuses)[number];

export type CrustCapabilityRead = Readonly<{
  status: CrustCapabilityReadStatus;
  effectiveRateLimitRpm: number | null;
}>;

export type CrustCapabilitySummary = Readonly<{
  provider: "crust";
  global: Readonly<{
    status: "available" | "stale" | "not_configured" | "unavailable";
    observedAt: string | null;
    creditsRemaining: number | null;
    tokenLimitRpm: number | null;
  }>;
  capabilities: Readonly<{
    search: CrustCapabilityRead;
    profileEnrich: CrustCapabilityRead;
    contactEnrichment: CrustCapabilityRead;
  }>;
}>;

export interface CrustCapabilityReadPort {
  loadCrustCapabilitySummary(
    actor: OutreachActor,
  ): Promise<CrustCapabilitySummary | null>;
}

export type SourcingSearchAdmissionProofV1 = Readonly<{
  schemaVersion: 1;
  apiVersion: typeof crustCapabilityApiVersion;
  mappingContractId: typeof strategyCrustdataMappingContractId;
  observedAt: string;
  expiresAt: string;
  endpointGranted: true;
  selectedResponseFields: typeof sourcingProfessionalSearchProjectionV1;
  creditsRemaining: number | null;
  effectiveRateLimitRpm: number;
  tokenLimitRpm: number | null;
}>;

/**
 * Current Search admission evidence. Provider permission and response fields
 * are independent of a Strategy mapping, so V2 deliberately makes no mapping
 * authorization claim. Historical V1 proofs remain parseable unchanged.
 */
export type SourcingSearchAdmissionProofV2 = Readonly<{
  schemaVersion: 2;
  apiVersion: typeof crustCapabilityApiVersion;
  observedAt: string;
  expiresAt: string;
  endpointGranted: true;
  selectedResponseFields: typeof sourcingProfessionalSearchProjectionV1;
  creditsRemaining: number | null;
  effectiveRateLimitRpm: number;
  tokenLimitRpm: number | null;
}>;

export type SourcingProfileAdmissionProofV1 = Readonly<{
  schemaVersion: 1;
  apiVersion: typeof crustCapabilityApiVersion;
  observedAt: string;
  expiresAt: string;
  endpointGranted: true;
  fields: readonly CrustFieldEvidence[];
  creditsRemaining: number | null;
  effectiveRateLimitRpm: number;
  tokenLimitRpm: number | null;
}>;

export type CrustCapabilityDiscoveryObservation = Readonly<{
  schemaVersion: 1;
  accountObservation: CrustAccountCapabilityObservation;
  searchAdmissionProof: SourcingSearchAdmissionProofV1 | null;
  profileAdmissionProof: SourcingProfileAdmissionProofV1 | null;
  contactObservation: EnrichmentDiscoveryObservation;
  /** Present only when a company tier is granted; absence fails closed. */
  employerFactsAdmissionProof?: EmployerFactsAdmissionProofV1;
}>;

export type SettleCrustCapabilityProbe = Readonly<{
  connectionId: string;
  probeToken: string;
  correlationId: string;
  observation: CrustCapabilityDiscoveryObservation;
}>;

export interface CrustCapabilityDiscoveryProbePort {
  reserveCrustCapabilityProbe(
    command: ReserveEnrichmentDiscoveryProbe,
  ): Promise<ReserveEnrichmentDiscoveryProbeResult>;
  settleCrustCapabilityProbe(
    command: SettleCrustCapabilityProbe,
  ): Promise<SettleEnrichmentDiscoveryProbeResult>;
  latchEnrichmentDiscoveryBilling(
    command: LatchEnrichmentDiscoveryBilling,
  ): Promise<LatchEnrichmentDiscoveryBillingResult>;
}

export function parseSettleCrustCapabilityProbe(
  input: unknown,
): SettleCrustCapabilityProbe | null {
  if (
    !enrichmentRecord(input, [
      "connectionId",
      "probeToken",
      "correlationId",
      "observation",
    ]) ||
    !enrichmentUuid(input.connectionId) ||
    !enrichmentUuid(input.probeToken) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const observation = parseCrustCapabilityDiscoveryObservation(
    input.observation,
  );
  return observation === null
    ? null
    : Object.freeze({
        connectionId: input.connectionId,
        probeToken: input.probeToken,
        correlationId: input.correlationId,
        observation,
      });
}

function capabilityRate(input: unknown): input is number | null {
  return input === null || enrichmentNatural(input);
}

function credits(input: unknown): input is number | null {
  return (
    input === null ||
    (typeof input === "number" &&
      Number.isFinite(input) &&
      input >= 0 &&
      input <= Number.MAX_SAFE_INTEGER)
  );
}

function validHttpStatus(input: unknown): input is number {
  return (
    typeof input === "number" &&
    Number.isInteger(input) &&
    input >= 100 &&
    input <= 599
  );
}

function parseDiscoveryReceipts(
  input: unknown,
): readonly CrustCapabilityDiscoveryReceipt[] | null {
  if (!Array.isArray(input) || input.length > 2) return null;
  const result: CrustCapabilityDiscoveryReceipt[] = [];
  for (const [index, value] of input.entries()) {
    if (
      !enrichmentRecord(value, ["endpoint", "httpStatus", "metadata"]) ||
      !enrichmentEnum(value.endpoint, ["permissions", "credits"]) ||
      value.endpoint !== (index === 0 ? "permissions" : "credits") ||
      (value.httpStatus !== null && !validHttpStatus(value.httpStatus))
    )
      return null;
    const metadata = parseEnrichmentMetadata(value.metadata);
    if (metadata === null) return null;
    result.push(
      Object.freeze({
        endpoint: value.endpoint,
        httpStatus: value.httpStatus,
        metadata,
      }),
    );
  }
  return Object.freeze(result);
}

function parseEndpointCapability(
  input: unknown,
  capability: CrustCapability,
): CrustEndpointCapability | null {
  if (
    !enrichmentRecord(input, [
      "capability",
      "path",
      "access",
      "effectiveRateLimitRpm",
      "fields",
    ]) ||
    input.capability !== capability ||
    input.path !== crustEndpointPaths[capability] ||
    !enrichmentEnum(input.access, ["granted", "denied", "unknown"]) ||
    !capabilityRate(input.effectiveRateLimitRpm) ||
    !Array.isArray(input.fields) ||
    input.fields.length !== crustKnownResponseFields.length
  )
    return null;
  const fields = parseFieldEvidence(input.fields);
  if (
    fields === null ||
    fields.some(
      (entry, index) => entry.field !== crustKnownResponseFields[index],
    )
  )
    return null;
  return Object.freeze({
    capability,
    path: crustEndpointPaths[capability],
    access: input.access,
    effectiveRateLimitRpm: input.effectiveRateLimitRpm,
    fields,
  });
}

export function parseCrustAccountCapabilityInventory(
  input: unknown,
): CrustAccountCapabilityInventory | null {
  if (
    !enrichmentRecord(input, ["apiVersion", "tokenLimitRpm", "endpoints"]) ||
    input.apiVersion !== crustCapabilityApiVersion ||
    !capabilityRate(input.tokenLimitRpm) ||
    !enrichmentRecord(input.endpoints, [
      "search",
      "profileEnrich",
      "contactEnrichment",
    ])
  )
    return null;
  const search = parseEndpointCapability(input.endpoints.search, "search");
  const profileEnrich = parseEndpointCapability(
    input.endpoints.profileEnrich,
    "profile_enrich",
  );
  const contactEnrichment = parseEndpointCapability(
    input.endpoints.contactEnrichment,
    "contact_enrichment",
  );
  return search === null || profileEnrich === null || contactEnrichment === null
    ? null
    : Object.freeze({
        apiVersion: crustCapabilityApiVersion,
        tokenLimitRpm: input.tokenLimitRpm,
        endpoints: Object.freeze({ search, profileEnrich, contactEnrichment }),
      });
}

export function projectContactEnrichmentAccountAccess(
  inventory: CrustAccountCapabilityInventory,
): ContactEnrichmentAccountAccess | null {
  const endpoint = inventory.endpoints.contactEnrichment;
  const enabled = (field: CrustKnownResponseField) =>
    endpoint.fields.some(
      (entry) => entry.field === field && entry.availability === "enabled",
    );
  if (
    endpoint.access !== "granted" ||
    !crustContactCapabilityFields.every(enabled)
  )
    return null;
  return Object.freeze({
    personalEmailGranted: true,
    personalEmailStatusGranted: true,
    effectiveRateLimitRpm: endpoint.effectiveRateLimitRpm,
    tokenLimitRpm: inventory.tokenLimitRpm,
  });
}

function parseCapabilityRead(input: unknown): CrustCapabilityRead | null {
  return enrichmentRecord(input, ["status", "effectiveRateLimitRpm"]) &&
    enrichmentEnum(input.status, crustCapabilityReadStatuses) &&
    capabilityRate(input.effectiveRateLimitRpm)
    ? Object.freeze({
        status: input.status,
        effectiveRateLimitRpm: input.effectiveRateLimitRpm,
      })
    : null;
}

export function parseCrustCapabilitySummary(
  input: unknown,
): CrustCapabilitySummary | null {
  if (
    !enrichmentRecord(input, ["provider", "global", "capabilities"]) ||
    input.provider !== "crust" ||
    !enrichmentRecord(input.global, [
      "status",
      "observedAt",
      "creditsRemaining",
      "tokenLimitRpm",
    ]) ||
    !enrichmentEnum(input.global.status, [
      "available",
      "stale",
      "not_configured",
      "unavailable",
    ]) ||
    (input.global.observedAt !== null &&
      !enrichmentTimestamp(input.global.observedAt)) ||
    !credits(input.global.creditsRemaining) ||
    !capabilityRate(input.global.tokenLimitRpm) ||
    !enrichmentRecord(input.capabilities, [
      "search",
      "profileEnrich",
      "contactEnrichment",
    ])
  )
    return null;
  const search = parseCapabilityRead(input.capabilities.search);
  const profileEnrich = parseCapabilityRead(input.capabilities.profileEnrich);
  const contactEnrichment = parseCapabilityRead(
    input.capabilities.contactEnrichment,
  );
  if (search === null || profileEnrich === null || contactEnrichment === null)
    return null;
  return Object.freeze({
    provider: "crust",
    global: Object.freeze({
      status: input.global.status,
      observedAt: input.global.observedAt,
      creditsRemaining: input.global.creditsRemaining,
      tokenLimitRpm: input.global.tokenLimitRpm,
    }),
    capabilities: Object.freeze({ search, profileEnrich, contactEnrichment }),
  });
}

export async function loadCrustCapabilitySummary(
  port: CrustCapabilityReadPort,
  actor: OutreachActor,
): Promise<CrustCapabilitySummary | null> {
  try {
    return parseCrustCapabilitySummary(
      await port.loadCrustCapabilitySummary(actor),
    );
  } catch {
    return null;
  }
}

function proofInterval(
  observedAt: unknown,
  expiresAt: unknown,
): observedAt is string {
  return (
    enrichmentTimestamp(observedAt) &&
    enrichmentTimestamp(expiresAt) &&
    Date.parse(expiresAt) > Date.parse(observedAt) &&
    Date.parse(expiresAt) - Date.parse(observedAt) <=
      crustAccountProofLifetimeMs
  );
}

function parseFieldEvidence(
  input: unknown,
): readonly CrustFieldEvidence[] | null {
  if (!Array.isArray(input) || input.length > crustKnownResponseFields.length)
    return null;
  const parsed: CrustFieldEvidence[] = [];
  const seen = new Set<string>();
  for (const value of input) {
    if (
      !enrichmentRecord(value, ["field", "availability"]) ||
      !enrichmentEnum(value.field, crustKnownResponseFields) ||
      !enrichmentEnum(value.availability, crustFieldAvailabilities) ||
      seen.has(value.field)
    )
      return null;
    seen.add(value.field);
    parsed.push(
      Object.freeze({ field: value.field, availability: value.availability }),
    );
  }
  return Object.freeze(parsed);
}

export function parseSourcingSearchAdmissionProof(
  input: unknown,
): SourcingSearchAdmissionProofV1 | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "apiVersion",
      "mappingContractId",
      "observedAt",
      "expiresAt",
      "endpointGranted",
      "selectedResponseFields",
      "creditsRemaining",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
    ]) ||
    input.schemaVersion !== 1 ||
    input.apiVersion !== crustCapabilityApiVersion ||
    input.mappingContractId !== strategyCrustdataMappingContractId ||
    input.endpointGranted !== true ||
    !proofInterval(input.observedAt, input.expiresAt) ||
    !credits(input.creditsRemaining) ||
    !enrichmentNatural(input.effectiveRateLimitRpm) ||
    input.effectiveRateLimitRpm === 0 ||
    !capabilityRate(input.tokenLimitRpm) ||
    !Array.isArray(input.selectedResponseFields) ||
    input.selectedResponseFields.length !==
      sourcingProfessionalSearchProjectionV1.length ||
    input.selectedResponseFields.some(
      (field, index) => field !== sourcingProfessionalSearchProjectionV1[index],
    )
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    mappingContractId: strategyCrustdataMappingContractId,
    observedAt: input.observedAt,
    expiresAt: input.expiresAt as string,
    endpointGranted: true,
    selectedResponseFields: sourcingProfessionalSearchProjectionV1,
    creditsRemaining: input.creditsRemaining,
    effectiveRateLimitRpm: input.effectiveRateLimitRpm,
    tokenLimitRpm: input.tokenLimitRpm,
  });
}

export function parseSourcingSearchAdmissionProofV2(
  input: unknown,
): SourcingSearchAdmissionProofV2 | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "apiVersion",
      "observedAt",
      "expiresAt",
      "endpointGranted",
      "selectedResponseFields",
      "creditsRemaining",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
    ]) ||
    input.schemaVersion !== 2 ||
    input.apiVersion !== crustCapabilityApiVersion ||
    input.endpointGranted !== true ||
    !proofInterval(input.observedAt, input.expiresAt) ||
    !credits(input.creditsRemaining) ||
    !enrichmentNatural(input.effectiveRateLimitRpm) ||
    input.effectiveRateLimitRpm === 0 ||
    !capabilityRate(input.tokenLimitRpm) ||
    !Array.isArray(input.selectedResponseFields) ||
    input.selectedResponseFields.length !==
      sourcingProfessionalSearchProjectionV1.length ||
    input.selectedResponseFields.some(
      (field, index) => field !== sourcingProfessionalSearchProjectionV1[index],
    )
  )
    return null;
  return Object.freeze({
    schemaVersion: 2,
    apiVersion: crustCapabilityApiVersion,
    observedAt: input.observedAt,
    expiresAt: input.expiresAt as string,
    endpointGranted: true,
    selectedResponseFields: sourcingProfessionalSearchProjectionV1,
    creditsRemaining: input.creditsRemaining,
    effectiveRateLimitRpm: input.effectiveRateLimitRpm,
    tokenLimitRpm: input.tokenLimitRpm,
  });
}

export function parseSourcingProfileAdmissionProof(
  input: unknown,
): SourcingProfileAdmissionProofV1 | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "apiVersion",
      "observedAt",
      "expiresAt",
      "endpointGranted",
      "fields",
      "creditsRemaining",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
    ]) ||
    input.schemaVersion !== 1 ||
    input.apiVersion !== crustCapabilityApiVersion ||
    input.endpointGranted !== true ||
    !proofInterval(input.observedAt, input.expiresAt) ||
    !credits(input.creditsRemaining) ||
    !enrichmentNatural(input.effectiveRateLimitRpm) ||
    input.effectiveRateLimitRpm === 0 ||
    !capabilityRate(input.tokenLimitRpm)
  )
    return null;
  const fields = parseFieldEvidence(input.fields);
  return fields === null
    ? null
    : Object.freeze({
        schemaVersion: 1,
        apiVersion: crustCapabilityApiVersion,
        observedAt: input.observedAt,
        expiresAt: input.expiresAt as string,
        endpointGranted: true,
        fields,
        creditsRemaining: input.creditsRemaining,
        effectiveRateLimitRpm: input.effectiveRateLimitRpm,
        tokenLimitRpm: input.tokenLimitRpm,
      });
}

function fieldAvailable(
  endpoint: CrustEndpointCapability,
  field: CrustKnownResponseField,
): boolean {
  return endpoint.fields.some(
    (evidence) =>
      evidence.field === field && evidence.availability === "enabled",
  );
}

function expiresAt(observedAt: string): string | null {
  if (!enrichmentTimestamp(observedAt)) return null;
  const result = new Date(Date.parse(observedAt) + crustAccountProofLifetimeMs);
  return Number.isFinite(result.valueOf()) ? result.toISOString() : null;
}

export function projectSourcingSearchAdmissionProof(
  inventory: CrustAccountCapabilityInventory,
  creditsRemaining: number | null,
  observedAt: string,
): SourcingSearchAdmissionProofV1 | null {
  const expiry = expiresAt(observedAt);
  const endpoint = inventory.endpoints.search;
  if (
    expiry === null ||
    inventory.apiVersion !== crustCapabilityApiVersion ||
    !credits(creditsRemaining) ||
    creditsRemaining === 0 ||
    endpoint.access !== "granted" ||
    endpoint.effectiveRateLimitRpm === null ||
    endpoint.effectiveRateLimitRpm <= 0 ||
    !sourcingProfessionalSearchProjectionV1.every((field) =>
      fieldAvailable(endpoint, field),
    )
  )
    return null;
  return parseSourcingSearchAdmissionProof({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    mappingContractId: strategyCrustdataMappingContractId,
    observedAt,
    expiresAt: expiry,
    endpointGranted: true,
    selectedResponseFields: sourcingProfessionalSearchProjectionV1,
    creditsRemaining,
    effectiveRateLimitRpm: endpoint.effectiveRateLimitRpm,
    tokenLimitRpm: inventory.tokenLimitRpm,
  });
}

export function projectSourcingSearchAdmissionProofV2(
  inventory: CrustAccountCapabilityInventory,
  creditsRemaining: number | null,
  observedAt: string,
): SourcingSearchAdmissionProofV2 | null {
  const expiry = expiresAt(observedAt);
  const endpoint = inventory.endpoints.search;
  if (
    expiry === null ||
    inventory.apiVersion !== crustCapabilityApiVersion ||
    !credits(creditsRemaining) ||
    creditsRemaining === 0 ||
    endpoint.access !== "granted" ||
    endpoint.effectiveRateLimitRpm === null ||
    endpoint.effectiveRateLimitRpm <= 0 ||
    !sourcingProfessionalSearchProjectionV1.every((field) =>
      fieldAvailable(endpoint, field),
    )
  )
    return null;
  return parseSourcingSearchAdmissionProofV2({
    schemaVersion: 2,
    apiVersion: crustCapabilityApiVersion,
    observedAt,
    expiresAt: expiry,
    endpointGranted: true,
    selectedResponseFields: sourcingProfessionalSearchProjectionV1,
    creditsRemaining,
    effectiveRateLimitRpm: endpoint.effectiveRateLimitRpm,
    tokenLimitRpm: inventory.tokenLimitRpm,
  });
}

export function projectSourcingProfileAdmissionProof(
  inventory: CrustAccountCapabilityInventory,
  creditsRemaining: number | null,
  observedAt: string,
): SourcingProfileAdmissionProofV1 | null {
  const expiry = expiresAt(observedAt);
  const endpoint = inventory.endpoints.profileEnrich;
  if (
    expiry === null ||
    inventory.apiVersion !== crustCapabilityApiVersion ||
    !credits(creditsRemaining) ||
    creditsRemaining === 0 ||
    endpoint.access !== "granted" ||
    endpoint.effectiveRateLimitRpm === null ||
    endpoint.effectiveRateLimitRpm <= 0
  )
    return null;
  return parseSourcingProfileAdmissionProof({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    observedAt,
    expiresAt: expiry,
    endpointGranted: true,
    fields: endpoint.fields,
    creditsRemaining,
    effectiveRateLimitRpm: endpoint.effectiveRateLimitRpm,
    tokenLimitRpm: inventory.tokenLimitRpm,
  });
}

function parseCompanyEndpointAccess(
  input: unknown,
): CrustCompanyEndpointAccess | null {
  return enrichmentRecord(input, [
    "access",
    "effectiveRateLimitRpm",
    "requiredFieldsEnabled",
  ]) &&
    enrichmentEnum(input.access, ["granted", "denied", "unknown"]) &&
    capabilityRate(input.effectiveRateLimitRpm) &&
    typeof input.requiredFieldsEnabled === "boolean"
    ? Object.freeze({
        access: input.access,
        effectiveRateLimitRpm: input.effectiveRateLimitRpm,
        requiredFieldsEnabled: input.requiredFieldsEnabled,
      })
    : null;
}

export function parseCrustCompanyAccountAccess(
  input: unknown,
): CrustCompanyAccountAccess | null {
  if (!enrichmentRecord(input, ["search", "enrich"])) return null;
  const search = parseCompanyEndpointAccess(input.search);
  const enrich = parseCompanyEndpointAccess(input.enrich);
  return search === null || enrich === null
    ? null
    : Object.freeze({ search, enrich });
}

type EmployerFactsProofTier = keyof typeof employerFactsAccountRequirementsV1;

/** `undefined` is malformed; `null` is an ungranted tier. */
function parseEmployerFactsTierProof(
  input: unknown,
  tier: EmployerFactsProofTier,
): EmployerFactsAdmissionTierProofV1 | null | undefined {
  if (input === null) return null;
  const requirement = employerFactsAccountRequirementsV1[tier];
  return enrichmentRecord(input, [
    "endpointGranted",
    "effectiveRateLimitRpm",
    "responseFields",
  ]) &&
    input.endpointGranted === true &&
    typeof input.effectiveRateLimitRpm === "number" &&
    Number.isSafeInteger(input.effectiveRateLimitRpm) &&
    input.effectiveRateLimitRpm >= requirement.minimumRateLimitRpm &&
    Array.isArray(input.responseFields) &&
    input.responseFields.length === requirement.responseFields.length &&
    input.responseFields.every(
      (field, index) => field === requirement.responseFields[index],
    )
    ? Object.freeze({
        endpointGranted: true,
        effectiveRateLimitRpm: input.effectiveRateLimitRpm,
        responseFields: requirement.responseFields,
      })
    : undefined;
}

export function parseEmployerFactsAdmissionProof(
  input: unknown,
): EmployerFactsAdmissionProofV1 | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "apiVersion",
      "observedAt",
      "expiresAt",
      "creditsRemaining",
      "tokenLimitRpm",
      "search",
      "enrich",
    ]) ||
    input.schemaVersion !== 1 ||
    input.apiVersion !== crustCapabilityApiVersion ||
    !proofInterval(input.observedAt, input.expiresAt) ||
    !credits(input.creditsRemaining) ||
    !capabilityRate(input.tokenLimitRpm)
  )
    return null;
  const search = parseEmployerFactsTierProof(input.search, "search");
  const enrich = parseEmployerFactsTierProof(input.enrich, "enrich");
  if (
    search === undefined ||
    enrich === undefined ||
    (search === null && enrich === null)
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    observedAt: input.observedAt,
    expiresAt: input.expiresAt as string,
    creditsRemaining: input.creditsRemaining,
    tokenLimitRpm: input.tokenLimitRpm,
    search,
    enrich,
  });
}

/** A company tier is proven only by a connected observation of its exact grant. */
export function projectEmployerFactsAdmissionProof(
  access: CrustCompanyAccountAccess,
  account: CrustAccountCapabilityObservation,
): EmployerFactsAdmissionProofV1 | null {
  if (account.globalStatus !== "connected") return null;
  const tier = (name: EmployerFactsProofTier) => {
    const endpoint = access[name];
    const requirement = employerFactsAccountRequirementsV1[name];
    return endpoint.access === "granted" &&
      endpoint.requiredFieldsEnabled &&
      endpoint.effectiveRateLimitRpm !== null &&
      endpoint.effectiveRateLimitRpm >= requirement.minimumRateLimitRpm
      ? {
          endpointGranted: true,
          effectiveRateLimitRpm: endpoint.effectiveRateLimitRpm,
          responseFields: requirement.responseFields,
        }
      : null;
  };
  const search = tier("search");
  const enrich = tier("enrich");
  if (search === null && enrich === null) return null;
  return parseEmployerFactsAdmissionProof({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    observedAt: account.observedAt,
    expiresAt: account.expiresAt,
    creditsRemaining: account.creditsRemaining,
    tokenLimitRpm: account.tokenLimitRpm,
    search,
    enrich,
  });
}

type ParsedCapabilityDiscovery =
  | Readonly<{
      outcome: "available";
      inventory: CrustAccountCapabilityInventory;
      companyAccess: CrustCompanyAccountAccess | null;
      creditsRemaining: number | null;
      receipts: readonly CrustCapabilityDiscoveryReceipt[];
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ContactEnrichmentDiscoveryErrorCode;
      inventory: CrustAccountCapabilityInventory | null;
      creditsRemaining: number | null;
      receipts: readonly CrustCapabilityDiscoveryReceipt[];
    }>;

function parseCapabilityDiscovery(
  input: unknown,
): ParsedCapabilityDiscovery | null {
  if (
    enrichmentRecord(input, ["outcome", "value", "receipts"]) &&
    input.outcome === "available" &&
    (enrichmentRecord(input.value, ["inventory", "creditsRemaining"]) ||
      enrichmentRecord(input.value, [
        "inventory",
        "creditsRemaining",
        "companyAccess",
      ]))
  ) {
    const value = input.value as Readonly<Record<string, unknown>>;
    const inventory = parseCrustAccountCapabilityInventory(value.inventory);
    const receipts = parseDiscoveryReceipts(input.receipts);
    const companyAccess =
      value.companyAccess === undefined
        ? null
        : parseCrustCompanyAccountAccess(value.companyAccess);
    const creditsRemaining = value.creditsRemaining;
    return inventory !== null &&
      receipts !== null &&
      credits(creditsRemaining) &&
      (value.companyAccess === undefined || companyAccess !== null)
      ? Object.freeze({
          outcome: "available",
          inventory,
          companyAccess,
          creditsRemaining,
          receipts,
        })
      : null;
  }
  if (
    !enrichmentRecord(input, [
      "outcome",
      "errorCode",
      "observedInventory",
      "creditsRemaining",
      "receipts",
    ]) ||
    input.outcome !== "failed" ||
    !enrichmentEnum(input.errorCode, [
      "provider_not_configured",
      "provider_invalid_request",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
      "provider_rate_limited",
      "provider_unavailable",
      "provider_timeout",
      "provider_response_malformed",
      "provider_discovery_billed",
    ]) ||
    !credits(input.creditsRemaining)
  )
    return null;
  const inventory =
    input.observedInventory === null
      ? null
      : parseCrustAccountCapabilityInventory(input.observedInventory);
  const receipts = parseDiscoveryReceipts(input.receipts);
  return (input.observedInventory === null || inventory !== null) &&
    receipts !== null
    ? Object.freeze({
        outcome: "failed",
        errorCode: input.errorCode,
        inventory,
        creditsRemaining: input.creditsRemaining,
        receipts,
      })
    : null;
}

function unknownEndpoint(capability: CrustCapability): CrustEndpointCapability {
  return Object.freeze({
    capability,
    path: crustEndpointPaths[capability],
    access: "unknown",
    effectiveRateLimitRpm: null,
    fields: Object.freeze(
      crustKnownResponseFields.map((field) =>
        Object.freeze({ field, availability: "unknown" as const }),
      ),
    ),
  });
}

function unknownInventory(): CrustAccountCapabilityInventory {
  return Object.freeze({
    apiVersion: crustCapabilityApiVersion,
    tokenLimitRpm: null,
    endpoints: Object.freeze({
      search: unknownEndpoint("search"),
      profileEnrich: unknownEndpoint("profile_enrich"),
      contactEnrichment: unknownEndpoint("contact_enrichment"),
    }),
  });
}

/** Converts the shared account result back to B's exact legacy discovery DTO. */
export function projectContactEnrichmentDiscoveryOutcome(
  input: unknown,
): ContactEnrichmentDiscoveryOutcome {
  const parsed = parseCapabilityDiscovery(input);
  if (parsed === null)
    return Object.freeze({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      observedAccess: null,
      creditsRemaining: null,
      receipts: Object.freeze([]),
    });
  const access =
    parsed.inventory === null
      ? null
      : projectContactEnrichmentAccountAccess(parsed.inventory);
  const receipts: readonly ContactEnrichmentDiscoveryReceipt[] =
    parsed.receipts;
  if (parsed.outcome === "available" && access !== null)
    return Object.freeze({
      outcome: "available",
      value: Object.freeze({
        ...access,
        creditsRemaining: parsed.creditsRemaining,
      }),
      receipts,
    });
  return Object.freeze({
    outcome: "failed",
    errorCode:
      parsed.outcome === "available"
        ? "provider_not_entitled"
        : parsed.errorCode,
    observedAccess: access,
    creditsRemaining: parsed.creditsRemaining,
    receipts,
  });
}

/** Exact compatibility observation consumed by B's existing proof writer. */
export function projectContactEnrichmentDiscoveryObservation(
  input: unknown,
  observedAt: string,
): EnrichmentDiscoveryObservation | null {
  return projectEnrichmentDiscoveryObservation(
    projectContactEnrichmentDiscoveryOutcome(input),
    observedAt,
  );
}

export function parseCrustAccountCapabilityObservation(
  input: unknown,
): CrustAccountCapabilityObservation | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "apiVersion",
      "observedAt",
      "expiresAt",
      "globalStatus",
      "globalErrorCode",
      "creditsRemaining",
      "tokenLimitRpm",
      "endpoints",
      "retryAfterMs",
      "billingEvidence",
    ]) ||
    input.schemaVersion !== 1 ||
    input.apiVersion !== crustCapabilityApiVersion ||
    !proofInterval(input.observedAt, input.expiresAt) ||
    !enrichmentEnum(input.globalStatus, [
      "connected",
      "degraded",
      "disconnected",
    ]) ||
    (input.globalErrorCode !== null &&
      !enrichmentEnum(input.globalErrorCode, [
        "provider_not_configured",
        "provider_invalid_request",
        "provider_authentication_failed",
        "provider_credits_exhausted",
        "provider_not_entitled",
        "provider_rate_limited",
        "provider_unavailable",
        "provider_timeout",
        "provider_response_malformed",
        "provider_discovery_billed",
      ])) ||
    !credits(input.creditsRemaining) ||
    !capabilityRate(input.tokenLimitRpm) ||
    (input.retryAfterMs !== null &&
      (!enrichmentNatural(input.retryAfterMs) ||
        input.retryAfterMs > 86_400_250)) ||
    (input.globalStatus === "connected") !== (input.globalErrorCode === null) ||
    (input.globalStatus === "disconnected" &&
      input.globalErrorCode !== "provider_not_configured" &&
      input.globalErrorCode !== "provider_authentication_failed")
  )
    return null;
  const inventory = parseCrustAccountCapabilityInventory({
    apiVersion: input.apiVersion,
    tokenLimitRpm: input.tokenLimitRpm,
    endpoints: input.endpoints,
  });
  const billingEvidence =
    input.billingEvidence === null
      ? null
      : parseEnrichmentDiscoveryBillingEvidence(input.billingEvidence);
  if (
    inventory === null ||
    (input.billingEvidence !== null && billingEvidence === null) ||
    (input.globalErrorCode === "provider_discovery_billed") !==
      (billingEvidence !== null)
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    observedAt: input.observedAt,
    expiresAt: input.expiresAt as string,
    globalStatus: input.globalStatus,
    globalErrorCode: input.globalErrorCode,
    creditsRemaining: input.creditsRemaining,
    tokenLimitRpm: input.tokenLimitRpm,
    endpoints: inventory.endpoints,
    retryAfterMs: input.retryAfterMs,
    billingEvidence,
  });
}

export function projectCrustAccountCapabilityObservation(
  input: unknown,
  observedAt: string,
): CrustAccountCapabilityObservation | null {
  const expiry = expiresAt(observedAt);
  if (expiry === null) return null;
  const billingEvidence = readEnrichmentDiscoveryBillingEvidence(input);
  const parsed = parseCapabilityDiscovery(input);
  const inventory = parsed?.inventory ?? unknownInventory();
  const creditsRemaining = parsed?.creditsRemaining ?? null;
  const receipts =
    parsed?.receipts ??
    parseDiscoveryReceipts(
      enrichmentRecord(input, [
        "outcome",
        "errorCode",
        "observedInventory",
        "creditsRemaining",
        "receipts",
      ])
        ? input.receipts
        : null,
    );
  const fullSuccess =
    parsed?.outcome === "available" &&
    receipts?.length === 2 &&
    receipts.every(
      (receipt) =>
        receipt.httpStatus !== null &&
        receipt.httpStatus >= 200 &&
        receipt.httpStatus < 300,
    );
  const globalErrorCode: ContactEnrichmentDiscoveryErrorCode | null =
    billingEvidence !== null
      ? "provider_discovery_billed"
      : fullSuccess
        ? creditsRemaining === 0
          ? "provider_credits_exhausted"
          : null
        : parsed?.outcome === "failed" &&
            parsed.errorCode !== "provider_discovery_billed"
          ? parsed.errorCode
          : "provider_response_malformed";
  const retryAfterMs =
    receipts?.reduce<number | null>(
      (maximum, receipt) =>
        receipt.metadata.retryAfterMs === null
          ? maximum
          : Math.max(maximum ?? 0, receipt.metadata.retryAfterMs),
      null,
    ) ?? null;
  return parseCrustAccountCapabilityObservation({
    schemaVersion: 1,
    apiVersion: crustCapabilityApiVersion,
    observedAt,
    expiresAt: expiry,
    globalStatus:
      globalErrorCode === null
        ? "connected"
        : globalErrorCode === "provider_not_configured" ||
            globalErrorCode === "provider_authentication_failed"
          ? "disconnected"
          : "degraded",
    globalErrorCode,
    creditsRemaining,
    tokenLimitRpm: inventory.tokenLimitRpm,
    endpoints: inventory.endpoints,
    retryAfterMs,
    billingEvidence,
  });
}

const discoveryObservationKeys = [
  "schemaVersion",
  "accountObservation",
  "searchAdmissionProof",
  "profileAdmissionProof",
  "contactObservation",
] as const;

/** Exact keys, with the employer-facts proof as the only optional addition. */
function discoveryObservationRecord(
  input: unknown,
): input is Readonly<
  Record<(typeof discoveryObservationKeys)[number], unknown>
> &
  Readonly<{ employerFactsAdmissionProof?: unknown }> {
  return (
    enrichmentRecord(input, discoveryObservationKeys) ||
    enrichmentRecord(input, [
      ...discoveryObservationKeys,
      "employerFactsAdmissionProof",
    ])
  );
}

export function parseCrustCapabilityDiscoveryObservation(
  input: unknown,
): CrustCapabilityDiscoveryObservation | null {
  if (!discoveryObservationRecord(input) || input.schemaVersion !== 1)
    return null;
  const employerFactsAdmissionProof =
    input.employerFactsAdmissionProof === undefined
      ? null
      : parseEmployerFactsAdmissionProof(input.employerFactsAdmissionProof);
  if (
    input.employerFactsAdmissionProof !== undefined &&
    employerFactsAdmissionProof === null
  )
    return null;
  const accountObservation = parseCrustAccountCapabilityObservation(
    input.accountObservation,
  );
  const searchAdmissionProof =
    input.searchAdmissionProof === null
      ? null
      : parseSourcingSearchAdmissionProof(input.searchAdmissionProof);
  const profileAdmissionProof =
    input.profileAdmissionProof === null
      ? null
      : parseSourcingProfileAdmissionProof(input.profileAdmissionProof);
  const contactObservation = parseEnrichmentDiscoveryObservation(
    input.contactObservation,
  );
  if (
    accountObservation === null ||
    contactObservation === null ||
    (input.searchAdmissionProof !== null && searchAdmissionProof === null) ||
    (input.profileAdmissionProof !== null && profileAdmissionProof === null) ||
    contactObservation.observedAt !== accountObservation.observedAt ||
    (searchAdmissionProof !== null &&
      searchAdmissionProof.observedAt !== accountObservation.observedAt) ||
    (profileAdmissionProof !== null &&
      profileAdmissionProof.observedAt !== accountObservation.observedAt)
  )
    return null;
  const inventory: CrustAccountCapabilityInventory = Object.freeze({
    apiVersion: accountObservation.apiVersion,
    tokenLimitRpm: accountObservation.tokenLimitRpm,
    endpoints: accountObservation.endpoints,
  });
  const expectedSearchProof =
    accountObservation.globalStatus === "connected"
      ? projectSourcingSearchAdmissionProof(
          inventory,
          accountObservation.creditsRemaining,
          accountObservation.observedAt,
        )
      : null;
  const expectedProfileProof =
    accountObservation.globalStatus === "connected"
      ? projectSourcingProfileAdmissionProof(
          inventory,
          accountObservation.creditsRemaining,
          accountObservation.observedAt,
        )
      : null;
  const contactAccess = projectContactEnrichmentAccountAccess(inventory);
  const expectedContactError =
    accountObservation.globalStatus === "connected"
      ? contactAccess === null
        ? ("provider_not_entitled" as const)
        : null
      : accountObservation.globalErrorCode;
  const expectedContactStatus =
    expectedContactError === null
      ? ("connected" as const)
      : expectedContactError === "provider_not_configured" ||
          expectedContactError === "provider_authentication_failed"
        ? ("disconnected" as const)
        : ("degraded" as const);
  const contactProof = contactObservation.admissionProof;
  const coherentContactProof =
    expectedContactError === null && contactAccess !== null
      ? contactProof !== null &&
        contactProof.observedAt === accountObservation.observedAt &&
        contactProof.expiresAt === accountObservation.expiresAt &&
        contactProof.creditsRemaining === accountObservation.creditsRemaining &&
        contactProof.effectiveRateLimitRpm ===
          contactAccess.effectiveRateLimitRpm &&
        contactProof.tokenLimitRpm === accountObservation.tokenLimitRpm
      : contactProof === null;
  const sameProjection = (left: unknown, right: unknown) =>
    JSON.stringify(left) === JSON.stringify(right);
  if (
    !sameProjection(searchAdmissionProof, expectedSearchProof) ||
    !sameProjection(profileAdmissionProof, expectedProfileProof) ||
    contactObservation.status !== expectedContactStatus ||
    contactObservation.errorCode !== expectedContactError ||
    contactObservation.creditsRemaining !==
      accountObservation.creditsRemaining ||
    contactObservation.retryAfterMs !== accountObservation.retryAfterMs ||
    !sameProjection(
      contactObservation.billingEvidence,
      accountObservation.billingEvidence,
    ) ||
    !sameProjection(contactObservation.observedAccess, contactAccess) ||
    !coherentContactProof
  )
    return null;
  if (
    employerFactsAdmissionProof !== null &&
    (accountObservation.globalStatus !== "connected" ||
      employerFactsAdmissionProof.observedAt !==
        accountObservation.observedAt ||
      employerFactsAdmissionProof.expiresAt !== accountObservation.expiresAt ||
      employerFactsAdmissionProof.creditsRemaining !==
        accountObservation.creditsRemaining ||
      employerFactsAdmissionProof.tokenLimitRpm !==
        accountObservation.tokenLimitRpm)
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    accountObservation,
    searchAdmissionProof,
    profileAdmissionProof,
    contactObservation,
    ...(employerFactsAdmissionProof === null
      ? {}
      : { employerFactsAdmissionProof }),
  });
}

/** One content-free settlement document carrying A proofs and B compatibility. */
export function projectCrustCapabilityDiscoveryObservation(
  input: unknown,
  observedAt: string,
): CrustCapabilityDiscoveryObservation | null {
  const accountObservation = projectCrustAccountCapabilityObservation(
    input,
    observedAt,
  );
  const contactObservation = projectContactEnrichmentDiscoveryObservation(
    input,
    observedAt,
  );
  if (accountObservation === null || contactObservation === null) return null;
  const discovery = parseCapabilityDiscovery(input);
  const employerFactsAdmissionProof =
    discovery?.outcome === "available" && discovery.companyAccess !== null
      ? projectEmployerFactsAdmissionProof(
          discovery.companyAccess,
          accountObservation,
        )
      : null;
  const inventory: CrustAccountCapabilityInventory = Object.freeze({
    apiVersion: accountObservation.apiVersion,
    tokenLimitRpm: accountObservation.tokenLimitRpm,
    endpoints: accountObservation.endpoints,
  });
  return parseCrustCapabilityDiscoveryObservation({
    schemaVersion: 1,
    accountObservation,
    searchAdmissionProof:
      accountObservation.globalStatus === "connected"
        ? projectSourcingSearchAdmissionProof(
            inventory,
            accountObservation.creditsRemaining,
            observedAt,
          )
        : null,
    profileAdmissionProof:
      accountObservation.globalStatus === "connected"
        ? projectSourcingProfileAdmissionProof(
            inventory,
            accountObservation.creditsRemaining,
            observedAt,
          )
        : null,
    contactObservation,
    ...(employerFactsAdmissionProof === null
      ? {}
      : { employerFactsAdmissionProof }),
  });
}
