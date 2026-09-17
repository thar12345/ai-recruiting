import { describe, expect, it } from "vitest";

import {
  sourcingFieldCatalog,
  sourcingFieldCatalogRow,
  sourcingFieldKeys,
  sourcingFilterDisplayGroups,
  sourcingFilterScopes,
  sourcingFunctionVocabulary,
  sourcingSeniorityVocabulary,
} from "../src/index.js";

describe("sourcing field catalog", () => {
  it("has a unique key per row", () => {
    expect(new Set(sourcingFieldKeys).size).toBe(sourcingFieldKeys.length);
    expect(sourcingFieldCatalog.length).toBe(sourcingFieldKeys.length);
  });

  it("only uses declared scopes and display groups", () => {
    for (const row of sourcingFieldCatalog) {
      expect(sourcingFilterScopes).toContain(row.scope);
      expect(sourcingFilterDisplayGroups).toContain(row.displayGroup);
    }
  });

  it("restricts modes to the closed include/exclude set and never leaves them empty", () => {
    for (const row of sourcingFieldCatalog) {
      expect(row.modes.length).toBeGreaterThan(0);
      for (const mode of row.modes) {
        expect(["include", "exclude"]).toContain(mode);
      }
    }
  });

  it("gives every enum row a closed vocabulary reference and every set row an autocomplete reference", () => {
    for (const row of sourcingFieldCatalog) {
      if (row.valueType === "enum") {
        expect(["closed:seniority", "closed:function"]).toContain(
          row.vocabulary,
        );
      }
      if (row.valueType === "set") {
        expect(row.vocabulary.startsWith("autocomplete:")).toBe(true);
      }
    }
  });

  it("gives every company row a distinct provider path per mode", () => {
    for (const row of sourcingFieldCatalog) {
      if (row.valueType !== "company") continue;
      expect(row.providerPath.include).not.toBe(row.providerPath.exclude);
      expect(row.providerPath.include.endsWith(".company_id")).toBe(true);
      expect(row.providerPath.exclude.endsWith(".company_name")).toBe(true);
    }
  });

  it("bounds a range-shaped row with min strictly less than max", () => {
    for (const row of sourcingFieldCatalog) {
      if (row.bounds === null) continue;
      expect(row.bounds.min).toBeLessThan(row.bounds.max);
    }
  });

  it("copies the seniority and function vocabularies verbatim at their verified sizes", () => {
    expect(sourcingSeniorityVocabulary.length).toBe(10);
    expect(sourcingFunctionVocabulary.length).toBe(12);
    expect(new Set(sourcingSeniorityVocabulary).size).toBe(10);
    expect(new Set(sourcingFunctionVocabulary).size).toBe(12);
  });

  it("resolves every declared key through sourcingFieldCatalogRow", () => {
    for (const key of sourcingFieldKeys) {
      expect(sourcingFieldCatalogRow(key).key).toBe(key);
    }
  });

  it("throws for a key outside the catalog", () => {
    expect(() =>
      sourcingFieldCatalogRow("not_a_real_field" as never),
    ).toThrow();
  });

  it("never resurrects an excluded field", () => {
    const excluded = [
      "current_role_description",
      "current_company_status",
      "funding_last_round_type",
      "all_of",
    ];
    for (const key of excluded) {
      expect(sourcingFieldKeys).not.toContain(key);
    }
  });
});
