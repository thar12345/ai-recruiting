import { describe, expect, it } from "vitest";

import {
  normalizeSourcingSearchRow,
  normalizeSourcingSearchRows,
} from "../src/sourcing-run-normalizer.ts";

function rawRow(overrides: Record<string, unknown> = {}): unknown {
  return {
    basic_profile: {
      name: "Jane Doe",
      headline: "Sales @ Ramp",
      current_title: "Founding Account Executive",
      location: "New York, NY",
    },
    crustdata_person_id: "crust-123",
    social_handles: {
      professional_network_identifier: {
        profile_url: "https://www.linkedin.com/in/jane-doe",
      },
    },
    professional_network: {
      profile_picture_permalink: "https://cdn.example.com/jane.jpg",
    },
    experience: {
      employment_details: {
        current: [
          {
            crustdata_company_id: 1001,
            end_date: null,
            name: "Ramp",
            start_date: "2022-03-01T00:00:00",
            title: "Founding AE",
          },
        ],
        past: [
          {
            crustdata_company_id: 1002,
            end_date: "2022-02-01T00:00:00",
            name: "Stripe",
            start_date: "2020-06-01T00:00:00",
            title: "SDR",
          },
        ],
      },
    },
    education: {
      schools: [{ end_year: 2018, school: "NYU", start_year: 2014 }],
    },
    contact: { personal_emails: [{ email: "jane@example.com" }] },
    ...overrides,
  };
}

describe("normalizeSourcingSearchRow", () => {
  it("accepts a well-formed row and strips unsolicited contact data", async () => {
    const result = await normalizeSourcingSearchRow(rawRow(), 1);
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.row.fullName).toBe("Jane Doe");
    expect(result.row.providerPersonId).toBe("crust-123");
    expect(result.row.linkedinUrl).toBe("https://www.linkedin.com/in/jane-doe");
    expect(result.row.currentCompanyName).toBe("Ramp");
    expect(result.row.providerRank).toBe(1);
    expect(JSON.stringify(result.row.profileJson)).not.toContain(
      "jane@example.com",
    );
    expect(JSON.stringify(result.row.profileJson)).not.toContain("contact");
  });

  it("reads job history at month precision and schools at year precision (schema v2)", async () => {
    const result = await normalizeSourcingSearchRow(rawRow(), 1);
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.schemaVersion).toBe(2);
    expect(profile.currentEmployment).toEqual([
      {
        companyId: 1001,
        employerName: "Ramp",
        endDate: null,
        startDate: { precision: "month", value: "2022-03" },
        title: "Founding AE",
      },
    ]);
    expect(profile.pastEmployment).toEqual([
      {
        companyId: 1002,
        employerName: "Stripe",
        endDate: { precision: "month", value: "2022-02" },
        startDate: { precision: "month", value: "2020-06" },
        title: "SDR",
      },
    ]);
    expect(profile.schools).toEqual([
      {
        endDate: { precision: "year", value: "2018" },
        name: "NYU",
        startDate: { precision: "year", value: "2014" },
      },
    ]);
  });

  it("reads an unparseable employment date as unknown rather than refusing the row", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        experience: {
          employment_details: {
            current: [
              {
                crustdata_company_id: 0,
                end_date: "not-a-date",
                name: "Ramp",
                start_date: null,
                title: "Founding AE",
              },
            ],
            past: [],
          },
        },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.currentEmployment).toEqual([
      {
        companyId: null,
        employerName: "Ramp",
        endDate: null,
        startDate: null,
        title: "Founding AE",
      },
    ]);
  });

  it("quarantines a row with no identity at all", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        crustdata_person_id: undefined,
        social_handles: {},
      }),
      2,
    );
    expect(result).toMatchObject({
      accepted: false,
      reason: "missing_identity",
    });
  });

  it("quarantines a row whose LinkedIn URL cannot be normalized and has no provider id", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        crustdata_person_id: undefined,
        social_handles: {
          professional_network_identifier: { profile_url: "not-a-url" },
        },
      }),
      3,
    );
    expect(result).toMatchObject({
      accepted: false,
      reason: "invalid_identity",
    });
  });

  it("quarantines a non-object row", async () => {
    const result = await normalizeSourcingSearchRow("not an object", 4);
    expect(result).toMatchObject({
      accepted: false,
      reason: "invalid_row_shape",
    });
  });

  it("quarantines a row missing a full name", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({ basic_profile: { headline: "no name here" } }),
      5,
    );
    expect(result).toMatchObject({
      accepted: false,
      reason: "invalid_row_shape",
    });
  });

  it("accepts a row with only a LinkedIn identity", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({ crustdata_person_id: undefined }),
      6,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.row.providerPersonId).toBeNull();
    expect(result.row.linkedinUrl).not.toBeNull();
  });

  it("produces the same checksum for the same profile content", async () => {
    const first = await normalizeSourcingSearchRow(rawRow(), 1);
    const second = await normalizeSourcingSearchRow(rawRow(), 99);
    expect(first.accepted && second.accepted).toBe(true);
    if (!first.accepted || !second.accepted) return;
    // providerRank differs, but the profile content is identical.
    expect(first.row.contentChecksum).toBe(second.row.contentChecksum);
  });
});

describe("normalizeSourcingSearchRows", () => {
  it("assigns 1-based provider ranks in input order, with gaps at quarantined rows", async () => {
    const rows = [
      rawRow({ crustdata_person_id: "a" }),
      "not an object",
      rawRow({ crustdata_person_id: "b" }),
    ];
    const result = await normalizeSourcingSearchRows(rows);
    expect(result.accepted).toHaveLength(2);
    expect(result.accepted.map((row) => row.providerRank)).toEqual([1, 3]);
    expect(result.quarantinedCount).toBe(1);
  });

  it("quarantines a later row that repeats an identity already accepted in this receipt", async () => {
    const rows = [
      rawRow({ crustdata_person_id: "dup" }),
      rawRow({ crustdata_person_id: "dup" }),
    ];
    const result = await normalizeSourcingSearchRows(rows);
    expect(result.accepted).toHaveLength(1);
    expect(result.quarantinedCount).toBe(1);
  });

  it("returns an empty accepted list for an empty response", async () => {
    const result = await normalizeSourcingSearchRows([]);
    expect(result.accepted).toHaveLength(0);
    expect(result.quarantinedCount).toBe(0);
  });
});
