import {
  normalizeCompanyWebsiteDomain,
  normalizeSuppressionLinkedInUrl,
  partialDateDayBounds,
  resolveCandidateNames,
} from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";
import {
  sourcingProfileMaximumDegreeLength,
  sourcingProfileMaximumDescriptionLength,
  sourcingProfileMaximumEducationLocationLength,
  sourcingProfileMaximumEmploymentEntries,
  sourcingProfileMaximumSchoolEntries,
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
 * F7 (PRO-257) confirmed the employment/education entry shape against the
 * real account through one bounded, owner-authorized probe (limit 1-3, see
 * the synthetic fixture `packages/integrations/test/fixtures/crust/sourcing-search-row.ts`,
 * which mirrors the confirmed key names with invented names): an employment
 * entry's company name is keyed `name`, never `employer_name` as F6's
 * original reading guessed (that guess is corrected here, since nothing had
 * read this field successfully before); its provider company id is
 * `crustdata_company_id`; `start_date`/`end_date` are ISO datetimes the
 * provider reports at month granularity (always the first of the month), so
 * they are read at `"month"` precision, never `"day"` -- the exact day is
 * never independently known. A school entry carries only `start_year`/
 * `end_year` integers, so it is read at `"year"` precision. Snapshot v3 adds
 * bounded school degree, description and `location.raw` source text where
 * returned, plus collection-loss evidence. Returned Search evidence does not
 * establish employment descriptions or field-of-study, so neither is read.
 * Schema v1/v2 remain read-compatible but are never written here.
 *
 * v4 (S1, PRO-300) widens each employment array's limit from 10 to 20
 * entries (`sourcingProfileMaximumEmploymentEntries`) and adds
 * `collectionEvidence.employmentTruncated`, a single flag the checklist
 * evaluator reads to mark a requirement `unverified` rather than `fail` when
 * an unread older stint could have decided it: true only when we know for
 * certain either employment array actually lost entries to the limit, null
 * when that evidence itself is unknown, never inferred from silence.
 *
 * Each v4 employment entry also carries `employerDomain`: the entry's
 * `company_website` reduced to a bare hostname by
 * `normalizeCompanyWebsiteDomain`, or null when absent or unusable. A junk
 * website never quarantines the row. Only the browser uses it, to draw the
 * employer's favicon; the model projection never reads it.
 */

const maxNameLength = 300;
const maxHeadlineLength = 500;
const maxTitleLength = 300;
const maxLocationLength = 300;
const maxProviderIdLength = 200;
const maxUrlLength = 2048;
const maxEmploymentEntries = sourcingProfileMaximumEmploymentEntries;
const maxSchoolEntries = sourcingProfileMaximumSchoolEntries;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

type BoundedSourceText = Readonly<{
  truncated: boolean;
  value: string | null;
}>;

function readBoundedSourceText(
  value: unknown,
  maxLength: number,
): BoundedSourceText {
  if (typeof value !== "string") {
    return Object.freeze({ truncated: false, value: null });
  }
  const sanitized = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu, "")
    .trim();
  if (sanitized === "") {
    return Object.freeze({ truncated: false, value: null });
  }
  if (sanitized.length <= maxLength) {
    return Object.freeze({ truncated: false, value: sanitized });
  }
  const sliced = sanitized.slice(0, maxLength);
  return Object.freeze({
    truncated: true,
    value: /[\uD800-\uDBFF]$/u.test(sliced) ? sliced.slice(0, -1) : sliced,
  });
}

function readUrl(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  // A URL cut at the bound is a dead link, not the provider's URL, so an
  // over-long value is absent evidence rather than a truncated string.
  if (trimmed === "" || trimmed.length > maxLength) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

type EmploymentEntry = Readonly<{
  companyId: number | null;
  employerDomain: string | null;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

type SchoolEntry = Readonly<{
  degree: string | null;
  degreeTruncated: boolean;
  description: string | null;
  descriptionTruncated: boolean;
  endDate: PartialCalendarDate | null;
  location: string | null;
  locationTruncated: boolean;
  name: string;
  startDate: PartialCalendarDate | null;
}>;

type CollectionEvidence = Readonly<{
  invalidWithinLimitCount: number | null;
  omittedByLimitCount: number | null;
  receivedCount: number | null;
}>;

type ParsedCollection<T> = Readonly<{
  entries: readonly T[];
  evidence: CollectionEvidence;
}>;

const unknownCollectionEvidence = Object.freeze({
  invalidWithinLimitCount: null,
  omittedByLimitCount: null,
  receivedCount: null,
});

function knownCollectionEvidence(
  receivedCount: number,
  invalidWithinLimitCount: number,
  limit: number,
): CollectionEvidence {
  return Object.freeze({
    invalidWithinLimitCount,
    omittedByLimitCount: Math.max(0, receivedCount - limit),
    receivedCount,
  });
}

/** `raw` is an ISO datetime Crustdata reports at month granularity (always
 * the first calendar day of the month) -- the `YYYY-MM` prefix is the most
 * precision this normalizer will claim to know. `partialDateDayBounds`
 * rejects an out-of-range month rather than trusting the regex alone. */
function readMonthDate(value: unknown): PartialCalendarDate | null {
  if (typeof value !== "string") return null;
  const match = /^([1-9]\d{3})-(\d{2})/u.exec(value);
  if (match === null) return null;
  const candidate: PartialCalendarDate = Object.freeze({
    precision: "month" as const,
    value: `${match[1]}-${match[2]}`,
  });
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

/** A school entry carries only a bare `start_year`/`end_year` integer. */
function readYearDate(value: unknown): PartialCalendarDate | null {
  const year =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/u.test(value)
        ? Number(value)
        : null;
  if (year === null || !Number.isSafeInteger(year)) return null;
  const candidate: PartialCalendarDate = Object.freeze({
    precision: "year" as const,
    value: String(year),
  });
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

function readCompanyId(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

function readEmploymentEntries(
  value: unknown,
): ParsedCollection<EmploymentEntry> {
  if (!Array.isArray(value)) {
    return Object.freeze({
      entries: Object.freeze([]),
      evidence: unknownCollectionEvidence,
    });
  }
  const entries: EmploymentEntry[] = [];
  let invalidWithinLimitCount = 0;
  for (const raw of value.slice(0, maxEmploymentEntries)) {
    if (!isRecord(raw)) {
      invalidWithinLimitCount += 1;
      continue;
    }
    entries.push(
      Object.freeze({
        companyId: readCompanyId(raw.crustdata_company_id),
        employerDomain: normalizeCompanyWebsiteDomain(raw.company_website),
        employerName: readString(raw.name, maxNameLength),
        endDate: readMonthDate(raw.end_date),
        startDate: readMonthDate(raw.start_date),
        title: readString(raw.title, maxTitleLength),
      }),
    );
  }
  return Object.freeze({
    entries: Object.freeze(entries),
    evidence: knownCollectionEvidence(
      value.length,
      invalidWithinLimitCount,
      maxEmploymentEntries,
    ),
  });
}

function readSchools(value: unknown): ParsedCollection<SchoolEntry> {
  if (!Array.isArray(value)) {
    return Object.freeze({
      entries: Object.freeze([]),
      evidence: unknownCollectionEvidence,
    });
  }
  const schools: SchoolEntry[] = [];
  let invalidWithinLimitCount = 0;
  for (const raw of value.slice(0, maxSchoolEntries)) {
    if (!isRecord(raw)) {
      invalidWithinLimitCount += 1;
      continue;
    }
    const name = readString(raw.school, maxNameLength);
    if (name === null) {
      invalidWithinLimitCount += 1;
      continue;
    }
    const degree = readBoundedSourceText(
      raw.degree,
      sourcingProfileMaximumDegreeLength,
    );
    const description = readBoundedSourceText(
      raw.description,
      sourcingProfileMaximumDescriptionLength,
    );
    const rawLocation = isRecord(raw.location) ? raw.location.raw : null;
    const location = readBoundedSourceText(
      rawLocation,
      sourcingProfileMaximumEducationLocationLength,
    );
    schools.push(
      Object.freeze({
        degree: degree.value,
        degreeTruncated: degree.truncated,
        description: description.value,
        descriptionTruncated: description.truncated,
        endDate: readYearDate(raw.end_year),
        location: location.value,
        locationTruncated: location.truncated,
        name,
        startDate: readYearDate(raw.start_year),
      }),
    );
  }
  return Object.freeze({
    entries: Object.freeze(schools),
    evidence: knownCollectionEvidence(
      value.length,
      invalidWithinLimitCount,
      maxSchoolEntries,
    ),
  });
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
    currentEmployment.entries.find((entry) => entry.employerName !== null)
      ?.employerName ?? null;
  // The durable field identity is `professional_network.profile_picture_permalink`,
  // but Search answers on the wire under `basic_profile` (the request alias in
  // `search-field-aliases.ts`; observed 2026-10-05, with no `professional_network`
  // object at all). Read the wire path first and keep the identity path as a
  // fallback for any response that still carries it.
  const photoUrl =
    readUrl(basicProfile.profile_picture_permalink, maxUrlLength) ??
    readUrl(professionalNetwork.profile_picture_permalink, maxUrlLength);

  // S1 (PRO-300): true only when we know for certain either employment array
  // actually lost entries to the (now 20-wide) collection limit; null when
  // that evidence itself is unknown, since a missing `omittedByLimitCount`
  // must not be read as "nothing was lost".
  const employmentTruncated =
    currentEmployment.evidence.omittedByLimitCount === null ||
    pastEmployment.evidence.omittedByLimitCount === null
      ? null
      : currentEmployment.evidence.omittedByLimitCount > 0 ||
        pastEmployment.evidence.omittedByLimitCount > 0;

  const profileJson = Object.freeze({
    schemaVersion: 4,
    fullName,
    headline,
    currentTitle,
    currentCompanyName,
    location: readString(basicProfile.location, maxLocationLength),
    photoUrl,
    linkedinUrl,
    currentEmployment: currentEmployment.entries,
    pastEmployment: pastEmployment.entries,
    schools: schools.entries,
    collectionEvidence: Object.freeze({
      currentEmployment: currentEmployment.evidence,
      employmentTruncated,
      pastEmployment: pastEmployment.evidence,
      schools: schools.evidence,
    }),
  });

  const contentChecksum = await sha256Hex(JSON.stringify(profileJson));

  const candidate = {
    contentChecksum,
    currentCompanyName,
    currentTitle,
    ...resolveCandidateNames({ fullName }),
    fullName,
    headline,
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

export type NormalizeSourcingSearchRowsOptions = Readonly<{
  /** S2 (PRO-301): a scan page's rows continue the run-wide provider-rank
   * sequence rather than restarting at 1, so `(ordinal - 1) * pageSize + 1`
   * keeps every page's ranks disjoint before `persist_sourcing_run_chunk`'s
   * own `(sourcing_run_id, provider_rank)` uniqueness ever sees them.
   * Defaults to 1, F6's original single-batch behaviour. */
  firstProviderRank?: number;
}>;

/**
 * Normalizes a whole search response in provider order. `providerRank` is
 * the row's 1-based ordinal in that response (offset by `firstProviderRank`
 * for a scan page) -- gaps form wherever a row is quarantined, since its
 * ordinal is spent but never persisted. Dedupe is first-wins within one
 * receipt: a later row resolving to an identity already accepted in this
 * same response is quarantined, never merged. Cross-page duplicates (the
 * same person on two pages of one run) are not caught here -- they are a
 * database-level, run-wide concern `persist_sourcing_run_chunk` owns.
 */
export async function normalizeSourcingSearchRows(
  rawRows: readonly unknown[],
  options?: NormalizeSourcingSearchRowsOptions,
): Promise<SourcingRunNormalizeBatchResult> {
  const firstProviderRank = options?.firstProviderRank ?? 1;
  const accepted: SourcingRunNormalizedRow[] = [];
  const seenIdentities = new Set<string>();
  let quarantinedCount = 0;

  for (const [index, raw] of rawRows.entries()) {
    const result = await normalizeSourcingSearchRow(
      raw,
      firstProviderRank + index,
    );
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
