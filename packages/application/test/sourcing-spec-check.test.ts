import { describe, expect, it } from "vitest";

import { checkSourcingSpecForSave } from "../src/sourcing-spec-check.ts";

const context = Object.freeze({
  baseSpec: null,
  clock: Object.freeze({ now: () => new Date("2026-10-30T12:00:00Z") }),
  grounded: new Map<number, string>(),
});

const checklistV2 = {
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: {
    schemaVersion: 1,
    variants: [{ query: "SDRs in New York", numResults: 10 }],
  },
  ranking: [],
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
};

const checklistV1 = {
  kind: "checklist",
  schemaVersion: 1,
  filters: [
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["SDR"],
    },
  ],
  ranking: [],
  sort: "stable",
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
};

describe("checkSourcingSpecForSave", () => {
  it("still saves a checklist v1 spec", () => {
    expect(checkSourcingSpecForSave(checklistV1, context).ok).toBe(true);
  });

  it("refuses a checklist v2 spec as a schema violation: this check cannot ground, narrow or compile a query plan", () => {
    const checked = checkSourcingSpecForSave(checklistV2, context);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.detail).toMatchObject({ reason: "spec_schema_invalid" });
    expect(checked.repairIssues.length).toBeGreaterThan(0);
  });
});
