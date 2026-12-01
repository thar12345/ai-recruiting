/**
 * Synthetic answers of Crustdata's `POST /person/enrich` for one LinkedIn URL, at the `profile` projection
 * the search stores: the person's own object has the keys of one `/person/search` row
 * (`sourcing-search-row.ts`). The names, company ids and URLs are invented, and nothing here is a captured
 * provider response. The envelope (`matched_on`, `match_status`, `matches`, `confidence_score`,
 * `person_data`) is the one the adapter's parser reads.
 *
 * What these do not prove: the live wire shape of `person_data` was never recorded for this endpoint, so a
 * real answer can differ from the search row in a key the normaliser then refuses (the refresh is then
 * recorded `payload_refused` and charged). One authorised call, made while the talent intelligence gate is
 * off, would settle it; until then these only prove the adapter and the normaliser agree with each other.
 */

export const syntheticProfileRefreshUrl =
  "https://www.linkedin.com/in/provena-synthetic-refresh";

type Employer = Readonly<{
  domain: string | null;
  id: number;
  name: string;
  start: string;
  end?: string;
}>;

const origin: Employer = Object.freeze({
  domain: "http://www.origin-labs.example",
  id: 9_002_001,
  name: "Origin Labs",
  start: "2022-03-01T00:00:00",
});
const target: Employer = Object.freeze({
  domain: "https://target-works.example",
  id: 9_002_002,
  name: "Target Works",
  start: "2026-08-01T00:00:00",
});

function entry(employer: Employer, title: string) {
  return {
    company_website: employer.domain,
    crustdata_company_id: employer.id,
    end_date: employer.end ?? null,
    name: employer.name,
    start_date: employer.start,
    title,
  };
}

function personData(
  current: readonly ReturnType<typeof entry>[],
  past: readonly ReturnType<typeof entry>[],
  title: string,
) {
  return {
    basic_profile: {
      current_title: title,
      headline: `${title} @ ${current[0]?.name ?? "nowhere"}`,
      location: "Austin, TX",
      name: "Synthetic Refresh Person",
    },
    crustdata_person_id: "crust-synthetic-refresh-1",
    experience: { employment_details: { current, past } },
    social_handles: {
      professional_network_identifier: {
        profile_url: syntheticProfileRefreshUrl,
      },
    },
  };
}

function envelope(person: unknown, matchStatus = "matched") {
  return [
    {
      match_status: matchStatus,
      match_type: "professional_network_profile_url",
      matched_on: syntheticProfileRefreshUrl,
      matches:
        person === null ? [] : [{ confidence_score: 1, person_data: person }],
    },
  ];
}

/** What a stored profile looks like before: one current job at the origin employer. */
export const syntheticStoredPersonData = () =>
  personData([entry(origin, "Engineer")], [], "Engineer");

/** The same employer, a new title. */
export const syntheticPersonProfileRefreshChanged = () =>
  envelope(personData([entry(origin, "Staff Engineer")], [], "Staff Engineer"));

/** Identical to the stored profile. */
export const syntheticPersonProfileRefreshUnchanged = () =>
  envelope(syntheticStoredPersonData());

/** A new current employer starting 2026-08, the old one now past. */
export const syntheticPersonProfileRefreshMoved = () =>
  envelope(
    personData(
      [entry(target, "Principal Engineer")],
      [entry({ ...origin, end: "2026-07-01T00:00:00" }, "Engineer")],
      "Principal Engineer",
    ),
  );

/** Crustdata has no profile for the URL. */
export const syntheticPersonProfileRefreshNotFound = () =>
  envelope(null, "not_found");

/** Crustdata redacted the profile. */
export const syntheticPersonProfileRefreshRedacted = () =>
  envelope(null, "redacted");

/** Names that must never reach a mapped outcome beyond the person's own object. */
export const profileRefreshPrivateSentinels = Object.freeze([
  "Synthetic Refresh Person",
  "provena-synthetic-refresh",
  "Origin Labs",
  "Target Works",
]);
