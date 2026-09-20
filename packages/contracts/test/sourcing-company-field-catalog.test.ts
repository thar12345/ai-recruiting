import { describe, expect, it } from "vitest";

import {
  renderSourcingCompanyFieldCatalogPrompt,
  sourcingCompanyFieldCatalog,
  sourcingCompanyFieldCatalogRow,
  sourcingCompanyFieldKeys,
} from "../src/index.js";

describe("sourcingCompanyFieldCatalog (F11, PRO-261)", () => {
  it("has unique keys", () => {
    expect(new Set(sourcingCompanyFieldKeys).size).toBe(
      sourcingCompanyFieldKeys.length,
    );
  });

  it("carries only the closed operator set proven for each value type", () => {
    for (const row of sourcingCompanyFieldCatalog) {
      switch (row.valueType) {
        case "set": {
          expect(row.operators).toEqual({ include: "in" });
          break;
        }
        case "range":
        case "date_range": {
          expect(row.operators).toEqual({ max: "=<", min: "=>" });
          break;
        }
        case "flag": {
          expect(row.operators).toEqual({ include: "=" });
          break;
        }
      }
    }
  });

  it("never carries an exclude mode -- no not_in company-search filter was proven", () => {
    for (const row of sourcingCompanyFieldCatalog) {
      expect(Object.keys(row.operators)).not.toContain("exclude");
    }
  });

  it("marks only name, domain and industry as anchor-role, everything else bound-role", () => {
    const anchors = sourcingCompanyFieldCatalog
      .filter((row) => row.role === "anchor")
      .map((row) => row.key);
    expect(anchors.sort()).toEqual(["domain", "industry", "name"]);
  });

  it("sourcingCompanyFieldCatalogRow looks up every catalog key", () => {
    for (const key of sourcingCompanyFieldKeys) {
      expect(sourcingCompanyFieldCatalogRow(key).key).toBe(key);
    }
  });

  it("throws on an unknown key", () => {
    expect(() =>
      sourcingCompanyFieldCatalogRow(
        "not_a_real_field" as (typeof sourcingCompanyFieldKeys)[number],
      ),
    ).toThrow();
  });

  it("renders a deterministic prompt snapshot naming every field, never providerPath or operators", () => {
    const rendered = renderSourcingCompanyFieldCatalogPrompt();
    expect(rendered).toMatchInlineSnapshot(`
      "Company field catalog (key | role | type | bounds | vocabulary):
      - name | anchor | set | 1-25 | free_text
      - domain | anchor | set | 1-25 | free_text
      - industry | anchor | set | 1-25 | resolve:industry
      - headcount | bound | range | 1-10000000 | none
      - headcount_growth_3m | bound | range | -100-1000 | none
      - headcount_growth_6m | bound | range | -100-1000 | none
      - headcount_growth_12m | bound | range | -100-1000 | none
      - acquired | bound | flag | none | none
      - last_fundraise | bound | date_range | none | none
      - last_round_type | bound | set | 1-25 | free_text
      - investors | bound | set | 1-25 | resolve:investor"
    `);
    for (const key of sourcingCompanyFieldKeys) {
      expect(rendered).toContain(key);
    }
    expect(rendered).not.toContain("basic_info");
    expect(rendered).not.toContain("providerPath");
  });

  it("never names a field this ticket's Step 0 probe left unproven", () => {
    // basic_info.website and basic_info.all_domains were never proven as
    // filter columns independently of primary_domain; a company status
    // vocabulary beyond the single observed "acquired" token was never
    // proven either.
    expect(sourcingCompanyFieldKeys).not.toContain("website");
    expect(sourcingCompanyFieldKeys).not.toContain("all_domains");
    expect(sourcingCompanyFieldKeys).not.toContain("description");
  });
});
