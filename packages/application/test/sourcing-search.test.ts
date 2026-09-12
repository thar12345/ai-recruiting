import { describe, expect, it, vi } from "vitest";
import { sourcingProfessionalSearchProjectionV1 } from "@provena/contracts";

import {
  executeSourcingSearch,
  authorizeSourcingSearchReplacement,
  normalizeProfessionalSearchProfile,
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchOutcome,
  type ProfessionalSearchPort,
  type ProfessionalSearchRequest,
  type SourcingSearchStore,
  type SourcingSearchReplacementStore,
} from "../src/sourcing-search.ts";

const ids = {
  run: "00000000-0000-4000-8000-000000000001",
  job: "00000000-0000-4000-8000-000000000002",
  attempt: "00000000-0000-4000-8000-000000000003",
  permit: "00000000-0000-4000-8000-000000000004",
};
const command = {
  sourcingRunId: ids.run,
  expectedGeneration: 1,
  routeOrdinal: 0,
  correlationId: "synthetic-correlation",
};
const request: ProfessionalSearchRequest = {
  filters: {
    op: "and" as const,
    conditions: [
      {
        op: "and" as const,
        conditions: [
          {
            field: "basic_profile.headline" as const,
            type: "(.)" as const,
            value: "engineer",
          },
        ],
      },
    ],
  },
  fields: [...sourcingProfessionalSearchProjectionV1],
  limit: 300,
  sorts: [{ field: "crustdata_person_id" as const, order: "asc" as const }],
};
const fence = {
  runId: ids.run,
  jobRunId: ids.job,
  attemptId: ids.attempt,
  permitId: ids.permit,
  expectedGeneration: 1,
  claimToken: "synthetic_claim_token_1234",
  routeOrdinal: 0,
};
const reserved = {
  outcome: "reserved" as const,
  attemptNumber: 1,
  fence,
  leaseExpiresAt: "2026-09-08T14:01:00.000Z",
  maxCreditsMilli: 9_000,
  request,
  requestHash: "a".repeat(64),
};
const accepted: ProfessionalSearchOutcome = {
  outcome: "accepted",
  dispatched: true,
  value: {
    profiles: [{ crustdata_person_id: 42 }],
    totalCount: 1,
    nextCursor: "private-next-cursor",
    cursorState: "more_available",
    responseBytes: 412,
    responseChecksum: "b".repeat(64),
  },
  metadata: {
    creditsUsedMilli: 3_000,
    privateRequestId: "private-provider-request",
    rateRemaining: 9,
    retryAfterMs: null,
  },
};

function fixture() {
  const reserve = vi
    .fn<SourcingSearchStore["reserveSourcingSearchAttempt"]>()
    .mockResolvedValue(reserved);
  const mark = vi
    .fn<SourcingSearchStore["markSourcingSearchAttemptCalling"]>()
    .mockResolvedValue({ outcome: "calling" });
  const settle = vi
    .fn<SourcingSearchStore["settleSourcingSearchAttempt"]>()
    .mockResolvedValue({
      outcome: "receipt_stored",
      acceptedCount: 1,
      quarantinedCount: 0,
    });
  const search = vi
    .fn<ProfessionalSearchPort["search"]>()
    .mockResolvedValue(accepted);
  const store: SourcingSearchStore = {
    reserveSourcingSearchAttempt: reserve,
    markSourcingSearchAttemptCalling: mark,
    settleSourcingSearchAttempt: settle,
  };
  const provider: ProfessionalSearchPort = { provider: "crust", search };
  return {
    reserve,
    mark,
    settle,
    search,
    run: () =>
      executeSourcingSearch({ store, provider }, command, {
        now: () => new Date("2026-09-08T14:00:00.000Z"),
      }),
  };
}

describe("ranked Search retrieval fit", () => {
  const rankedRequest: ProfessionalSearchRequest = {
    fields: [...sourcingProfessionalSearchProjectionV1, "fit"],
    filters: request.filters,
    limit: 100,
    mode: "exact",
    search: { mode: "hybrid", query: "Backend engineer distributed systems" },
  };

  function settledProfiles(
    searchRequest: ProfessionalSearchRequest,
    profiles: readonly unknown[],
  ) {
    const f = fixture();
    f.reserve.mockResolvedValue({ ...reserved, request: searchRequest });
    const acceptedOutcome = accepted as Extract<
      ProfessionalSearchOutcome,
      { outcome: "accepted" }
    >;
    f.search.mockResolvedValue({
      ...acceptedOutcome,
      value: {
        ...acceptedOutcome.value,
        profiles: [...profiles],
        totalCount: 14_070,
      },
    });
    return f.run().then(() => {
      const settled = f.settle.mock.calls[0]?.[0].result;
      if (settled?.outcome !== "accepted")
        throw new Error("Expected an accepted settlement");
      return settled.value.profiles;
    });
  }

  it("keeps the provider's reviewed tier beside each ranked row", async () => {
    const profiles = await settledProfiles(rankedRequest, [
      { crustdata_person_id: 42, fit: "strong" },
      { crustdata_person_id: 43, fit: "unreviewed-tier" },
      { crustdata_person_id: 44 },
    ]);
    expect(profiles.map((profile) => profile.retrievalFit)).toEqual([
      "strong",
      null,
      null,
    ]);
    // The tier is retrieval evidence beside the snapshot, never inside it.
    expect(
      JSON.stringify(profiles.map((profile) => profile.record)),
    ).not.toMatch(/strong|fit/u);
  });

  it("adds no retrieval key to an indexed Search row", async () => {
    const profiles = await settledProfiles(request, [
      { crustdata_person_id: 42, fit: "strong" },
    ]);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).not.toHaveProperty("retrievalFit");
  });
});

describe("executeSourcingSearch", () => {
  it("fences one call and sends the private receipt only to atomic settlement", async () => {
    const f = fixture();
    const result = await f.run();
    expect(f.reserve).toHaveBeenCalledExactlyOnceWith(command);
    expect(f.mark).toHaveBeenCalledExactlyOnceWith({
      fence,
      correlationId: command.correlationId,
    });
    expect(f.search).toHaveBeenCalledExactlyOnceWith(request, {
      correlationId: command.correlationId,
      deadline: new Date("2026-09-08T14:00:30.000Z"),
    });
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0]?.[0]).toMatchObject({
      fence,
      correlationId: command.correlationId,
      result: {
        outcome: "accepted",
        dispatched: true,
        metadata: accepted.metadata,
        value: {
          schemaVersion: 1,
          apiVersion: "2025-11-01",
          responseBytes: 412,
          returnedCount: 1,
          quarantines: [],
        },
      },
    });
    expect(f.settle.mock.calls[0]?.[0].result).not.toHaveProperty(
      "value.profiles.0.crustdata_person_id",
    );
    expect(result).toEqual({
      outcome: "receipt_stored",
      acceptedCount: 1,
      quarantinedCount: 0,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /private-provider-request|private-next-cursor|profiles|requestHash|responseChecksum/,
    );
  });

  it("never re-dispatches an already-calling attempt after a crash window", async () => {
    const f = fixture();
    f.mark.mockResolvedValue({ outcome: "already_calling" });
    expect(await f.run()).toEqual({ outcome: "reconciliation_required" });
    expect(f.search).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("settles a pre-dispatch deadline failure without marking or fetching", async () => {
    const f = fixture();
    f.reserve.mockResolvedValue({
      ...reserved,
      leaseExpiresAt: "2026-09-08T14:00:30.000Z",
    });
    await f.run();
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
    expect(f.settle.mock.calls[0]?.[0].result).toEqual({
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: {
        creditsUsedMilli: null,
        privateRequestId: null,
        rateRemaining: null,
        retryAfterMs: null,
      },
    });
  });

  it("turns a thrown possible call into one ambiguous settlement and never retries", async () => {
    const f = fixture();
    f.search.mockRejectedValue(new Error("raw provider secret"));
    const result = await f.run();
    expect(f.search).toHaveBeenCalledTimes(1);
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0]?.[0].result).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      dispatched: true,
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("settles a provider-declared pre-dispatch failure after the calling fence", async () => {
    const f = fixture();
    f.search.mockResolvedValue({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: {
        creditsUsedMilli: null,
        privateRequestId: null,
        rateRemaining: null,
        retryAfterMs: null,
      },
    });
    f.settle.mockResolvedValue({ outcome: "failed_before_dispatch" });

    await expect(f.run()).resolves.toEqual({
      outcome: "failed_before_dispatch",
    });
    expect(f.mark).toHaveBeenCalledTimes(1);
    expect(f.search).toHaveBeenCalledTimes(1);
    expect(f.settle).toHaveBeenCalledExactlyOnceWith({
      fence,
      correlationId: command.correlationId,
      result: {
        outcome: "failed",
        errorCode: "provider_not_configured",
        dispatched: false,
        metadata: {
          creditsUsedMilli: null,
          privateRequestId: null,
          rateRemaining: null,
          retryAfterMs: null,
        },
      },
    });
  });

  it("rejects malformed commands and misassociated reservations before dispatch", async () => {
    const f = fixture();
    expect(
      await executeSourcingSearch(
        {
          store: {
            reserveSourcingSearchAttempt: f.reserve,
            markSourcingSearchAttemptCalling: f.mark,
            settleSourcingSearchAttempt: f.settle,
          },
          provider: { provider: "crust", search: f.search },
        },
        { ...command, expectedGeneration: Number.NaN },
        { now: () => new Date("2026-09-08T14:00:00.000Z") },
      ),
    ).toEqual({ outcome: "unavailable" });
    expect(f.reserve).not.toHaveBeenCalled();
  });
});

describe("authorizeSourcingSearchReplacement", () => {
  it("normalizes a bounded Member reason and never accepts caller-priced replacement fields", async () => {
    const authorize = vi
      .fn<
        SourcingSearchReplacementStore["authorizeSourcingSearchReplacement"]
      >()
      .mockResolvedValue({
        outcome: "authorized",
        sourcingRunId: ids.run,
        authorizationId: "00000000-0000-4000-8000-000000000009",
        maximumCreditsMilli: 9_000,
      });
    const input = {
      actorAuthUserId: "00000000-0000-4000-8000-000000000005",
      actorMemberId: "00000000-0000-4000-8000-000000000006",
      sourcingRunId: ids.run,
      expectedGeneration: 1,
      predecessorAttemptId: ids.attempt,
      reason: "  Provider timed out; approve one\n replacement.  ",
      idempotencyKey: "00000000-0000-4000-8000-000000000007",
      correlationId: "00000000-0000-4000-8000-000000000008",
    };
    await expect(
      authorizeSourcingSearchReplacement(
        { authorizeSourcingSearchReplacement: authorize },
        input,
      ),
    ).resolves.toMatchObject({ outcome: "authorized" });
    expect(authorize).toHaveBeenCalledExactlyOnceWith({
      ...input,
      reason: "Provider timed out; approve one replacement.",
    });
    expect(authorize.mock.calls[0]?.[0]).not.toHaveProperty(
      "maximumCreditsMilli",
    );
  });

  it("rejects malformed identity, reason and unexpected browser price before the store", async () => {
    const authorize =
      vi.fn<
        SourcingSearchReplacementStore["authorizeSourcingSearchReplacement"]
      >();
    const base = {
      actorAuthUserId: "00000000-0000-4000-8000-000000000005",
      actorMemberId: "00000000-0000-4000-8000-000000000006",
      sourcingRunId: ids.run,
      expectedGeneration: 1,
      predecessorAttemptId: ids.attempt,
      reason: "Approve one replacement",
      idempotencyKey: "00000000-0000-4000-8000-000000000007",
      correlationId: "00000000-0000-4000-8000-000000000008",
    };
    await expect(
      authorizeSourcingSearchReplacement(
        { authorizeSourcingSearchReplacement: authorize },
        { ...base, maximumCreditsMilli: 1 } as never,
      ),
    ).resolves.toEqual({ outcome: "invalid_input" });
    await expect(
      authorizeSourcingSearchReplacement(
        { authorizeSourcingSearchReplacement: authorize },
        { ...base, reason: "\u0000" },
      ),
    ).resolves.toEqual({ outcome: "invalid_input" });
    expect(authorize).not.toHaveBeenCalled();
  });
});

const professional = {
  crustdata_person_id: 42,
  basic_profile: {
    name: "  Dr. Ada Lovelace  ",
    headline: "Computing pioneer",
    location: { raw: "London, UK", city: "London", country: "United Kingdom" },
  },
  professional_network: {
    profile_picture_permalink: "https://images.example.test/ada.jpg",
  },
  social_handles: {
    professional_network_identifier: {
      profile_url: "https://uk.linkedin.com/in/Ada-Lovelace/?trk=private",
    },
  },
  experience: {
    employment_details: {
      current: [
        {
          position_id: "position-1",
          crustdata_company_id: 7,
          name: "Analytical Engines",
          title: "Principal Engineer",
          start_date: "2024-01",
          is_primary: true,
          company_industries: ["Research"],
        },
      ],
      past: [
        { name: "Royal Society", title: "Researcher", start_date: "1842" },
      ],
    },
  },
  education: { schools: [{ school: "Self-taught", degree: "Mathematics" }] },
  email: "must-not-survive@example.test",
  phone_numbers: ["+15555550123"],
  contact_data: { personal_email: "also-private@example.test" },
};

describe("professional Search normalization", () => {
  // Synthetic rows shaped like the observed V1/V2 Search output: timestamped
  // dates, zero sentinels, blank strings, bare employer domains, nested
  // location objects, float tenure and the additive V2 facts.
  function observedSearchRow(ordinal: number) {
    return {
      crustdata_person_id: 9_000_000 + ordinal,
      basic_profile: {
        name: `Synthetic Search Person ${ordinal}`,
        headline:
          ordinal % 7 === 0
            ? ""
            : `Software engineer building systems ${ordinal}`,
        current_title: "Senior Software Engineer",
        normalized_title:
          ordinal % 4 === 0
            ? null
            : {
                department: "Engineering",
                matched_title: "Software Engineer",
                sub_department: ordinal % 6 === 0 ? "" : "Software Development",
              },
        location: {
          raw: "New York, New York, United States",
          city: "New York",
          state: "New York",
          country: "United States",
          continent: "North America",
        },
        profile_picture_permalink:
          ordinal % 5 === 0
            ? null
            : `https://images.example.test/${ordinal}.jpg`,
      },
      metadata: { updated_at: "2026-08-30T12:34:56Z" },
      profile_ranking: ordinal % 3 === 0 ? null : 1_000 + ordinal * 0.5,
      social_handles: {
        professional_network_identifier: {
          profile_url: `https://www.linkedin.com/in/synthetic-search-${ordinal}`,
        },
      },
      experience: {
        employment_details: {
          current: [
            {
              position_id: 10_000 + ordinal,
              crustdata_company_id: 500 + ordinal,
              name: "Synthetic Systems",
              title: "Senior Software Engineer",
              start_date: "2023-04-01T00:00:00",
              end_date: null,
              professional_network_id: "12345",
              company_website: "synthetic.example.test",
              company_profile_picture_permalink: "",
              company_industries: ["Software Development", ""],
              company_type: "Privately Held",
              company_headcount_latest: 240,
              company_headcount_range: "201-500",
              company_status: "active",
              seniority_level: "Senior",
              function_category: "Engineering",
              years_at_company_raw: 3,
              employment_type: "Full-time",
              is_default: true,
              location: { raw: "New York, NY" },
            },
          ],
          past: [
            {
              position_id: 0,
              crustdata_company_id: 0,
              name: "Former Synthetic",
              title: "Software Engineer",
              start_date: "2019-06",
              end_date: "2023-03-31T00:00:00Z",
              company_website: "",
              company_headcount_latest: null,
              company_status: "deleted",
              seniority_level: null,
              years_at_company_raw: 3.75,
              is_default: false,
              location: "Brooklyn, NY",
            },
          ],
        },
      },
      education: {
        schools: [
          {
            school: "Synthetic University",
            degree: "Bachelor of Science",
            field_of_study: null,
            description: "",
            start_year: 2012,
            end_year: 0,
            institute_logo_permalink: null,
          },
        ],
      },
    };
  }

  it.each([1, 2] as const)(
    "never quarantines a whole valid observed Search response as schema %i",
    async (profileSchemaVersion) => {
      const rows = Array.from({ length: 100 }, (_, ordinal) =>
        observedSearchRow(ordinal),
      );
      const result = await normalizeProfessionalSearchReceiptRows(rows, {
        observedAt: "2026-09-11T12:00:00.000Z",
        profileSchemaVersion,
      });
      expect(result.quarantined).toEqual([]);
      expect(result.accepted).toHaveLength(100);
      expect(
        new Set(
          result.accepted.map((row) => row.record.snapshot.schemaVersion),
        ),
      ).toEqual(new Set([profileSchemaVersion]));
    },
  );

  it("keeps version-1 snapshots byte-identical when V2 facts are present", async () => {
    const observed = observedSearchRow(1);
    const withoutAdditiveFacts = structuredClone(observed) as Record<
      string,
      unknown
    >;
    delete withoutAdditiveFacts.metadata;
    delete withoutAdditiveFacts.profile_ranking;
    const input = { inputOrdinal: 0, observedAt: "2026-09-11T12:00:00.000Z" };
    const [left, right] = await Promise.all([
      normalizeProfessionalSearchProfile(observed, input),
      normalizeProfessionalSearchProfile(withoutAdditiveFacts, input),
    ]);
    expect(left.ok && right.ok).toBe(true);
    if (!left.ok || !right.ok) return;
    expect(left.value.record.contentChecksum).toBe(
      right.value.record.contentChecksum,
    );
    expect(left.value.record.snapshot).not.toHaveProperty("profileRanking");
  });

  it("reads V2 facts through the alias manifest", async () => {
    const result = await normalizeProfessionalSearchProfile(
      observedSearchRow(1),
      {
        inputOrdinal: 0,
        observedAt: "2026-09-11T12:00:00.000Z",
        profileSchemaVersion: 2,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.record.snapshot.schemaVersion !== 2) return;
    const snapshot = result.value.record.snapshot;
    expect(snapshot).toMatchObject({
      normalizedTitle: { availability: "present", value: "Software Engineer" },
      profileRanking: { availability: "present", value: 1000.5 },
      profileUpdatedAt: {
        sourceFieldId: "basic_profile.profile_updated_at",
        value: { precision: "day", value: "2026-08-30" },
      },
    });
    expect(snapshot.currentEmployment[0]).toMatchObject({
      companyHeadcountRange: { value: "201-500" },
      companyStatus: { value: "active" },
      employmentType: { value: "Full-time" },
      functionCategory: { value: "Engineering" },
      isDefault: { value: true },
      location: { value: "New York, NY" },
      seniorityLevel: { value: "Senior" },
      yearsAtCompanyRaw: {
        sourceFieldId: "employment.current.0.years_at_company_raw",
        value: 3,
      },
    });
    expect(snapshot.pastEmployment[0]).toMatchObject({
      companyStatus: { value: "deleted" },
      location: { value: "Brooklyn, NY" },
      seniorityLevel: { availability: "absent", value: null },
      yearsAtCompanyRaw: { value: 3.75 },
    });
  });

  it("records an unfamiliar V2 wire type as one unsupported field, not a bad row", async () => {
    const row = observedSearchRow(2);
    Object.assign(row, {
      metadata: { updated_at: 1_725_000_000 },
      profile_ranking: "high",
    });
    Object.assign(row.experience.employment_details.current[0]!, {
      is_default: "yes",
      location: { raw: 42 },
      seniority_level: ["Senior"],
      years_at_company_raw: -1,
    });
    const result = await normalizeProfessionalSearchReceiptRows([row], {
      observedAt: "2026-09-11T12:00:00.000Z",
      profileSchemaVersion: 2,
    });
    expect(result.quarantined).toEqual([]);
    const snapshot = result.accepted[0]?.record.snapshot;
    expect(snapshot?.schemaVersion).toBe(2);
    if (snapshot?.schemaVersion !== 2) return;
    expect(snapshot.profileUpdatedAt.availability).toBe("unsupported");
    expect(snapshot.profileRanking.availability).toBe("unsupported");
    expect(snapshot.currentEmployment[0]).toMatchObject({
      isDefault: { availability: "unsupported" },
      location: { availability: "unsupported" },
      seniorityLevel: { availability: "unsupported" },
      yearsAtCompanyRaw: { availability: "unsupported" },
    });
  });

  it("reads the live object-shaped normalized title and an omitted ranking", async () => {
    // Shapes observed by the 2026-09-11 live V2 canary; values are synthetic.
    const shapes = [
      {
        title: { department: "Engineering", matched_title: "Staff Engineer" },
        expected: { availability: "present", value: "Staff Engineer" },
      },
      {
        title: { department: "Engineering" },
        expected: { availability: "absent", value: null },
      },
      {
        title: { matched_title: 42 },
        expected: { availability: "unsupported", value: null },
      },
    ] as const;
    for (const shape of shapes) {
      const row = observedSearchRow(5);
      delete (row as { profile_ranking?: unknown }).profile_ranking;
      row.basic_profile.normalized_title = shape.title as never;
      const result = await normalizeProfessionalSearchReceiptRows([row], {
        observedAt: "2026-09-11T12:00:00.000Z",
        profileSchemaVersion: 2,
      });
      expect(result.quarantined).toEqual([]);
      const snapshot = result.accepted[0]?.record.snapshot;
      expect(snapshot?.schemaVersion).toBe(2);
      if (snapshot?.schemaVersion !== 2) return;
      expect(snapshot.normalizedTitle).toMatchObject({
        ...shape.expected,
        sourceFieldId: "basic_profile.normalized_title",
      });
      expect(snapshot.profileRanking.availability).toBe("absent");
    }
  });

  it("normalizes the observed Search wire types without losing professional evidence", async () => {
    // Shapes observed on 2026-09-10; all identities and content are synthetic.
    const row = {
      crustdata_person_id: 42,
      basic_profile: {
        name: "Synthetic Engineer",
        headline: "Software engineer",
        current_title: "Senior Software Engineer",
        location: {
          raw: "Toronto, Canada",
          city: "",
          state: " ",
          country: "Canada",
        },
        profile_picture_permalink: "https://images.example.test/person.jpg",
      },
      social_handles: professional.social_handles,
      experience: {
        employment_details: {
          current: [
            {
              position_id: 123,
              crustdata_company_id: 7,
              name: "Synthetic Systems",
              title: "Senior Software Engineer",
              start_date: "2024-02-01T00:00:00",
              end_date: null,
              professional_network_id: "company-7",
              company_website: "http://example.test/careers?source=company",
              company_profile_picture_permalink: "",
              company_industries: ["Software"],
              company_type: "",
              company_headcount_latest: 200,
              is_default: true,
            },
          ],
          past: [
            {
              position_id: 456,
              crustdata_company_id: 0,
              name: "Synthetic Former Employer",
              title: "Engineer",
              start_date: "2020-03-01T00:00:00",
              end_date: "2024-01-31T00:00:00",
              professional_network_id: "",
              company_website: "",
              company_profile_picture_permalink: "",
              company_headcount_latest: 0,
            },
          ],
        },
      },
      education: {
        schools: [
          {
            school: "Synthetic University",
            degree: "Computer Science",
            description: "",
            start_year: 2016,
            end_year: 2020,
            institute_logo_permalink: null,
          },
        ],
      },
    };
    const result = await normalizeProfessionalSearchProfile(row, {
      inputOrdinal: 0,
      observedAt: "2026-09-10T20:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const snapshot = result.value.record.snapshot;
    expect(snapshot.location.city).toMatchObject({
      availability: "absent",
      value: null,
    });
    expect(snapshot.location.region).toMatchObject({
      availability: "absent",
      value: null,
    });
    expect(snapshot.currentEmployment[0]).toMatchObject({
      positionId: { availability: "present", value: "123" },
      companyProfessionalNetworkId: { value: "company-7" },
      companyWebsite: { value: "http://example.test/careers?source=company" },
      companyLogoUrl: { availability: "absent", value: null },
      companyType: { availability: "absent", value: null },
      startDate: { value: { precision: "day", value: "2024-02-01" } },
      endDate: { availability: "absent", value: null },
      isPrimary: { availability: "absent", value: null },
    });
    expect(snapshot.pastEmployment[0]).toMatchObject({
      companyProviderId: { availability: "absent", value: null },
      companyHeadcount: { value: 0 },
      endDate: { value: { precision: "day", value: "2024-01-31" } },
    });
    expect(snapshot.education[0]).toMatchObject({
      description: { availability: "absent", value: null },
      startDate: { value: { precision: "year", value: "2016" } },
      endDate: { value: { precision: "year", value: "2020" } },
    });
  });

  it("preserves valid evidence beside blank optional Search sentinels", async () => {
    const row = structuredClone(professional);
    Object.assign(row.experience.employment_details.current[0]!, {
      position_id: 0,
      company_industries: ["", "Software", "  "],
      company_website: "www.example.test/careers",
    });
    const result = await normalizeProfessionalSearchProfile(row, {
      inputOrdinal: 0,
      observedAt: "2026-09-10T20:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.snapshot.currentEmployment[0]).toMatchObject({
      positionId: { availability: "absent", value: null },
      industries: { availability: "present", value: ["Software"] },
      companyWebsite: { value: "https://www.example.test/careers" },
    });
  });

  it.each([
    { position_id: 123 },
    { position_id: 0 },
    { company_industries: ["", "  ", "Software"] },
    { company_website: "www.example.test/careers" },
    { start_date: "2024-02-01T00:00:00" },
    { start_date: "2024-02-01T00:00:00.000Z" },
    { start_date: "2024-02-01T00:00:00+00:00" },
    { company_website: "http://example.test" },
    { company_website: "", company_profile_picture_permalink: "" },
    { company_type: "  ", description: "" },
    { crustdata_company_id: 0 },
    { description: "Built systems.\nLed delivery.\tSupported customers." },
  ])(
    "accepts each observed wire-format variation independently %#",
    async (fields) => {
      const row = structuredClone(professional);
      Object.assign(row.experience.employment_details.current[0]!, fields);
      const result = await normalizeProfessionalSearchProfile(row, {
        inputOrdinal: 0,
        observedAt: "2026-09-10T20:00:00.000Z",
      });
      expect(result.ok).toBe(true);
    },
  );

  it.each([
    { company_website: "javascript:alert(1)" },
    { company_website: "example.test@attacker.test" },
    { company_industries: [null] },
    { company_industries: ["bad\u0000control"] },
    { company_website: "https://user:password@example.test" },
    {
      company_profile_picture_permalink: "http://images.example.test/photo.jpg",
    },
    { company_type: { unexpected: "object" } },
    { position_id: -1 },
    { position_id: 1.5 },
    { position_id: Number.MAX_SAFE_INTEGER + 1 },
    { crustdata_company_id: -1 },
    { start_date: "2024-02-30T00:00:00" },
    { start_date: "2024-02-01T25:00:00" },
    { description: "invalid\u0000control" },
  ])(
    "quarantines unsafe or malformed values without dropping good siblings %#",
    async (fields) => {
      const row = structuredClone(professional);
      Object.assign(row.experience.employment_details.current[0]!, fields);
      const result = await normalizeProfessionalSearchReceiptRows(
        [row, professional],
        {
          observedAt: "2026-09-10T20:00:00.000Z",
        },
      );
      expect(result.accepted.map((profile) => profile.inputOrdinal)).toEqual([
        1,
      ]);
      expect(result.quarantined).toMatchObject([
        { inputOrdinal: 0, reason: "invalid_professional_profile" },
      ]);
      expect(JSON.stringify(result.quarantined)).not.toMatch(
        /password|unexpected|control|example\.test/,
      );
    },
  );

  it("keeps Person identity strict when company zero sentinels are supported", async () => {
    const result = await normalizeProfessionalSearchProfile(
      { ...professional, crustdata_person_id: 0 },
      {
        inputOrdinal: 0,
        observedAt: "2026-09-10T20:00:00.000Z",
      },
    );
    expect(result).toMatchObject({
      ok: false,
      quarantine: { reason: "invalid_identity" },
    });
  });

  it.each([
    {
      basicPhoto: "https://images.example.test/current.jpg",
      legacyPhoto: undefined,
      expected: "https://images.example.test/current.jpg",
    },
    {
      basicPhoto: undefined,
      legacyPhoto: "https://images.example.test/legacy.jpg",
      expected: "https://images.example.test/legacy.jpg",
    },
    {
      basicPhoto: "https://images.example.test/current.jpg",
      legacyPhoto: "https://images.example.test/legacy.jpg",
      expected: "https://images.example.test/current.jpg",
    },
    { basicPhoto: undefined, legacyPhoto: undefined, expected: null },
  ])(
    "reads the Search photo alias and preserves older receipts %#",
    async ({ basicPhoto, legacyPhoto, expected }) => {
      const result = await normalizeProfessionalSearchProfile(
        {
          ...professional,
          basic_profile: {
            ...professional.basic_profile,
            profile_picture_permalink: basicPhoto,
          },
          professional_network: { profile_picture_permalink: legacyPhoto },
        },
        { inputOrdinal: 0, observedAt: "2026-09-08T14:00:00.000Z" },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.record.snapshot.photoUrl).toMatchObject({
        value: expected,
        sourceFieldId: "professional_network.profile_picture_permalink",
        availability: expected === null ? "absent" : "present",
      });
    },
  );

  it("preserves rich professional evidence and full name without fabricating parts or contacts", async () => {
    const result = await normalizeProfessionalSearchProfile(professional, {
      inputOrdinal: 0,
      observedAt: "2026-09-08T14:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.snapshot.fullName).toMatchObject({
      availability: "present",
      value: "Dr. Ada Lovelace",
    });
    expect(result.value.record.snapshot.firstName.availability).toBe(
      "not_requested",
    );
    expect(result.value.record.snapshot.lastName.availability).toBe(
      "not_requested",
    );
    expect(
      result.value.record.snapshot.currentEmployment[0]?.companyName.value,
    ).toBe("Analytical Engines");
    expect(result.value.record.snapshot.pastEmployment[0]?.title.value).toBe(
      "Researcher",
    );
    expect(result.value.record.snapshot.education[0]?.school.value).toBe(
      "Self-taught",
    );
    expect(result.value.identity.professionalNetworkProfileUrl).toBe(
      "https://www.linkedin.com/in/ada-lovelace",
    );
    expect(result.value.record.contentChecksum).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(result.value)).not.toMatch(
      /must-not-survive|also-private|phone_numbers|contact_data|personal_email/,
    );
  });

  it("retains the projected top-level current title when employment detail omits it", async () => {
    const profile = {
      ...structuredClone(professional),
      basic_profile: {
        ...structuredClone(professional.basic_profile),
        current_title: "  Staff Engineer  ",
      },
      experience: {
        employment_details: {
          ...structuredClone(professional.experience.employment_details),
          current: [
            {
              ...structuredClone(
                professional.experience.employment_details.current[0],
              ),
              title: undefined,
            },
          ],
        },
      },
    };
    const result = await normalizeProfessionalSearchProfile(profile, {
      inputOrdinal: 0,
      observedAt: "2026-09-08T14:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.snapshot.currentEmployment[0]?.title).toEqual({
      availability: "present",
      sourceFieldId: "basic_profile.current_title",
      truncation: null,
      value: "Staff Engineer",
    });
  });

  it("creates one evidence row when only the projected current title is present", async () => {
    const profile = {
      ...structuredClone(professional),
      basic_profile: {
        ...structuredClone(professional.basic_profile),
        current_title: "Engineering Manager",
      },
      experience: {
        employment_details: {
          ...structuredClone(professional.experience.employment_details),
          current: [],
        },
      },
    };
    const result = await normalizeProfessionalSearchProfile(profile, {
      inputOrdinal: 0,
      observedAt: "2026-09-08T14:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.snapshot.currentEmployment).toHaveLength(1);
    expect(
      result.value.record.snapshot.currentEmployment[0]?.title,
    ).toMatchObject({
      availability: "present",
      sourceFieldId: "basic_profile.current_title",
      value: "Engineering Manager",
    });
    expect(
      result.value.record.snapshot.collectionEvidence.currentEmployment,
    ).toEqual({ originalCount: 1, retainedCount: 1, truncated: false });
  });

  it("is deterministic and lets valid rows survive malformed, duplicate and conflicting rows", async () => {
    const duplicate = structuredClone(professional);
    const conflict = structuredClone(professional);
    conflict.crustdata_person_id = 99;
    const mixed = await normalizeProfessionalSearchReceiptRows(
      [null, professional, duplicate, { crustdata_person_id: 77 }, conflict],
      { observedAt: "2026-09-08T14:00:00.000Z", startingOrdinal: 10 },
    );
    expect(mixed.accepted.map((row) => row.inputOrdinal)).toEqual([13]);
    expect(
      mixed.quarantined.map((row) => [row.inputOrdinal, row.reason]),
    ).toEqual([
      [10, "invalid_row_shape"],
      [11, "identity_conflict"],
      [12, "identity_conflict"],
      [14, "identity_conflict"],
    ]);
    expect(JSON.stringify(mixed.quarantined)).not.toMatch(
      /Ada|linkedin|email|phone/,
    );
    const again = await normalizeProfessionalSearchProfile(professional, {
      inputOrdinal: 0,
      observedAt: "2026-09-08T14:00:00.000Z",
    });
    const first = await normalizeProfessionalSearchProfile(professional, {
      inputOrdinal: 0,
      observedAt: "2026-09-08T14:00:00.000Z",
    });
    expect(again.ok && first.ok && again.value.record.contentChecksum).toBe(
      first.ok ? first.value.record.contentChecksum : "",
    );
  });

  it("retains one deterministic row and quarantines an exact duplicate", async () => {
    const result = await normalizeProfessionalSearchReceiptRows(
      [professional, structuredClone(professional)],
      { observedAt: "2026-09-08T14:00:00.000Z" },
    );
    expect(result.accepted.map((row) => row.inputOrdinal)).toEqual([0]);
    expect(result.quarantined).toEqual([
      {
        inputOrdinal: 1,
        reason: "duplicate_identity",
        evidence: expect.objectContaining({ valueKind: "object" }),
      },
    ]);
  });
});
