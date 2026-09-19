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
        current: [{ employer_name: "Ramp", title: "Founding AE" }],
        past: [{ employer_name: "Stripe", title: "SDR" }],
      },
    },
    education: { schools: [{ name: "NYU" }] },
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
