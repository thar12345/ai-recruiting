import { describe, expect, it } from "vitest";

import { toModelPreviewSample } from "../src/sourcing-profile-projection.ts";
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
      profile_picture_permalink: "https://cdn.example.com/jane.jpg",
    },
    crustdata_person_id: "crust-123",
    social_handles: {
      professional_network_identifier: {
        profile_url: "https://www.linkedin.com/in/jane-doe",
      },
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
      schools: [
        {
          degree: "Bachelor of Science",
          description: "Built robots\nLed the engineering society",
          end_year: 2018,
          location: { raw: "New York, NY" },
          school: "NYU",
          start_year: 2014,
        },
      ],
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
    expect(result.row.firstName).toBe("Jane");
    expect(result.row.lastName).toBe("Doe");
    expect(result.row.providerPersonId).toBe("crust-123");
    expect(result.row.linkedinUrl).toBe("https://www.linkedin.com/in/jane-doe");
    expect(result.row.currentCompanyName).toBe("Ramp");
    expect(result.row.providerRank).toBe(1);
    expect(JSON.stringify(result.row.profileJson)).not.toContain(
      "jane@example.com",
    );
    expect(JSON.stringify(result.row.profileJson)).not.toContain("contact");
  });

  it("writes v4 with dated job history and documentation-backed school details", async () => {
    const result = await normalizeSourcingSearchRow(rawRow(), 1);
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.schemaVersion).toBe(4);
    expect(profile.currentEmployment).toEqual([
      {
        companyId: 1001,
        employerDomain: null,
        employerName: "Ramp",
        endDate: null,
        startDate: { precision: "month", value: "2022-03" },
        title: "Founding AE",
      },
    ]);
    expect(profile.pastEmployment).toEqual([
      {
        companyId: 1002,
        employerDomain: null,
        employerName: "Stripe",
        endDate: { precision: "month", value: "2022-02" },
        startDate: { precision: "month", value: "2020-06" },
        title: "SDR",
      },
    ]);
    expect(profile.schools).toEqual([
      {
        degree: "Bachelor of Science",
        degreeTruncated: false,
        description: "Built robots\nLed the engineering society",
        descriptionTruncated: false,
        endDate: { precision: "year", value: "2018" },
        location: "New York, NY",
        locationTruncated: false,
        name: "NYU",
        startDate: { precision: "year", value: "2014" },
      },
    ]);
    expect(profile.collectionEvidence).toEqual({
      currentEmployment: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 1,
      },
      employmentTruncated: false,
      pastEmployment: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 1,
      },
      schools: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 1,
      },
    });
  });

  it("marks employmentTruncated true when either employment array actually lost entries to the (now 20-wide) limit", async () => {
    const overflowing = Array.from({ length: 25 }, (_, index) => ({
      crustdata_company_id: 2000 + index,
      end_date: "2021-01-01T00:00:00",
      name: `Company ${String(index)}`,
      start_date: "2020-01-01T00:00:00",
      title: "Engineer",
    }));
    const result = await normalizeSourcingSearchRow(
      rawRow({
        experience: {
          employment_details: { current: [], past: overflowing },
        },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.currentEmployment).toHaveLength(0);
    expect(profile.pastEmployment).toHaveLength(20);
    const evidence = profile.collectionEvidence as Record<string, unknown>;
    expect(evidence.employmentTruncated).toBe(true);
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
        employerDomain: null,
        employerName: "Ramp",
        endDate: null,
        startDate: null,
        title: "Founding AE",
      },
    ]);
  });

  it("keeps each employer's website as a bare domain and reads junk as unknown", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        experience: {
          employment_details: {
            current: [
              {
                company_website: "http://www.ramp.com",
                crustdata_company_id: 1001,
                name: "Ramp",
                title: "Founding AE",
              },
            ],
            past: [
              {
                company_website: "http://localhost:3000",
                name: "Stripe",
                title: "SDR",
              },
              { company_website: { url: "stripe.com" }, name: "Plaid" },
              { company_website: "javascript:alert(1)", name: "Brex" },
              { company_website: "https://bit.ly/3xyz", name: "Shortened" },
              { company_website: "careers.linkedin.com", name: "Job Board" },
              { company_website: "https://linkedin.com", name: "LinkedIn" },
            ],
          },
        },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    const domains = (entries: unknown) =>
      (entries as readonly Record<string, unknown>[]).map(
        (entry) => entry.employerDomain,
      );
    expect(domains(profile.currentEmployment)).toEqual(["ramp.com"]);
    expect(domains(profile.pastEmployment)).toEqual([
      null,
      null,
      null,
      null,
      null,
      "linkedin.com",
    ]);
    expect(JSON.stringify(profile)).not.toContain("company_website");
    const modelInput = JSON.stringify(toModelPreviewSample(profile));
    expect(modelInput).not.toContain("employerDomain");
    expect(modelInput).not.toContain("ramp.com");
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

  it("bounds source text, preserves newlines and Unicode, and records truncation", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        education: {
          schools: [
            {
              degree: `${"D".repeat(299)}🙂tail`,
              description: `${"Line one\n"}${"x".repeat(4_100)}\u0000`,
              location: { raw: `${"L".repeat(300)}extra` },
              school: "Unicode University",
            },
          ],
        },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    const school = (profile.schools as Record<string, unknown>[])[0]!;
    expect((school.degree as string).endsWith("\ud83d")).toBe(false);
    expect((school.degree as string).length).toBeLessThanOrEqual(300);
    expect(school.degreeTruncated).toBe(true);
    expect(school.description).toContain("Line one\n");
    expect(school.description).not.toContain("\u0000");
    expect((school.description as string).length).toBe(4_000);
    expect(school.descriptionTruncated).toBe(true);
    expect((school.location as string).length).toBe(300);
    expect(school.locationTruncated).toBe(true);
  });

  it("soft-fails missing or wrong-type optional school details", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        education: {
          schools: [
            {
              degree: { value: "not accepted" },
              description: null,
              location: "not the documented object shape",
              school: "Sparse University",
            },
          ],
        },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.schools).toEqual([
      {
        degree: null,
        degreeTruncated: false,
        description: null,
        descriptionTruncated: false,
        endDate: null,
        location: null,
        locationTruncated: false,
        name: "Sparse University",
        startDate: null,
      },
    ]);
  });

  it("records missing, empty, invalid and capped collections without changing first-ten selection", async () => {
    const schools = [
      { school: "Saved 1" },
      null,
      ...Array.from({ length: 9 }, (_, index) => ({
        school: `Saved ${index + 2}`,
      })),
    ];
    const result = await normalizeSourcingSearchRow(
      rawRow({
        education: { schools },
        experience: { employment_details: { current: [], past: "missing" } },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(
      (profile.schools as unknown[]).map(
        (school) => (school as Record<string, unknown>).name,
      ),
    ).toEqual([
      "Saved 1",
      "Saved 2",
      "Saved 3",
      "Saved 4",
      "Saved 5",
      "Saved 6",
      "Saved 7",
      "Saved 8",
      "Saved 9",
    ]);
    expect(profile.collectionEvidence).toMatchObject({
      currentEmployment: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 0,
      },
      pastEmployment: {
        invalidWithinLimitCount: null,
        omittedByLimitCount: null,
        receivedCount: null,
      },
      schools: {
        invalidWithinLimitCount: 1,
        omittedByLimitCount: 1,
        receivedCount: 11,
      },
    });
  });

  it("does not accept unverified role descriptions, field of study, or nested contacts", async () => {
    const result = await normalizeSourcingSearchRow(
      rawRow({
        education: {
          schools: [
            {
              contact: { email: "school-contact@example.test" },
              field_of_study: "Robotics",
              school: "Evidence University",
            },
          ],
        },
        experience: {
          employment_details: {
            current: [
              {
                description: "Unverified returned shape",
                email: "role-contact@example.test",
                name: "Acme",
                title: "Engineer",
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
    const serialized = JSON.stringify(result.row.profileJson);
    expect(serialized).not.toContain("Unverified returned shape");
    expect(serialized).not.toContain("Robotics");
    expect(serialized).not.toContain("example.test");
  });

  it("changes the checksum when a preserved school detail changes", async () => {
    const first = await normalizeSourcingSearchRow(rawRow(), 1);
    const second = await normalizeSourcingSearchRow(
      rawRow({
        education: {
          schools: [
            {
              degree: "Master of Science",
              description: "Built robots\nLed the engineering society",
              end_year: 2018,
              location: { raw: "New York, NY" },
              school: "NYU",
              start_year: 2014,
            },
          ],
        },
      }),
      1,
    );
    expect(first.accepted && second.accepted).toBe(true);
    if (!first.accepted || !second.accepted) return;
    expect(first.row.contentChecksum).not.toBe(second.row.contentChecksum);
  });
});

describe("normalizeSourcingSearchRow profile photo", () => {
  const baseProfile = {
    headline: "Sales @ Ramp",
    name: "Jane Doe",
  };

  async function photoUrlFor(
    basicPhoto: unknown,
    networkPhoto: unknown,
  ): Promise<unknown> {
    const basicProfile =
      basicPhoto === undefined
        ? baseProfile
        : { ...baseProfile, profile_picture_permalink: basicPhoto };
    const result = await normalizeSourcingSearchRow(
      rawRow({
        basic_profile: basicProfile,
        professional_network:
          networkPhoto === undefined
            ? undefined
            : { profile_picture_permalink: networkPhoto },
      }),
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return undefined;
    return (result.row.profileJson as Record<string, unknown>).photoUrl;
  }

  it("reads the photo from basic_profile, where the Search response puts it", async () => {
    expect(
      await photoUrlFor("https://cdn.example.com/basic.jpg", undefined),
    ).toBe("https://cdn.example.com/basic.jpg");
  });

  it("still reads the photo from professional_network when basic_profile has none", async () => {
    expect(
      await photoUrlFor(undefined, "https://cdn.example.com/network.jpg"),
    ).toBe("https://cdn.example.com/network.jpg");
    expect(await photoUrlFor(null, "https://cdn.example.com/network.jpg")).toBe(
      "https://cdn.example.com/network.jpg",
    );
  });

  it("stores null when neither object carries a photo", async () => {
    expect(await photoUrlFor(undefined, undefined)).toBeNull();
    expect(await photoUrlFor(null, null)).toBeNull();
  });

  it("refuses a photo that is not an https URL", async () => {
    expect(
      await photoUrlFor("http://cdn.example.com/basic.jpg", undefined),
    ).toBe(null);
    expect(await photoUrlFor("javascript:alert(1)", undefined)).toBeNull();
    expect(await photoUrlFor(undefined, "http://cdn.example.com/n.jpg")).toBe(
      null,
    );
    expect(await photoUrlFor(undefined, "javascript:alert(1)")).toBeNull();
    expect(await photoUrlFor("not a url", undefined)).toBeNull();
  });

  it("stores null for a photo URL longer than the 2048-character snapshot bound rather than a cut link", async () => {
    const tooLong = `https://cdn.example.com/${"a".repeat(2_100)}.jpg`;
    expect(await photoUrlFor(tooLong, undefined)).toBeNull();
    expect(await photoUrlFor(undefined, tooLong)).toBeNull();
    const atBound = `https://cdn.example.com/${"a".repeat(2_048 - "https://cdn.example.com/.jpg".length)}.jpg`;
    expect(atBound).toHaveLength(2_048);
    expect(await photoUrlFor(atBound, undefined)).toBe(atBound);
  });

  it("prefers basic_profile when both objects carry a different photo", async () => {
    expect(
      await photoUrlFor(
        "https://cdn.example.com/basic.jpg",
        "https://cdn.example.com/network.jpg",
      ),
    ).toBe("https://cdn.example.com/basic.jpg");
  });

  it("keeps the v4 profile key set and changes the checksum only through the photo", async () => {
    const identity = {
      current_title: "Founding Account Executive",
      headline: "Sales @ Ramp",
      location: "New York, NY",
      name: "Jane Doe",
    };
    const withPhoto = await normalizeSourcingSearchRow(
      rawRow({
        basic_profile: {
          ...identity,
          profile_picture_permalink: "https://cdn.example.com/jane.jpg",
        },
      }),
      1,
    );
    const withoutPhoto = await normalizeSourcingSearchRow(
      rawRow({ basic_profile: identity }),
      1,
    );
    expect(withPhoto.accepted && withoutPhoto.accepted).toBe(true);
    if (!withPhoto.accepted || !withoutPhoto.accepted) return;
    expect(withPhoto.row.profileJson).toEqual({
      ...withoutPhoto.row.profileJson,
      photoUrl: "https://cdn.example.com/jane.jpg",
    });
    expect(withPhoto.row.profileJson.schemaVersion).toBe(4);
    expect(withPhoto.row.contentChecksum).not.toBe(
      withoutPhoto.row.contentChecksum,
    );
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
