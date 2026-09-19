import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import {
  sourcingRunNormalizedRowSchema,
  type SourcingRunNormalizedRow,
  type SourcingRunRowQuarantineReason,
} from "@provena/contracts";

/**
 * Turns one opaque Crustdata `/person/search` row into either an accepted,
 * allow-listed row or a quarantine reason -- and never anything else. This is
 * the one place unsolicited contact data (an email, a phone number a search
 * response should not carry) could leak in; `profileJson` is built field by
 * field from `crustProfessionalSearchProjectionV1`'s own paths, never a
 * passthrough of the raw envelope.
 *
 * Crustdata's nested employment/education entry shape is not independently
 * documented in this repository (the A4/A5 lane that once called this
 * endpoint was deleted); `employerName`/`title` and `{name}` below are this
 * normalizer's own reasonable reading of the field names the API commonly
 * returns, and `packages/integrations/test/fixtures/crust/sourcing-search-row.ts`
 * is written to match them. A live canary (F14) is the reviewed way to
 * confirm this reading against the real account; none is run by this change.
 */

const maxNameLength = 300;
const maxHeadlineLength = 500;
const maxTitleLength = 300;
const maxLocationLength = 300;
const maxProviderIdLength = 200;
const maxUrlLength = 2048;
const maxEmploymentEntries = 10;
const maxSchoolEntries = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function readUrl(value: unknown, maxLength: number): string | null {
  const candidate = readString(value, maxLength);
  if (candidate === null) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" ? candidate : null;
  } catch {
    return null;
  }
}

type EmploymentEntry = Readonly<{
  employerName: string | null;
  title: string | null;
}>;

function readEmploymentEntries(value: unknown): readonly EmploymentEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: EmploymentEntry[] = [];
  for (const raw of value.slice(0, maxEmploymentEntries)) {
    if (!isRecord(raw)) continue;
    entries.push({
      employerName: readString(raw.employer_name, maxNameLength),
      title: readString(raw.title, maxTitleLength),
    });
  }
  return Object.freeze(entries);
}

function readSchools(value: unknown): readonly Readonly<{ name: string }>[] {
  if (!Array.isArray(value)) return [];
  const schools: Readonly<{ name: string }>[] = [];
  for (const raw of value.slice(0, maxSchoolEntries)) {
    if (!isRecord(raw)) continue;
    const name = readString(raw.name, maxNameLength);
    if (name !== null) schools.push({ name });
  }
  return Object.freeze(schools);
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export type SourcingRunNormalizeRowResult =
  | Readonly<{ accepted: true; row: SourcingRunNormalizedRow }>
  | Readonly<{ accepted: false; reason: SourcingRunRowQuarantineReason }>;

export async function normalizeSourcingSearchRow(
  raw: unknown,
  providerRank: number,
): Promise<SourcingRunNormalizeRowResult> {
  if (!isRecord(raw)) return { accepted: false, reason: "invalid_row_shape" };

  const basicProfile = isRecord(raw.basic_profile) ? raw.basic_profile : {};
  const fullName = readString(basicProfile.name, maxNameLength);
  if (fullName === null) {
    return { accepted: false, reason: "invalid_row_shape" };
  }

  const providerPersonId = readString(
    raw.crustdata_person_id,
    maxProviderIdLength,
  );

  const socialHandles = isRecord(raw.social_handles) ? raw.social_handles : {};
  const professionalNetworkIdentifier = isRecord(
    socialHandles.professional_network_identifier,
  )
    ? socialHandles.professional_network_identifier
    : {};
  const rawProfileUrl = readString(
    professionalNetworkIdentifier.profile_url,
    maxUrlLength,
  );

  let linkedinUrl: string | null = null;
  if (rawProfileUrl !== null) {
    const normalized = normalizeSuppressionLinkedInUrl(rawProfileUrl);
    if (normalized.ok) {
      linkedinUrl = `https://www.${normalized.value.normalizedValue}`;
    }
  }

  if (providerPersonId === null && linkedinUrl === null) {
    return {
      accepted: false,
      reason: rawProfileUrl === null ? "missing_identity" : "invalid_identity",
    };
  }

  const professionalNetwork = isRecord(raw.professional_network)
    ? raw.professional_network
    : {};
  const experience = isRecord(raw.experience) ? raw.experience : {};
  const employmentDetails = isRecord(experience.employment_details)
    ? experience.employment_details
    : {};
  const education = isRecord(raw.education) ? raw.education : {};

  const currentEmployment = readEmploymentEntries(employmentDetails.current);
  const pastEmployment = readEmploymentEntries(employmentDetails.past);
  const schools = readSchools(education.schools);

  const headline = readString(basicProfile.headline, maxHeadlineLength);
  const currentTitle = readString(basicProfile.current_title, maxTitleLength);
  const currentCompanyName =
    currentEmployment.find((entry) => entry.employerName !== null)
      ?.employerName ?? null;
  const photoUrl = readUrl(
    professionalNetwork.profile_picture_permalink,
    maxUrlLength,
  );

  const profileJson = Object.freeze({
    schemaVersion: 1,
    fullName,
    headline,
    currentTitle,
    currentCompanyName,
    location: readString(basicProfile.location, maxLocationLength),
    photoUrl,
    linkedinUrl,
    currentEmployment,
    pastEmployment,
    schools,
  });

  const contentChecksum = await sha256Hex(JSON.stringify(profileJson));

  const candidate = {
    contentChecksum,
    currentCompanyName,
    currentTitle,
    firstName: null,
    fullName,
    headline,
    lastName: null,
    linkedinUrl,
    photoUrl,
    profileJson,
    providerPersonId,
    providerRank,
  };

  const parsed = sourcingRunNormalizedRowSchema.safeParse(candidate);
  if (!parsed.success) return { accepted: false, reason: "invalid_profile" };
  return { accepted: true, row: parsed.data };
}

export type SourcingRunNormalizeBatchResult = Readonly<{
  accepted: readonly SourcingRunNormalizedRow[];
  quarantinedCount: number;
}>;

/**
 * Normalizes a whole search response in provider order. `providerRank` is
 * the row's 1-based ordinal in that response -- gaps form wherever a row is
 * quarantined, since its ordinal is spent but never persisted. Dedupe is
 * first-wins within one receipt: a later row resolving to an identity
 * already accepted in this same response is quarantined, never merged.
 */
export async function normalizeSourcingSearchRows(
  rawRows: readonly unknown[],
): Promise<SourcingRunNormalizeBatchResult> {
  const accepted: SourcingRunNormalizedRow[] = [];
  const seenIdentities = new Set<string>();
  let quarantinedCount = 0;

  for (const [index, raw] of rawRows.entries()) {
    const result = await normalizeSourcingSearchRow(raw, index + 1);
    if (!result.accepted) {
      quarantinedCount += 1;
      continue;
    }
    const identityKey =
      result.row.providerPersonId !== null
        ? `provider:${result.row.providerPersonId}`
        : `linkedin:${result.row.linkedinUrl}`;
    if (seenIdentities.has(identityKey)) {
      quarantinedCount += 1;
      continue;
    }
    seenIdentities.add(identityKey);
    accepted.push(result.row);
  }

  return Object.freeze({ accepted: Object.freeze(accepted), quarantinedCount });
}
