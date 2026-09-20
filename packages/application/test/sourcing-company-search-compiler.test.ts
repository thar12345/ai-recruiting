import { describe, expect, it } from "vitest";

import { compileSourcingCompanySearch } from "../src/sourcing-company-search-compiler.ts";
import type { FindCompaniesToolFilter } from "@provena/contracts";

import vectors from "./sourcing-company-search.vectors.json" with { type: "json" };

describe("golden sourcing company search vectors (F11, PRO-261)", () => {
  it("has uniquely named accepted and rejected cases", () => {
    expect(new Set(vectors.cases.map((item) => item.name)).size).toBe(
      vectors.cases.length,
    );
    expect(new Set(vectors.rejected.map((item) => item.name)).size).toBe(
      vectors.rejected.length,
    );
  });

  it.each(vectors.cases)("compiles: $name", ({ filters, expected }) => {
    const compiled = compileSourcingCompanySearch(
      filters as readonly FindCompaniesToolFilter[],
      { asOfDateUtc: vectors.asOfDateUtc },
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.filters).toEqual(expected.filters);
    expect(compiled.value.sorts).toEqual(expected.sorts);
  });

  it.each(vectors.rejected)("refuses: $name", ({ filters, expectedCode }) => {
    const compiled = compileSourcingCompanySearch(
      filters as readonly FindCompaniesToolFilter[],
      { asOfDateUtc: vectors.asOfDateUtc },
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.error.code).toBe(expectedCode);
  });
});

describe("compileSourcingCompanySearch", () => {
  it("refuses a malformed asOfDateUtc even with otherwise-valid filters", () => {
    const compiled = compileSourcingCompanySearch(
      [{ field: "headcount", max: "500", min: "50", values: null }],
      { asOfDateUtc: "not-a-date" },
    );
    expect(compiled.ok).toBe(false);
  });

  it("names the exact field a duplicate error is about", () => {
    const compiled = compileSourcingCompanySearch(
      [
        { field: "headcount", max: "500", min: null, values: null },
        { field: "headcount", max: null, min: "50", values: null },
      ],
      { asOfDateUtc: "2026-09-19" },
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.error).toEqual({
      code: "duplicate_field",
      field: "headcount",
    });
  });
});
