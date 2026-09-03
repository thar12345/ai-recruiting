import { describe, expect, it } from "vitest";

import {
  compareCompanyBrainEdit,
  normalizeCompanyBrainEditSnapshot,
  type CompanyBrainEditSnapshot,
  type CurrentCompanyBrainEditSection,
} from "../src/company-brain-edit.ts";

const sections = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const;
const itemId = "00000000-0000-4000-8000-000000000501";

function current(): readonly CurrentCompanyBrainEditSection[] {
  return sections.map((section, index) => ({
    coverage: index === 0 ? "supported" : "unknown",
    items:
      index === 0
        ? [
            {
              itemId,
              origin: "web_researched",
              stableKey: "what:1",
              text: "Acme builds tools.",
            },
          ]
        : [],
    provenance: index === 0 ? "ai_researched" : "legacy_unverified",
    section,
  }));
}

function proposed(): CompanyBrainEditSnapshot {
  return sections.map((section, index) => ({
    coverage: index === 0 ? "supported" : "unknown",
    editReason: null,
    items: index === 0 ? [{ itemId, text: "Acme builds tools." }] : [],
    section,
  }));
}

describe("Company Brain edits", () => {
  it("recognizes a complete byte-stable snapshot as a no-op", () => {
    expect(compareCompanyBrainEdit(current(), proposed())).toEqual({
      changedSections: [],
      normalizedSnapshot: proposed(),
    });
  });

  it("normalizes a changed section and requires its bounded reason", () => {
    const changed = proposed().map((section, index) =>
      index === 0
        ? {
            ...section,
            editReason: "  Clarified   positioning ",
            items: [{ itemId, text: " Acme builds recruiting tools. " }],
          }
        : section,
    );
    expect(
      compareCompanyBrainEdit(current(), changed)?.normalizedSnapshot[0],
    ).toEqual({
      coverage: "supported",
      editReason: "Clarified positioning",
      items: [{ itemId, text: "Acme builds recruiting tools." }],
      section: "what_they_do",
    });
    expect(
      compareCompanyBrainEdit(
        current(),
        changed.map((section, index) =>
          index === 0 ? { ...section, editReason: null } : section,
        ),
      ),
    ).toBeNull();
  });

  it("rejects foreign, duplicate, over-cap, and source-shaped item input", () => {
    const foreign = proposed().map((section, index) =>
      index === 1
        ? {
            ...section,
            coverage: "supported" as const,
            editReason: "Added stage",
            items: [{ itemId, text: "Seed" }],
          }
        : section,
    );
    expect(compareCompanyBrainEdit(current(), foreign)).toBeNull();
    expect(
      compareCompanyBrainEdit(
        current(),
        proposed().map((section) =>
          section.section === "competitor"
            ? {
                ...section,
                coverage: "supported" as const,
                editReason: "Added competitors",
                items: Array.from({ length: 11 }, (_, index) => ({
                  itemId: null,
                  text: `Competitor ${index}`,
                })),
              }
            : section,
        ),
      ),
    ).toBeNull();
    expect(
      compareCompanyBrainEdit(
        current(),
        proposed().map((section, index) =>
          index === 0
            ? {
                ...section,
                items: [
                  { itemId, text: "Acme builds tools.", sourceIds: [itemId] },
                ],
              }
            : section,
        ) as CompanyBrainEditSnapshot,
      ),
    ).toBeNull();
    expect(
      normalizeCompanyBrainEditSnapshot(
        proposed().map((section, index) =>
          index === 1 ? { ...section, coverage: "missing" } : section,
        ) as CompanyBrainEditSnapshot,
      ),
    ).toBeNull();
  });
});
