import { describe, expect, it } from "vitest";

import { normalizeSourcingSearchRow } from "@provena/application";

import { syntheticSourcingSearchRow } from "../fixtures/crust/sourcing-search-row.ts";

/**
 * F7 (PRO-257). Proves the normalizer's corrected reading of a real
 * `/person/search` row (confirmed by the owner-authorized probe, see the
 * fixture's own doc comment) actually parses: the employer name comes from
 * `name` rather than the F6-era `employer_name` guess, dates parse at month
 * precision, a school's bare year parses at year precision, and a promotion
 * at one employer -- two past entries sharing `crustdata_company_id` with
 * different titles -- is visible in the normalized `pastEmployment` array
 * for the scorer to merge.
 */
describe("the synthetic sourcing search row matches the normalizer's schema v2 reading", () => {
  it("normalizes every dated field the probe confirmed", async () => {
    const result = await normalizeSourcingSearchRow(
      syntheticSourcingSearchRow,
      1,
    );
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;

    expect(result.row.currentCompanyName).toBe("Initech Labs");
    const profile = result.row.profileJson as Record<string, unknown>;
    expect(profile.schemaVersion).toBe(2);

    const current = profile.currentEmployment as readonly Record<
      string,
      unknown
    >[];
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      companyId: 9_001_001,
      employerName: "Initech Labs",
      endDate: null,
      startDate: { precision: "month", value: "2021-03" },
      title: "Staff Engineer",
    });

    const past = profile.pastEmployment as readonly Record<string, unknown>[];
    expect(past).toHaveLength(2);
    expect(past.every((entry) => entry.companyId === 9_001_002)).toBe(true);
    expect(new Set(past.map((entry) => entry.title))).toEqual(
      new Set(["Senior Engineer", "Software Engineer"]),
    );

    const schools = profile.schools as readonly Record<string, unknown>[];
    expect(schools).toEqual([
      {
        endDate: { precision: "year", value: "2016" },
        name: "Example State University",
        startDate: { precision: "year", value: "2012" },
      },
    ]);
  });
});
