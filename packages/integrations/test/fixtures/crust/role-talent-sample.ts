/**
 * Synthetic answers of Crustdata's `POST /person/search` for a role study: the three fields the study asks
 * for (the current and past jobs and the normalised title), with every key, name and company id invented.
 * Nothing here is a captured provider response. The envelope (`profiles`, `total_count`) is the one the
 * transport parses. Documented and synthetic, written 2026-11-30.
 *
 * What these do not prove: the wire shape of an employment entry's `seniority_level` and `function_category`
 * and of `basic_profile.normalized_title` was never recorded for this projection (the search filters name
 * the first two; the third is read only when `confident` is `true`). A real answer can differ in a key, and
 * the adapter then reads a null, so a study counts fewer people and never a wrong one. One authorised call,
 * made while the talent intelligence gate is off, would settle it.
 *
 * Rows carry keys the study never asks for (a name, a provider id, a profile link, a headline) on purpose:
 * the adapter must drop them, and its tests prove none reaches the outcome.
 */

export const roleTalentSampleCanary = Object.freeze({
  fullName: "Dana Syntheticperson",
  headline: "Account Executive at Alpha Works",
  linkedInUrl: "https://www.linkedin.com/in/synthetic-person",
  personId: "crust-synthetic-person-1",
});

type Job = Readonly<{
  id?: number | null;
  name?: string | null;
  title?: string | null;
  start?: string | null;
  end?: string | null;
  seniority?: string | null;
  fn?: string | null;
}>;

function entry(job: Job) {
  return {
    company_website: "https://synthetic-employer.example",
    crustdata_company_id: job.id ?? null,
    end_date: job.end ?? null,
    function_category: job.fn ?? "Sales",
    name: job.name ?? null,
    seniority_level: job.seniority ?? "Senior",
    start_date: job.start ?? null,
    title: job.title ?? "Account Executive",
    years_at_company_raw: 2,
  };
}

function row(
  current: readonly Job[],
  past: readonly Job[],
  normalizedTitle: unknown = {
    confident: true,
    department: "Sales",
    matched_title: "Account Executive",
    similarity: 0.97,
  },
  extra: Readonly<Record<string, unknown>> = {},
) {
  return {
    basic_profile: { normalized_title: normalizedTitle },
    experience: {
      employment_details: {
        current: current.map(entry),
        past: past.map(entry),
      },
    },
    ...extra,
  };
}

export const syntheticRoleTalentSampleRows = Object.freeze([
  row(
    [
      {
        id: 9_003_001,
        name: "Alpha Works",
        start: "2024-03-01T00:00:00",
        title: "Account Executive",
      },
    ],
    [
      {
        end: "2022-01-01T00:00:00",
        id: 9_004_001,
        name: "Gamma Systems",
        start: "2020-01-01T00:00:00",
        title: "Sales Representative",
      },
      {
        end: "2019-12-01T00:00:00",
        id: null,
        name: "Epsilon Labs",
        start: "2018-06-01T00:00:00",
        title: "Sales Representative",
      },
    ],
  ),
  row(
    [
      {
        id: 9_003_002,
        name: "Beta Cloud",
        start: "2023-09-01T00:00:00",
        title: "Senior Account Executive",
      },
    ],
    [
      {
        end: "2023-08-01T00:00:00",
        id: 9_004_001,
        name: "Gamma Systems",
        start: "2021-02-01T00:00:00",
        title: "Account Executive",
      },
    ],
    { confident: false, matched_title: "Sales Executive" },
  ),
  row(
    [
      {
        id: 9_003_003,
        name: "Delta Robotics",
        start: "2025-01-01T00:00:00",
        title: "Account Executive",
      },
    ],
    [
      {
        end: "2024-12-01T00:00:00",
        id: 9_003_003,
        name: "Delta Robotics",
        start: "2022-05-01T00:00:00",
        title: "Business Development Representative",
      },
      {
        end: "2022-04-01T00:00:00",
        id: 9_004_002,
        name: "Zeta Metrics",
        start: "2019-03-01T00:00:00",
        title: "Sales Representative",
      },
    ],
  ),
  row(
    [
      {
        fn: "Engineering",
        id: 9_003_001,
        name: "Alpha Works",
        start: "2022-02-01T00:00:00",
        title: "Staff Engineer",
      },
    ],
    [],
    null,
  ),
  row(
    [
      {
        id: 9_003_002,
        name: "Beta Cloud",
        start: "2020-10-01T00:00:00",
        title: "Account Executive",
      },
    ],
    [
      {
        end: "2020-09-01T00:00:00",
        id: 9_004_002,
        name: "Zeta Metrics",
        start: "2018-01-01T00:00:00",
        title: "Sales Representative",
      },
    ],
  ),
]);

export function syntheticRoleTalentSampleFull() {
  return { profiles: [...syntheticRoleTalentSampleRows], total_count: 4200 };
}

export function syntheticRoleTalentSampleShort() {
  return {
    profiles: syntheticRoleTalentSampleRows.slice(0, 2),
    total_count: 2,
  };
}

export function syntheticRoleTalentSampleEmpty() {
  return { profiles: [], total_count: 0 };
}

export function syntheticRoleTalentSampleWithoutTotal() {
  return { profiles: syntheticRoleTalentSampleRows.slice(0, 3) };
}

export function syntheticRoleTalentSampleMalformed() {
  return { profiles: "not a list" };
}

/** A row that is not an object, between two that are. */
export function syntheticRoleTalentSampleNonObjectRow() {
  return {
    profiles: [
      syntheticRoleTalentSampleRows[0],
      "not a profile",
      null,
      syntheticRoleTalentSampleRows[1],
    ],
    total_count: 4,
  };
}

/** Rows that carry what the study never asks for and must never keep. */
export function syntheticRoleTalentSampleCanary() {
  const extra = {
    basic_profile: {
      headline: roleTalentSampleCanary.headline,
      name: roleTalentSampleCanary.fullName,
      normalized_title: {
        confident: true,
        matched_title: "Account Executive",
      },
    },
    crustdata_person_id: roleTalentSampleCanary.personId,
    social_handles: {
      professional_network_identifier: {
        profile_url: roleTalentSampleCanary.linkedInUrl,
      },
    },
  };
  return {
    profiles: syntheticRoleTalentSampleRows.slice(0, 2).map((profile) => ({
      ...profile,
      ...extra,
    })),
    remarks: [
      {
        code: "synthetic",
        message: roleTalentSampleCanary.fullName,
      },
    ],
    total_count: 2,
  };
}
