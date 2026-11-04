import { describe, expect, it } from "vitest";

import {
  nextCompanyBrainRefreshDueAt,
  planCompanyBrainRefreshMerge,
  refreshableCompanyBrainSections,
  type RefreshableCompanyBrainSection,
} from "../src/company-brain-refresh.js";
import {
  companyBrainSections,
  type GroundedCompanyBrainDraft,
} from "../src/company-brain.js";

const sections: readonly RefreshableCompanyBrainSection[] = Object.freeze([
  {
    coverage: "supported",
    items: [
      { sourceUrls: ["https://a.test/"], stableKey: "what:1", text: "A" },
    ],
    provenance: "ai_researched",
    section: "what_they_do",
  },
  {
    coverage: "supported",
    items: [
      { sourceUrls: ["https://b.test/"], stableKey: "stage:1", text: "B" },
    ],
    provenance: "mixed",
    section: "stage_and_funding",
  },
  {
    coverage: "supported",
    items: [{ sourceUrls: [], stableKey: "competitor:1", text: "C" }],
    provenance: "cpl_edited",
    section: "competitor",
  },
  {
    coverage: "unknown",
    items: [],
    provenance: "ai_researched",
    section: "talent_source",
  },
  {
    coverage: "supported",
    items: [{ sourceUrls: [], stableKey: "sell:1", text: "E" }],
    provenance: "legacy_unverified",
    section: "selling_point",
  },
]);

const draft: GroundedCompanyBrainDraft = Object.freeze({
  canonicalContent: "canonical",
  contentState: "partial",
  coverage: Object.freeze({
    customers_and_business_model: "unknown",
    technology_and_engineering: "unknown",
    growth_and_momentum: "unknown",
    founders_and_team: "unknown",
    competitor: "unknown",
    selling_point: "unknown",
    stage_and_funding: "unknown",
    talent_source: "supported",
    what_they_do: "unknown",
  }),
  items: Object.freeze([
    Object.freeze({
      ordinal: 0,
      origin: "web_researched",
      section: "talent_source",
      sourceUrls: Object.freeze(["https://new.test/"]),
      stableKey: "talent:1",
      text: "New",
    }),
  ]),
  sources: Object.freeze([
    {
      checksumInput: "checksum",
      publisher: "new.test",
      title: "New",
      url: "https://new.test/",
    },
  ]),
});

describe("Company Brain refresh policy", () => {
  it("adds one UTC calendar month and clips month-end", () => {
    expect(
      nextCompanyBrainRefreshDueAt(
        new Date("2028-01-31T02:17:03.004Z"),
      ).toISOString(),
    ).toBe("2028-02-29T02:17:03.004Z");
    expect(
      nextCompanyBrainRefreshDueAt(
        new Date("2027-12-31T23:59:00Z"),
      ).toISOString(),
    ).toBe("2028-01-31T23:59:00.000Z");
  });

  it("selects only machine ownership unless legacy research is explicit", () => {
    expect(
      refreshableCompanyBrainSections(sections, "scheduled_refresh"),
    ).toEqual([
      "what_they_do",
      "customers_and_business_model",
      "technology_and_engineering",
      "growth_and_momentum",
      "founders_and_team",
      "talent_source",
    ]);
    expect(
      refreshableCompanyBrainSections(sections, "manual_legacy_reresearch"),
    ).toEqual([
      "what_they_do",
      "customers_and_business_model",
      "technology_and_engineering",
      "growth_and_momentum",
      "founders_and_team",
      "selling_point",
      "talent_source",
    ]);
  });

  it("keeps supported machine facts on unknown and preserves every human-owned section", () => {
    expect(
      planCompanyBrainRefreshMerge(sections, draft, [
        "what_they_do",
        "stage_and_funding",
        "competitor",
        "talent_source",
      ]).sections,
    ).toEqual(
      companyBrainSections.map((section) => ({
        operation: section === "talent_source" ? "replace" : "preserve",
        section,
      })),
    );
  });
});
