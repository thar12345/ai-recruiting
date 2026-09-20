import { describe, expect, it } from "vitest";

import {
  findCompaniesToolArgumentsSchema,
  findCompaniesToolJsonSchema,
  sourcingChatFindCompaniesMaximumRows,
  sourcingCompanyFieldKeys,
} from "../src/index.js";

const validFilter = Object.freeze({
  field: "headcount",
  max: "500",
  min: "50",
  values: null,
});

describe("findCompaniesToolArgumentsSchema (F11, PRO-261)", () => {
  it("accepts a single bound filter and a limit within range", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [validFilter],
      limit: 25,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a set filter carrying values", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [
        { field: "industry", max: null, min: null, values: ["Fintech"] },
      ],
      limit: 10,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a flag filter with every value null", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [{ field: "acquired", max: null, min: null, values: null }],
      limit: 10,
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses an empty filter list", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [],
      limit: 10,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses more than seven conditions", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: Array.from({ length: 8 }, () => validFilter),
      limit: 10,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a limit above the 25-row cap", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [validFilter],
      limit: sourcingChatFindCompaniesMaximumRows + 1,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a limit of zero", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [validFilter],
      limit: 0,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a field outside the company catalog", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [{ field: "current_title", max: null, min: null, values: null }],
      limit: 10,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses more than 25 values on one filter", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [
        {
          field: "name",
          max: null,
          min: null,
          values: Array.from({ length: 26 }, (_, index) => `Company ${index}`),
        },
      ],
      limit: 10,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses extra properties", () => {
    const parsed = findCompaniesToolArgumentsSchema.safeParse({
      filters: [validFilter],
      limit: 10,
      sort: "growth_12m_desc",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("findCompaniesToolJsonSchema", () => {
  it("is strict with every top-level property required", () => {
    expect(findCompaniesToolJsonSchema.additionalProperties).toBe(false);
    expect(findCompaniesToolJsonSchema.required).toEqual(["filters", "limit"]);
  });

  it("enumerates the whole company field catalog", () => {
    expect(
      findCompaniesToolJsonSchema.properties.filters.items.properties.field
        .enum,
    ).toEqual([...sourcingCompanyFieldKeys]);
  });

  it("bounds limit at the 25-row cap", () => {
    expect(findCompaniesToolJsonSchema.properties.limit.maximum).toBe(
      sourcingChatFindCompaniesMaximumRows,
    );
  });

  it("declares min/max/values as nullable via a type union, never anyOf", () => {
    const filterSchema = findCompaniesToolJsonSchema.properties.filters.items;
    expect(filterSchema.properties.min.type).toEqual(["string", "null"]);
    expect(filterSchema.properties.max.type).toEqual(["string", "null"]);
    expect(filterSchema.properties.values.type).toEqual(["array", "null"]);
    expect(JSON.stringify(findCompaniesToolJsonSchema)).not.toContain("anyOf");
  });
});
