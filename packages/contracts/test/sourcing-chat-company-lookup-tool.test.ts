import { describe, expect, it } from "vitest";

import {
  companyLookupToolArgumentsSchema,
  companyLookupToolJsonSchema,
  companyLookupToolName,
  estimateChecklistToolArgumentsSchema,
  estimateChecklistToolJsonSchema,
  estimateChecklistToolName,
  exploreValuesToolArgumentsSchema,
  exploreValuesToolJsonSchema,
  exploreValuesToolName,
  findCompaniesToolArgumentsSchema,
  findCompaniesToolJsonSchema,
  findCompaniesToolName,
  previewPeopleToolArgumentsSchema,
  previewPeopleToolJsonSchema,
  previewPeopleToolName,
  resolveToolArgumentsSchema,
  resolveToolJsonSchema,
  resolveToolName,
  sourcingChatToolMaximumCompanyLookupsPerTurn,
} from "../src/index.js";
import {
  propertyKeys,
  strictJsonSchemaProblems,
} from "./strict-json-schema.js";

describe("company_lookup tool contract", () => {
  it("names the tool and caps it at ten lookups per turn", () => {
    expect(companyLookupToolName).toBe("company_lookup");
    expect(sourcingChatToolMaximumCompanyLookupsPerTurn).toBe(10);
  });

  it("takes a query of one to 200 characters and one to ten results", () => {
    const parse = (query: unknown, numResults: unknown) =>
      companyLookupToolArgumentsSchema.safeParse({ query, numResults }).success;
    expect(parse("Ramp", 5)).toBe(true);
    expect(parse("q".repeat(200), 10)).toBe(true);
    expect(parse("Ramp", 1)).toBe(true);
    expect(parse("", 5)).toBe(false);
    expect(parse("   ", 5)).toBe(false);
    expect(parse("q".repeat(201), 5)).toBe(false);
    expect(parse("Ramp", 0)).toBe(false);
    expect(parse("Ramp", 11)).toBe(false);
    expect(parse("Ramp", 2.5)).toBe(false);
    expect(parse(7, 5)).toBe(false);
  });

  it("holds the query to the wire-literal rule every stored value obeys", () => {
    for (const query of ["Ramp | Brex", "Ramp\nBrex", "Ramp\u0000"]) {
      expect(
        companyLookupToolArgumentsSchema.safeParse({ query, numResults: 5 })
          .success,
        JSON.stringify(query),
      ).toBe(false);
    }
    expect(
      companyLookupToolArgumentsSchema.parse({
        query: "  Ramp  ",
        numResults: 5,
      }).query,
    ).toBe("Ramp");
  });

  it("refuses an unknown or missing argument", () => {
    expect(
      companyLookupToolArgumentsSchema.safeParse({
        query: "Ramp",
        numResults: 5,
        kind: "company",
      }).success,
    ).toBe(false);
    expect(
      companyLookupToolArgumentsSchema.safeParse({ query: "Ramp" }).success,
    ).toBe(false);
  });

  it("pairs a strict, frozen JSON Schema with the zod bounds", () => {
    expect(strictJsonSchemaProblems(companyLookupToolJsonSchema)).toEqual([]);
    expect(Object.isFrozen(companyLookupToolJsonSchema)).toBe(true);
    expect(propertyKeys(companyLookupToolJsonSchema)).toEqual([
      "numResults",
      "query",
    ]);
    expect(companyLookupToolJsonSchema.properties.query).toEqual({
      maxLength: 200,
      minLength: 1,
      type: "string",
    });
    expect(companyLookupToolJsonSchema.properties.numResults).toEqual({
      maximum: 10,
      minimum: 1,
      type: "integer",
    });
  });
});

describe("deprecated Crust-era tools", () => {
  it("stay exported, so old turns still parse and the schemas keep their meaning", () => {
    expect([
      resolveToolName,
      previewPeopleToolName,
      exploreValuesToolName,
      findCompaniesToolName,
      estimateChecklistToolName,
    ]).toEqual([
      "resolve",
      "preview_people",
      "explore_values",
      "find_companies",
      "estimate_checklist",
    ]);
    expect(
      resolveToolArgumentsSchema.safeParse({
        kind: "company",
        queries: ["Ramp"],
      }).success,
    ).toBe(true);
    expect(
      exploreValuesToolArgumentsSchema.safeParse({
        field: "current_title",
        query: null,
      }).success,
    ).toBe(true);
    expect(
      findCompaniesToolArgumentsSchema.safeParse({
        filters: [{ field: "headcount", max: "500", min: "50", values: null }],
        limit: 10,
      }).success,
    ).toBe(true);
    for (const schema of [
      resolveToolJsonSchema,
      previewPeopleToolJsonSchema,
      exploreValuesToolJsonSchema,
      findCompaniesToolJsonSchema,
      estimateChecklistToolJsonSchema,
    ]) {
      expect(schema.type).toBe("object");
      expect(schema.additionalProperties).toBe(false);
    }
  });

  it("keep preview_people and estimate_checklist on the Crust-era specs", () => {
    const v2 = {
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
    expect(
      previewPeopleToolArgumentsSchema.safeParse({ sample: 3, spec: v2 })
        .success,
    ).toBe(false);
    expect(
      estimateChecklistToolArgumentsSchema.safeParse({ spec: v2 }).success,
    ).toBe(false);
  });
});
