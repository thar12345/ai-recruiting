import { describe, expect, it } from "vitest";

import {
  isDataUseBasisCode,
  isTrainingUse,
  normalizeCompanyDataUsePolicyInput,
} from "../src/index.js";

const now = new Date("2026-10-12T15:30:00Z");
const valid = {
  basisCode: "contract_amendment",
  documentReference: "  MSA section 9  ",
  effectiveFrom: "2026-10-01",
  note: "Signed by the client lead",
  trainingUse: "allowed",
} as const;

describe("Company data-use policy normalization", () => {
  it("canonicalizes a valid policy", () => {
    expect(normalizeCompanyDataUsePolicyInput(valid, now)).toEqual({
      ok: true,
      value: {
        basisCode: "contract_amendment",
        documentReference: "MSA section 9",
        effectiveFrom: new Date("2026-10-01T00:00:00Z"),
        note: "Signed by the client lead",
        trainingUse: "allowed",
      },
    });
  });

  it("treats blank optional text as absent and keeps note line breaks", () => {
    expect(
      normalizeCompanyDataUsePolicyInput(
        { ...valid, documentReference: " ", note: "line one\nline two" },
        now,
      ),
    ).toMatchObject({
      ok: true,
      value: { documentReference: null, note: "line one\nline two" },
    });
    expect(
      normalizeCompanyDataUsePolicyInput(
        { ...valid, documentReference: null, note: "" },
        now,
      ),
    ).toMatchObject({
      ok: true,
      value: { documentReference: null, note: null },
    });
  });

  it("accepts today as an effective day but never a later one", () => {
    expect(
      normalizeCompanyDataUsePolicyInput(
        { ...valid, effectiveFrom: "2026-10-12" },
        now,
      ),
    ).toMatchObject({ ok: true });
    expect(
      normalizeCompanyDataUsePolicyInput(
        { ...valid, effectiveFrom: "2026-10-13" },
        now,
      ),
    ).toEqual({ code: "invalid_effective_from", ok: false });
  });

  it.each([
    ["trainingUse", "maybe", "invalid_training_use"],
    ["trainingUse", undefined, "invalid_training_use"],
    ["basisCode", "other", "invalid_basis_code"],
    ["documentReference", "a".repeat(501), "invalid_document_reference"],
    ["documentReference", "two\nlines", "invalid_document_reference"],
    ["documentReference", 7, "invalid_document_reference"],
    ["effectiveFrom", "1999-12-31", "invalid_effective_from"],
    ["effectiveFrom", "2026-02-30", "invalid_effective_from"],
    ["effectiveFrom", "2026-10-01T00:00:00Z", "invalid_effective_from"],
    ["effectiveFrom", "", "invalid_effective_from"],
    ["note", "a".repeat(2001), "invalid_note"],
    ["note", "bad\u0000byte", "invalid_note"],
    ["note", {}, "invalid_note"],
  ])("refuses %s = %j", (field, value, code) => {
    expect(
      normalizeCompanyDataUsePolicyInput({ ...valid, [field]: value }, now),
    ).toEqual({ code, ok: false });
  });

  it("recognizes only the closed vocabularies", () => {
    expect(["allowed", "denied", "unknown"].every(isTrainingUse)).toBe(true);
    expect(isTrainingUse("Allowed")).toBe(false);
    expect(isDataUseBasisCode("onboarding_clause")).toBe(true);
    expect(isDataUseBasisCode("verbal")).toBe(false);
  });
});
