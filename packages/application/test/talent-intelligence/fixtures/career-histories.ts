/**
 * Stored profiles of both providers, written the way the Sourcing normalizers write them and carrying every
 * kind of personal data the career facts must never copy. `projectCareerHistory` is the claim door's
 * projection in TypeScript: the same allowed keys, in the same shape, so a test can feed a stored profile
 * through the reader and the builder as the worker does.
 */

export const privateValues = Object.freeze([
  "PRIVATE_FULL_NAME",
  "PRIVATE_FIRST_NAME",
  "PRIVATE_HEADLINE",
  "PRIVATE_LOCATION",
  "private-linkedin-slug",
  "PRIVATE_PHOTO",
  "PRIVATE_SCHOOL",
  "PRIVATE_DEGREE",
  "PRIVATE_PROFILE_TEXT",
  "PRIVATE_EXA_PERSON",
  "PRIVATE_JOB_LOCATION",
]);

type PartialDate = Readonly<{
  precision: "day" | "month" | "year";
  value: string;
}>;

type CrustJob = Readonly<{
  companyId: number | null;
  employerDomain?: string | null;
  employerName: string | null;
  endDate: PartialDate | null;
  startDate: PartialDate | null;
  title: string | null;
}>;

type ExaJob = Readonly<{
  employerName: string | null;
  endDate: PartialDate | null;
  providerCompanyId: string | null;
  startDate: PartialDate | null;
  title: string | null;
}>;

export const month = (value: string): PartialDate => ({
  precision: "month",
  value,
});
export const day = (value: string): PartialDate => ({
  precision: "day",
  value,
});
export const year = (value: string): PartialDate => ({
  precision: "year",
  value,
});

const school = {
  degree: "PRIVATE_DEGREE",
  degreeTruncated: false,
  description: "PRIVATE_PROFILE_TEXT",
  descriptionTruncated: false,
  endDate: year("2012"),
  location: "PRIVATE_LOCATION",
  locationTruncated: false,
  name: "PRIVATE_SCHOOL",
  startDate: year("2008"),
};

function evidence(received: number, omitted = 0) {
  return {
    invalidWithinLimitCount: 0,
    omittedByLimitCount: omitted,
    receivedCount: received,
  };
}

export function crustJob(overrides: Partial<CrustJob> = {}): CrustJob {
  return {
    companyId: 1001,
    employerName: "Acme Career",
    endDate: null,
    startDate: null,
    title: "Software Engineer",
    ...overrides,
  };
}

export function exaJob(overrides: Partial<ExaJob> = {}): ExaJob {
  return {
    employerName: "Acme Career",
    endDate: null,
    providerCompanyId: "exa-a",
    startDate: null,
    title: "Software Engineer",
    ...overrides,
  };
}

const personal = {
  currentCompanyName: "Acme Career",
  currentTitle: "Staff Engineer",
  fullName: "PRIVATE_FULL_NAME",
  location: "PRIVATE_LOCATION",
};

/** A Crustdata v4 profile. `omittedPast` makes it a truncated history of 20 saved and that many dropped. */
export function crustV4Profile(input: {
  current: readonly CrustJob[];
  omittedPast?: number;
  past: readonly CrustJob[];
}) {
  const omitted = input.omittedPast ?? 0;
  return {
    collectionEvidence: {
      currentEmployment: evidence(input.current.length),
      employmentTruncated: omitted > 0,
      pastEmployment: evidence(input.past.length + omitted, omitted),
      schools: evidence(1),
    },
    ...personal,
    currentEmployment: input.current,
    headline: "PRIVATE_HEADLINE",
    linkedinUrl: "https://www.linkedin.com/in/private-linkedin-slug",
    pastEmployment: input.past,
    photoUrl: "https://example.test/PRIVATE_PHOTO.png",
    schemaVersion: 4 as const,
    schools: [school],
  };
}

function withoutDomain(job: CrustJob) {
  return {
    companyId: job.companyId,
    employerName: job.employerName,
    endDate: job.endDate,
    startDate: job.startDate,
    title: job.title,
  };
}

/** A Crustdata v3 profile: the same shape, no employer domain, no truncation flag. */
export function crustV3Profile(input: {
  current: readonly CrustJob[];
  past: readonly CrustJob[];
}) {
  return {
    collectionEvidence: {
      currentEmployment: evidence(input.current.length),
      pastEmployment: evidence(input.past.length),
      schools: evidence(1),
    },
    ...personal,
    currentEmployment: input.current.map(withoutDomain),
    headline: "PRIVATE_HEADLINE",
    linkedinUrl: "https://www.linkedin.com/in/private-linkedin-slug",
    pastEmployment: input.past.map(withoutDomain),
    photoUrl: "https://example.test/PRIVATE_PHOTO.png",
    schemaVersion: 3 as const,
    schools: [school],
  };
}

/** An Exa v5 profile. Every job carries a location and the profile carries its text. */
export function exaV5Profile(input: {
  current: readonly ExaJob[];
  past: readonly ExaJob[];
}) {
  const withLocation = (job: ExaJob) => ({
    ...job,
    location: "PRIVATE_JOB_LOCATION",
  });
  return {
    ...personal,
    currentEmployment: input.current.map(withLocation),
    exaPersonId: "PRIVATE_EXA_PERSON",
    firstName: "PRIVATE_FIRST_NAME",
    headline: "PRIVATE_HEADLINE",
    linkedinUrl: "https://www.linkedin.com/in/private-linkedin-slug",
    observedAt: "2026-11-01T00:00:00Z",
    pastEmployment: input.past.map(withLocation),
    profileText: "PRIVATE_PROFILE_TEXT about a career",
    schemaVersion: 5 as const,
    schools: [
      {
        degree: "PRIVATE_DEGREE",
        endYear: 2012,
        name: "PRIVATE_SCHOOL",
        startYear: 2008,
      },
    ],
  };
}

type Entry = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function projectDate(value: unknown) {
  return isRecord(value)
    ? { precision: text(value.precision), value: text(value.value) }
    : null;
}

function projectEntries(
  provider: "crust" | "exa",
  schemaVersion: number,
  list: unknown,
): readonly Entry[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(isRecord)
    .slice(0, 21)
    .map((entry) => ({
      employerDomain:
        provider === "crust" &&
        schemaVersion === 4 &&
        typeof entry.employerDomain === "string"
          ? entry.employerDomain
          : null,
      employerName: text(entry.employerName),
      endDate: projectDate(entry.endDate),
      providerCompanyId:
        provider === "crust"
          ? typeof entry.companyId === "number"
            ? String(entry.companyId)
            : null
          : text(entry.providerCompanyId),
      startDate: projectDate(entry.startDate),
      title: text(entry.title),
    }));
}

function count(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

/** What the claim door sends for a stored profile: the allowed keys of a job, and no more. */
export function projectCareerHistory(
  provider: "crust" | "exa",
  profile: Readonly<Record<string, unknown>>,
) {
  const schemaVersion = profile.schemaVersion as number;
  const collection = (name: string) =>
    isRecord(profile.collectionEvidence) &&
    isRecord(profile.collectionEvidence[name])
      ? profile.collectionEvidence[name]
      : {};
  const evidenceRecord =
    isRecord(profile.collectionEvidence) &&
    typeof profile.collectionEvidence.employmentTruncated === "boolean"
      ? profile.collectionEvidence.employmentTruncated
      : null;
  return {
    currentEmployment: projectEntries(
      provider,
      schemaVersion,
      profile.currentEmployment,
    ),
    evidence:
      provider === "crust"
        ? {
            currentOmittedByLimitCount: count(
              collection("currentEmployment").omittedByLimitCount,
            ),
            currentReceivedCount: count(
              collection("currentEmployment").receivedCount,
            ),
            employmentTruncated: evidenceRecord,
            pastOmittedByLimitCount: count(
              collection("pastEmployment").omittedByLimitCount,
            ),
            pastReceivedCount: count(
              collection("pastEmployment").receivedCount,
            ),
          }
        : null,
    pastEmployment: projectEntries(
      provider,
      schemaVersion,
      profile.pastEmployment,
    ),
    provider,
    schemaVersion,
  };
}
