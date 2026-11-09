import {
  findPersonalDataMatches,
  isEmployerIdentityDomain,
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
  sourcingRunRowQuarantineReasons,
} from "@provena/contracts";

import { sourcingProfileTextFromExaMarkdown } from "./sourcing-profile-text.ts";
import type {
  ExaPersonEducationEntry,
  ExaPersonWorkHistoryEntry,
  ExaSourcingRunSearchRow,
} from "./sourcing-run-search-port.ts";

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
 * `normalizeCompanyWebsiteDomain`, or null when absent, unusable, or a link
 * shortener or job board (`isEmployerIdentityDomain`). A junk website never
 * quarantines the row. Only the browser uses it, to draw the employer's
 * favicon; the model projection never reads it.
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

/** Control characters a stored document cannot carry (NUL is the one a
 * `::jsonb` cast refuses outright) and a surrogate with no partner, which
 * `JSON.stringify` writes as an escape Postgres rejects. Under the `u` flag a
 * complete pair is one code point, so the surrogate range matches only a lone
 * half. A refused cast would fail the whole persisted chunk, so neither may
 * reach a stored string. */
const unstorableTextPattern =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uD800-\uDFFF]/gu;

/** Cuts at the limit without leaving half of a surrogate pair. */
function cutAtLimit(value: string, maxLength: number): string {
  const sliced = value.slice(0, maxLength);
  return /[\uD800-\uDBFF]$/u.test(sliced) ? sliced.slice(0, -1) : sliced;
}

function readString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(unstorableTextPattern, "").trim();
  if (trimmed === "") return null;
  return trimmed.length > maxLength ? cutAtLimit(trimmed, maxLength) : trimmed;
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
  const sanitized = value.replace(unstorableTextPattern, "").trim();
  if (sanitized === "") {
    return Object.freeze({ truncated: false, value: null });
  }
  if (sanitized.length <= maxLength) {
    return Object.freeze({ truncated: false, value: sanitized });
  }
  return Object.freeze({
    truncated: true,
    value: cutAtLimit(sanitized, maxLength),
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
        employerDomain: readEmployerDomain(raw.company_website),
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

function readEmployerDomain(value: unknown): string | null {
  const domain = normalizeCompanyWebsiteDomain(value);
  return domain !== null && isEmployerIdentityDomain(domain) ? domain : null;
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

// -----------------------------------------------------------------------
// Exa people search rows (profile schema v5)
// -----------------------------------------------------------------------

type ExaEmploymentEntry = Readonly<{
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  location: string | null;
  providerCompanyId: string | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

type ExaSchoolEntry = Readonly<{
  degree: string | null;
  endYear: number | null;
  name: string;
  startYear: number | null;
}>;

const maxNameFieldLength = 150;
const maxEmploymentEntriesPerArray = maxEmploymentEntries;

function readExaEmployment(
  entry: ExaPersonWorkHistoryEntry,
): ExaEmploymentEntry {
  return Object.freeze({
    employerName: readString(entry.company?.name, maxNameLength),
    endDate: readMonthDate(entry.dates?.to),
    location: readString(entry.location, maxLocationLength),
    providerCompanyId: readString(entry.company?.id, maxProviderIdLength),
    startDate: readMonthDate(entry.dates?.from),
    title: readString(entry.title, maxTitleLength),
  });
}

/** A year Exa gives as text ("2014"); anything outside the schema's range is
 * absent rather than clamped. */
function readExaYear(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})/u.exec(value.trim());
  if (match === null) return null;
  const year = Number(match[1]);
  return year >= 1900 && year <= 2100 ? year : null;
}

function readExaSchool(entry: ExaPersonEducationEntry): ExaSchoolEntry | null {
  const name = readString(entry.institution?.name, maxNameLength);
  if (name === null) return null;
  return Object.freeze({
    degree: readBoundedSourceText(
      entry.degree,
      sourcingProfileMaximumDegreeLength,
    ).value,
    endYear: readExaYear(entry.dates?.to),
    name,
    startYear: readExaYear(entry.dates?.from),
  });
}

/** The latest-starting entry that is still ongoing, ties to the first listed;
 * an entry with no start date only wins when no other has one. */
function selectCurrentExaEntry(
  current: readonly ExaEmploymentEntry[],
): ExaEmploymentEntry | null {
  let selected: ExaEmploymentEntry | null = null;
  for (const entry of current) {
    if (selected === null) {
      selected = entry;
      continue;
    }
    if (entry.startDate === null) continue;
    if (
      selected.startDate === null ||
      entry.startDate.value > selected.startDate.value
    ) {
      selected = entry;
    }
  }
  return selected;
}

function readExaObservedAt(value: string | null): string | null {
  if (value === null) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * A person with no photo gets LinkedIn's shared silhouette from its static
 * host, which would stand in for the initials a card otherwise shows. Real
 * photos are served from another host.
 */
function readExaPhotoUrl(value: string | null): string | null {
  const photoUrl = readUrl(value, maxUrlLength);
  if (photoUrl === null) return null;
  return new URL(photoUrl).hostname === "static.licdn.com" ? null : photoUrl;
}

/** A single plain preamble line belongs to the named profile. Section bodies
 * and ambiguous preambles are not headlines. With no headline, the current
 * structured role supplies a display line; past roles never do. */
function readExaHeadline(
  markdown: string | null,
  fullName: string,
  currentTitle: string | null,
  currentCompanyName: string | null,
): string | null {
  const lines = (markdown ?? "")
    .trim()
    .split(/\r\n|\r|\n/u)
    .map((line) => line.trim());
  if (lines[0] === `# ${fullName}`) {
    const section = lines.findIndex(
      (line, index) => index > 0 && /^#{1,6}\s/u.test(line),
    );
    const preamble = section < 0 ? [] : lines.slice(1, section).filter(Boolean);
    const headline = preamble.length === 1 ? preamble[0] : undefined;
    if (
      headline &&
      headline.length <= maxHeadlineLength &&
      readString(headline, maxHeadlineLength) === headline &&
      !/[\[\]<>*`\u0000-\u001f]/u.test(headline) &&
      !/www\./iu.test(headline) &&
      findPersonalDataMatches(headline).length === 0
    )
      return headline;
  }
  if (currentTitle === null) return null;
  const combined =
    currentCompanyName === null
      ? currentTitle
      : `${currentTitle} at ${currentCompanyName}`;
  return combined.length <= maxHeadlineLength ? combined : currentTitle;
}

export async function normalizeExaSearchRow(
  raw: ExaSourcingRunSearchRow,
  providerRank: number,
): Promise<SourcingRunNormalizeRowResult> {
  const entity = raw.entity;
  if (entity === null) return { accepted: false, reason: "invalid_row_shape" };

  const exaPersonId = readString(entity.id, maxProviderIdLength);
  const rawProfileUrl = readString(raw.url, maxUrlLength);
  if (exaPersonId === null || rawProfileUrl === null) {
    return { accepted: false, reason: "missing_identity" };
  }

  // The persist door refuses a whole chunk on an Exa URL the shared
  // normaliser cannot read, so a row it rejects is quarantined here, with the
  // same function the suppression check keys on.
  const normalizedUrl = normalizeSuppressionLinkedInUrl(rawProfileUrl);
  if (!normalizedUrl.ok) {
    return { accepted: false, reason: "invalid_identity" };
  }
  const linkedinUrl = `https://www.${normalizedUrl.value.normalizedValue}`;

  const fullName = readString(entity.name, maxNameLength);
  if (fullName === null) {
    return { accepted: false, reason: "invalid_row_shape" };
  }

  // A stint whose dates record no end is the one still held; an entry with no
  // dates at all is a past one, since nothing says it is ongoing.
  const currentEmployment: ExaEmploymentEntry[] = [];
  const pastEmployment: ExaEmploymentEntry[] = [];
  for (const entry of entity.workHistory) {
    (entry.dates?.to === null ? currentEmployment : pastEmployment).push(
      readExaEmployment(entry),
    );
  }
  // Exa returns a whole entity and the v5 profile carries no collection
  // evidence, so a history that does not fit is refused rather than saved as
  // if it were complete: the evaluator reads v5 employment as complete.
  if (
    currentEmployment.length > maxEmploymentEntriesPerArray ||
    pastEmployment.length > maxEmploymentEntriesPerArray
  ) {
    return { accepted: false, reason: "invalid_profile" };
  }
  const schools = entity.educationHistory
    .map(readExaSchool)
    .filter((school): school is ExaSchoolEntry => school !== null)
    .slice(0, maxSchoolEntries);

  const selectedCurrent = selectCurrentExaEntry(currentEmployment);
  const currentTitle = selectedCurrent?.title ?? null;
  const currentCompanyName = selectedCurrent?.employerName ?? null;
  const headline = readExaHeadline(
    raw.text,
    fullName,
    currentTitle,
    currentCompanyName,
  );

  const names = resolveCandidateNames({
    firstName: readString(entity.firstName, maxNameFieldLength),
    fullName,
    lastName: readString(entity.lastName, maxNameFieldLength),
  });

  // The scrubbed About and Experience of the result's markdown, for the judge.
  // A result with no text, or in a form this does not recognise, has none: the
  // profile is complete without it and the row is never refused for it.
  const profileText = sourcingProfileTextFromExaMarkdown(raw.text, {
    firstName: names.firstName,
    fullName,
    lastName: names.lastName,
  });

  const photoUrl = readExaPhotoUrl(raw.image);

  const profileJson = Object.freeze({
    currentCompanyName,
    currentEmployment: Object.freeze(currentEmployment),
    currentTitle,
    exaPersonId,
    firstName: names.firstName,
    fullName,
    ...(headline === null ? {} : { headline }),
    linkedinUrl,
    location: readString(entity.location, maxLocationLength),
    observedAt: readExaObservedAt(raw.publishedDate),
    pastEmployment: Object.freeze(pastEmployment),
    ...(photoUrl === null ? {} : { photoUrl }),
    ...(profileText === null ? {} : { profileText }),
    schemaVersion: 5,
    schools: Object.freeze(schools),
  });

  const contentChecksum = await sha256Hex(JSON.stringify(profileJson));

  const candidate = {
    contentChecksum,
    currentCompanyName,
    currentTitle,
    firstName: names.firstName,
    fullName,
    headline,
    lastName: names.lastName,
    linkedinUrl,
    photoUrl,
    profileJson,
    providerPersonId: exaPersonId,
    providerRank,
  };

  const parsed = sourcingRunNormalizedRowSchema.safeParse(candidate);
  if (!parsed.success) return { accepted: false, reason: "invalid_profile" };
  return { accepted: true, row: parsed.data };
}

export type SourcingRunExaNormalizeBatchResult =
  SourcingRunNormalizeBatchResult &
    Readonly<{
      /** How many rows each reason quarantined: counts only, never a value
       * from the row. */
      quarantineCounts: Readonly<
        Record<SourcingRunRowQuarantineReason, number>
      >;
    }>;

/**
 * Normalizes one Exa query's rows in provider order, with the same rank,
 * first-wins dedupe and counting rules as `normalizeSourcingSearchRows`. A
 * later row sharing an earlier row's Exa person id or LinkedIn URL is a
 * duplicate; the same person on another query is a cross-page duplicate the
 * persist door counts.
 */
export async function normalizeExaSearchRows(
  rawRows: readonly ExaSourcingRunSearchRow[],
  options?: NormalizeSourcingSearchRowsOptions,
): Promise<SourcingRunExaNormalizeBatchResult> {
  const firstProviderRank = options?.firstProviderRank ?? 1;
  const accepted: SourcingRunNormalizedRow[] = [];
  const seenIdentities = new Set<string>();
  const counts = Object.fromEntries(
    sourcingRunRowQuarantineReasons.map((reason) => [reason, 0]),
  ) as Record<SourcingRunRowQuarantineReason, number>;

  for (const [index, raw] of rawRows.entries()) {
    const result = await normalizeExaSearchRow(raw, firstProviderRank + index);
    if (!result.accepted) {
      counts[result.reason] += 1;
      continue;
    }
    const keys = [
      `exa:${result.row.providerPersonId}`,
      `linkedin:${result.row.linkedinUrl}`,
    ];
    if (keys.some((key) => seenIdentities.has(key))) {
      counts.duplicate_identity += 1;
      continue;
    }
    for (const key of keys) seenIdentities.add(key);
    accepted.push(result.row);
  }

  const quarantinedCount = Object.values(counts).reduce(
    (total, count) => total + count,
    0,
  );
  return Object.freeze({
    accepted: Object.freeze(accepted),
    quarantineCounts: Object.freeze(counts),
    quarantinedCount,
  });
}
