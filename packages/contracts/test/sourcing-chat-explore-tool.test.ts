import { describe, expect, it } from "vitest";

import {
  exploreValuesToolArgumentsSchema,
  exploreValuesToolJsonSchema,
  sourcingExplorableFieldKeys,
  sourcingFieldCatalogRow,
  sourcingFieldKeys,
} from "../src/index.js";

describe("sourcingExplorableFieldKeys (F10, PRO-260)", () => {
  it("is a subset of the full field catalog with no duplicates", () => {
    expect(new Set(sourcingExplorableFieldKeys).size).toBe(
      sourcingExplorableFieldKeys.length,
    );
    for (const key of sourcingExplorableFieldKeys) {
      expect(sourcingFieldKeys).toContain(key);
    }
  });

  it("only names catalog rows whose providerPath is a plain string, never current_company/past_company's {include, exclude} shape", () => {
    for (const key of sourcingExplorableFieldKeys) {
      const row = sourcingFieldCatalogRow(key);
      expect(typeof row.providerPath).toBe("string");
    }
  });

  it("excludes open_to_work: a fixed flag has no vocabulary of values to explore", () => {
    expect(sourcingExplorableFieldKeys).not.toContain("open_to_work");
  });
});

describe("exploreValuesToolArgumentsSchema", () => {
  it("accepts any catalog field key, not only an explorable one", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "years_of_experience",
      query: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a null query as the empty-query, most-common-values request", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "current_title",
      query: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a non-empty query stem", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "current_title",
      query: "founding",
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses an empty-string query: null is the only way to ask for the unscoped list", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "current_title",
      query: "",
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a field outside the whole catalog", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "not_a_real_field",
      query: null,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses extra properties", () => {
    const parsed = exploreValuesToolArgumentsSchema.safeParse({
      field: "current_title",
      query: null,
      scope: [],
    });
    expect(parsed.success).toBe(false);
  });
});

describe("exploreValuesToolJsonSchema", () => {
  it("is strict with every property required and query nullable via a type union", () => {
    expect(exploreValuesToolJsonSchema.additionalProperties).toBe(false);
    expect(exploreValuesToolJsonSchema.required).toEqual(["field", "query"]);
    expect(exploreValuesToolJsonSchema.properties.query.type).toEqual([
      "string",
      "null",
    ]);
  });

  it("enumerates the whole field catalog, not only the explorable subset", () => {
    expect(exploreValuesToolJsonSchema.properties.field.enum).toEqual([
      ...sourcingFieldKeys,
    ]);
  });
});
