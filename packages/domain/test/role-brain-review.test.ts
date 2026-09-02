import { describe, expect, it } from "vitest";

import {
  isValidRoleBrainEditSnapshot,
  requireApprovedRoleBrain,
  roleBrainSections,
  type RoleBrainEditSnapshot,
} from "../src/index.js";

const itemId = "11111111-1111-4111-8111-111111111111";
const lineId = "22222222-2222-4222-8222-222222222222";

function snapshot(): RoleBrainEditSnapshot {
  return roleBrainSections.map((section) => ({
    coverage: section === "must_have" ? "covered" : "not_covered",
    items:
      section === "must_have"
        ? [
            {
              displayText: "TypeScript",
              evidenceExemptionReason: null,
              evidenceLineIds: [lineId],
              sourceItemId: itemId,
            },
          ]
        : [],
    section,
  }));
}

describe("Role Brain review", () => {
  it("accepts a complete canonical edit snapshot", () => {
    expect(isValidRoleBrainEditSnapshot(snapshot())).toBe(true);
  });

  it("rejects missing sections, contradictory coverage, and duplicate sources", () => {
    expect(isValidRoleBrainEditSnapshot(snapshot().slice(1))).toBe(false);
    expect(
      isValidRoleBrainEditSnapshot(
        snapshot().map((section) =>
          section.section === "must_have"
            ? { ...section, coverage: "not_covered" }
            : section,
        ),
      ),
    ).toBe(false);
    const duplicated = snapshot().map((section) =>
      section.section === "must_have"
        ? { ...section, items: [...section.items, ...section.items] }
        : section,
    );
    expect(isValidRoleBrainEditSnapshot(duplicated)).toBe(false);
  });

  it("requires an explicit exemption for source-free human facts", () => {
    const sourceFree = snapshot().map((section) =>
      section.section === "must_have"
        ? {
            ...section,
            items: [
              {
                displayText: "New requirement",
                evidenceExemptionReason: null,
                evidenceLineIds: [],
                sourceItemId: null,
              },
            ],
          }
        : section,
    );
    expect(isValidRoleBrainEditSnapshot(sourceFree)).toBe(false);
    expect(
      isValidRoleBrainEditSnapshot(
        sourceFree.map((section) =>
          section.section === "must_have"
            ? {
                ...section,
                items: section.items.map((item) => ({
                  ...item,
                  evidenceExemptionReason: "Confirmed by the hiring manager.",
                })),
              }
            : section,
        ),
      ),
    ).toBe(true);
  });

  it("fails the approval guard closed for unavailable, empty, and stale state", () => {
    expect(requireApprovedRoleBrain({ availability: "unavailable" })).toEqual({
      error: "role_brain_unavailable",
      ok: false,
    });
    expect(
      requireApprovedRoleBrain({
        availability: "available",
        currentVersionId: itemId,
        latestApprovedVersionId: null,
      }),
    ).toEqual({ error: "role_brain_not_approved", ok: false });
    expect(
      requireApprovedRoleBrain({
        availability: "available",
        currentVersionId: itemId,
        latestApprovedVersionId: lineId,
      }),
    ).toEqual({ error: "role_brain_approval_stale", ok: false });
    expect(
      requireApprovedRoleBrain({
        availability: "available",
        currentVersionId: itemId,
        latestApprovedVersionId: itemId,
      }),
    ).toEqual({ ok: true, versionId: itemId });
  });
});
