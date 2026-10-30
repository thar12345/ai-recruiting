import { companyBrainSections } from "../src/company-brain.ts";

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

  it("accepts nine ordered sections with ten bullets but rejects eleven or partial shapes", () => {
    const snapshot: CompanyBrainEditSnapshot = companyBrainSections.map(
      (section) => ({
        coverage: "supported",
        editReason: "Expanded research",
        items: Array.from({ length: 10 }, (_, i) => ({
          itemId: null,
          text: `Fact ${i}`,
        })),
        section,
      }),
    );
    expect(normalizeCompanyBrainEditSnapshot(snapshot)).not.toBeNull();
    expect(normalizeCompanyBrainEditSnapshot(snapshot.slice(0, -1))).toBeNull();
    const overCap = snapshot.map((section, index) =>
      index === 0
        ? {
            ...section,
            items: [...section.items, { itemId: null, text: "Fact 11" }],
          }
        : section,
    );
    expect(normalizeCompanyBrainEditSnapshot(overCap)).toBeNull();
    const oldSingleton = proposed().map((section, index) =>
      index === 0
        ? {
            ...section,
            items: [...section.items, { itemId: null, text: "Second fact" }],
          }
        : section,
    );
    expect(normalizeCompanyBrainEditSnapshot(oldSingleton)).toBeNull();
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
