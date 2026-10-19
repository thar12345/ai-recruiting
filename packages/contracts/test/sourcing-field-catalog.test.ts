import { describe, expect, it } from "vitest";

import {
  renderSourcingFieldCatalogPrompt,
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

  it("gives every company row an id path, a name path and, where it can be excluded, a distinct exclude path", () => {
    for (const row of sourcingFieldCatalog) {
      if (row.valueType !== "company") continue;
      expect(row.providerPath.include.endsWith(".company_id")).toBe(true);
      expect(row.providerPath.name.endsWith(".company_name")).toBe(true);
      if (!(row.modes as readonly string[]).includes("exclude")) continue;
      expect(row.providerPath).toHaveProperty("exclude");
      const exclude = (row.providerPath as { exclude: string }).exclude;
      expect(row.providerPath.include).not.toBe(exclude);
      expect(exclude.endsWith(".company_name")).toBe(true);
    }
  });

  it("carries the include-only any_company row on the unprefixed all-employment paths (PRO-460)", () => {
    expect(sourcingFieldCatalogRow("any_company")).toEqual({
      bounds: { max: 50, min: 1 },
      displayGroup: "anyCompany",
      key: "any_company",
      modes: ["include"],
      operators: { include: "in" },
      providerPath: {
        include: "experience.employment_details.company_id",
        name: "experience.employment_details.company_name",
      },
      scope: "any_employment",
      valueType: "company",
      vocabulary: "company_identify",
    });
    expect(sourcingFilterDisplayGroups.indexOf("anyCompany")).toBe(
      sourcingFilterDisplayGroups.indexOf("pastCompany") + 1,
    );
  });

  it("scopes each company row's name path like its id path", () => {
    for (const key of ["current_company", "past_company"] as const) {
      const row = sourcingFieldCatalogRow(key);
      if (row.valueType !== "company") throw new Error("expected company row");
      const scope = row.scope === "current_employment" ? "current" : "past";
      expect(row.providerPath.name).toBe(
        `experience.employment_details.${scope}.company_name`,
      );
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
    // `all_of` is not listed: it is an operator the compiler now uses for
    // nested-array children (probes P2 and P4, 2026-10-19), not a field key.
    const excluded = [
      "current_role_description",
      "current_company_status",
      "funding_last_round_type",
    ];
    for (const key of excluded) {
      expect(sourcingFieldKeys).not.toContain(key);
    }
  });
});

describe("missing-value operator (T5, PRO-312)", () => {
  it("is carried by the years_of_experience row and no other", () => {
    const withMissing = sourcingFieldCatalog
      .filter((row) => "missing" in row.operators)
      .map((row) => row.key);
    expect(withMissing).toEqual(["years_of_experience"]);
    expect(sourcingFieldCatalogRow("years_of_experience")).toMatchObject({
      operators: { max: "=<", min: "=>", missing: "is_null" },
      valueType: "range",
    });
  });
});

describe("renderSourcingFieldCatalogPrompt", () => {
  // Pinned exact text so a catalog change is visible in review rather than
  // silently reshaping the sourcing chat agent's cached prompt prefix.
  it("renders key, group, scope, modes, type, bounds and vocabulary with no wire detail", () => {
    expect(renderSourcingFieldCatalogPrompt()).toBe(
      [
        "Field catalog (key | group | scope | modes | type | bounds | vocabulary):",
        "- current_title | currentTitle | current_employment | include,exclude | text | none | free_text",
        "- past_title | pastTitle | past_employment | include,exclude | text | none | free_text",
        "- any_title | anyTitle | any_employment | include,exclude | text | none | free_text",
        "- headline | profile | person | include,exclude | text | none | free_text",
        "- profile_summary | profile | person | include,exclude | text | none | free_text",
        "- skill | skills | person | include,exclude | text | none | free_text",
        "- education_field_of_study | education | person | include,exclude | text | none | free_text",
        "- current_company_industry | industry | current_employment | include,exclude | set | 1-25 | autocomplete:experience.employment_details.current.company_industries",
        "- past_company_industry | industry | past_employment | include,exclude | set | 1-25 | autocomplete:experience.employment_details.past.company_industries",
        "- any_company_industry | industry | any_employment | include,exclude | set | 1-25 | autocomplete:experience.employment_details.company_industries",
        "- person_city | location | person | include,exclude | set | 1-25 | autocomplete:basic_profile.location.city",
        "- person_region | location | person | include,exclude | set | 1-25 | autocomplete:basic_profile.location.state",
        "- person_country | location | person | include,exclude | set | 1-25 | autocomplete:basic_profile.location.country",
        "- current_seniority | seniority | current_employment | include | enum | 1-12 | closed:seniority",
        "- past_seniority | seniority | past_employment | include | enum | 1-12 | closed:seniority",
        "- any_seniority | seniority | any_employment | include | enum | 1-12 | closed:seniority",
        "- current_function | function | current_employment | include | enum | 1-12 | closed:function",
        "- past_function | function | past_employment | include | enum | 1-12 | closed:function",
        "- any_function | function | any_employment | include | enum | 1-12 | closed:function",
        "- years_of_experience | experience | person | include | range | 0-60 | none",
        "- current_company_headcount | companyHeadcount | current_employment | include | range | 1-10000000 | none",
        "- past_company_headcount | companyHeadcount | past_employment | include | range | 1-10000000 | none",
        "- current_company_tenure_years | experience | current_employment | include | range | 0-60 | none",
        "- current_role_tenure_months | experience | current_employment | include | tenure_months | 0-600 | none",
        "- past_role_ended_within | experience | past_employment | include | recency_months | 0-600 | none",
        "- profile_updated_within | profile | person | include | recency_months | 0-600 | none",
        "- person_location_radius | location | person | include,exclude | radius | 1-500 | free_text",
        "- recently_changed_jobs | signals | person | include | flag | none | none",
        "- open_to_work | signals | person | include | flag | none | none",
        "- current_company | currentCompany | current_employment | include,exclude | company | 1-50 | company_identify",
        "- past_company | pastCompany | past_employment | include,exclude | company | 1-50 | company_identify",
        "- any_company | anyCompany | any_employment | include | company | 1-50 | company_identify",
        "",
        `Closed seniority vocabulary: ${sourcingSeniorityVocabulary.join(", ")}`,
        `Closed function vocabulary: ${sourcingFunctionVocabulary.join(", ")}`,
      ].join("\n"),
    );
    expect(renderSourcingFieldCatalogPrompt()).not.toContain("providerPath");
    expect(renderSourcingFieldCatalogPrompt()).not.toContain("operators");
  });

  it("renders exactly one row per catalog entry", () => {
    const lineCount = renderSourcingFieldCatalogPrompt()
      .split("\n")
      .filter((line) => line.startsWith("- ")).length;
    expect(lineCount).toBe(sourcingFieldCatalog.length);
  });
});
