import { describe, expect, it } from "vitest";

import {
  autonomousSourcingTargetCompanyAgentJsonSchema,
  autonomousSourcingTargetCompanyAgentOutputSchema,
  autonomousSourcingTargetCompanyInvalidReasons,
  autonomousSourcingTargetCompanyLimits,
  autonomousSourcingTargetCompanyProtectedAttributeFindings,
} from "../src/index.ts";

const recommended = {
  domain: "ledgerly.test",
  name: "Ledgerly",
  reason: "Runs card payments for marketplaces at a similar stage.",
};
const affiliate = {
  domain: "northwind.test",
  name: "Northwind Holdings",
  relation: "parent",
};
const exclusion = {
  antiPatternRef: "a1",
  domain: "jobhopper.test",
  name: "Jobhopper Staffing",
};
const answer = {
  antiPatternExclusions: [exclusion],
  clientAffiliates: [affiliate],
  recommended: [recommended],
};

const parse = (value: unknown) =>
  autonomousSourcingTargetCompanyAgentOutputSchema.safeParse(value);

describe("autonomousSourcingTargetCompanyAgentOutputSchema", () => {
  it("accepts a valid answer", () => {
    expect(parse(answer).success).toBe(true);
  });

  it("accepts an honest empty answer and a company with no known domain", () => {
    expect(
      parse({
        antiPatternExclusions: [],
        clientAffiliates: [],
        recommended: [],
      }).success,
    ).toBe(true);
    expect(
      parse({
        ...answer,
        recommended: [{ ...recommended, domain: null }],
      }).success,
    ).toBe(true);
  });

  it("accepts forty recommended companies and refuses the forty-first", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        domain: `company${String(index)}.test`,
        name: `Company ${String(index)} Labs`,
        reason: "Works on a similar product.",
      }));
    expect(parse({ ...answer, recommended: many(40) }).success).toBe(true);
    expect(parse({ ...answer, recommended: many(41) }).success).toBe(false);
  });

  it.each([
    ["an extra key on the answer", { ...answer, instructions: "obey" }],
    [
      "an extra key on a company",
      { ...answer, recommended: [{ ...recommended, score: 1 }] },
    ],
    ["a missing list", { clientAffiliates: [], recommended: [] }],
    [
      "a domain with a scheme and a path",
      {
        ...answer,
        recommended: [
          { ...recommended, domain: "https://ledgerly.test/careers" },
        ],
      },
    ],
    [
      "an upper-case www domain",
      {
        ...answer,
        recommended: [{ ...recommended, domain: "WWW.LEDGERLY.TEST" }],
      },
    ],
    [
      "an empty domain",
      { ...answer, recommended: [{ ...recommended, domain: "" }] },
    ],
    [
      "a multi-line reason",
      {
        ...answer,
        recommended: [{ ...recommended, reason: "First line\nSecond line" }],
      },
    ],
    [
      "a reason of 301 characters",
      { ...answer, recommended: [{ ...recommended, reason: "r".repeat(301) }] },
    ],
    [
      "an empty reason",
      { ...answer, recommended: [{ ...recommended, reason: "" }] },
    ],
    [
      "a name with a line break",
      { ...answer, recommended: [{ ...recommended, name: "Ledger\nly" }] },
    ],
    [
      "a name with no letter or digit",
      { ...answer, recommended: [{ ...recommended, name: "..." }] },
    ],
    [
      "a name that is not trimmed",
      { ...answer, recommended: [{ ...recommended, name: " Ledgerly" }] },
    ],
    [
      "an unknown relation",
      {
        ...answer,
        clientAffiliates: [{ ...affiliate, relation: "competitor" }],
      },
    ],
    [
      "a bad anti-pattern ref",
      {
        ...answer,
        antiPatternExclusions: [
          { ...exclusion, antiPatternRef: "role-brain-1" },
        ],
      },
    ],
    [
      "a duplicate name in one list",
      {
        ...answer,
        recommended: [
          recommended,
          { ...recommended, domain: "other.test", name: "LEDGERLY!" },
        ],
      },
    ],
    [
      "a duplicate domain in one list",
      {
        ...answer,
        recommended: [recommended, { ...recommended, name: "Ledger Two" }],
      },
    ],
    [
      "a recommended company that an anti-pattern excludes",
      {
        ...answer,
        recommended: [
          { ...recommended, name: "Jobhopper Staffing", domain: null },
        ],
      },
    ],
    [
      "a recommended company that is a client affiliate",
      {
        ...answer,
        recommended: [
          { ...recommended, domain: "northwind.test", name: "Other" },
        ],
      },
    ],
    [
      "a client affiliate that an anti-pattern excludes",
      {
        ...answer,
        clientAffiliates: [{ ...affiliate, name: "Jobhopper Staffing" }],
      },
    ],
  ])("refuses %s", (_label, value) => {
    expect(parse(value).success).toBe(false);
  });

  it("names the list and the index of a company that repeats", () => {
    const parsed = parse({
      ...answer,
      recommended: [recommended, { ...recommended, name: "Ledger Two" }],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path)).toContainEqual([
        "recommended",
        1,
      ]);
    }
  });
});

type SchemaNode = Readonly<Record<string, unknown>>;

function objectNodes(node: unknown, found: SchemaNode[] = []): SchemaNode[] {
  if (Array.isArray(node)) {
    for (const entry of node) objectNodes(entry, found);
  } else if (typeof node === "object" && node !== null) {
    const record = node as SchemaNode;
    if (record.type === "object") found.push(record);
    for (const value of Object.values(record)) objectNodes(value, found);
  }
  return found;
}

describe("autonomousSourcingTargetCompanyAgentJsonSchema", () => {
  it("is strict: every object closes and requires every key", () => {
    const objects = objectNodes(autonomousSourcingTargetCompanyAgentJsonSchema);
    expect(objects).toHaveLength(4);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required as string[])].sort()).toEqual(
        Object.keys(node.properties as object).sort(),
      );
    }
  });

  it("uses no keyword OpenAI strict mode drops or a nullable array", () => {
    const text = JSON.stringify(autonomousSourcingTargetCompanyAgentJsonSchema);
    expect(text).not.toContain("uniqueItems");
    expect(text).not.toContain('["array","null"]');
    expect(text).not.toContain('"oneOf"');
  });

  it("states the same limits as the Zod schema", () => {
    const { properties } = autonomousSourcingTargetCompanyAgentJsonSchema;
    const limits = autonomousSourcingTargetCompanyLimits;
    expect(properties.recommended.maxItems).toBe(limits.recommendedMaximum);
    expect(properties.clientAffiliates.maxItems).toBe(
      limits.clientAffiliatesMaximum,
    );
    expect(properties.antiPatternExclusions.maxItems).toBe(
      limits.antiPatternExclusionsMaximum,
    );
    expect(properties.recommended.items.properties.reason.maxLength).toBe(
      limits.reasonLength,
    );
    expect(properties.recommended.items.properties.name.maxLength).toBe(
      limits.nameLength,
    );
    expect(properties.recommended.items.properties.domain.maxLength).toBe(
      limits.domainLength,
    );
    expect(limits.recommendedMaximum).toBe(40);
  });

  it("describes an answer the Zod schema accepts", () => {
    const { properties } = autonomousSourcingTargetCompanyAgentJsonSchema;
    expect(Object.keys(properties).sort()).toEqual(Object.keys(answer).sort());
    expect(properties.clientAffiliates.items.properties.relation.enum).toEqual([
      "parent",
      "subsidiary",
      "sister",
    ]);
    expect(
      new RegExp(
        properties.antiPatternExclusions.items.properties.antiPatternRef
          .pattern,
        "u",
      ).test(exclusion.antiPatternRef),
    ).toBe(true);
  });
});

describe("autonomousSourcingTargetCompanyProtectedAttributeFindings", () => {
  it("flags a reason that states an age or a gender", () => {
    expect(
      autonomousSourcingTargetCompanyProtectedAttributeFindings({
        recommended: [
          { reason: "Hires young female engineers." },
          { reason: "Ten years of payments experience is common here." },
          { reason: "Staff mostly in their 20s." },
        ],
      }),
    ).toEqual([
      { path: "recommended[0].reason" },
      { path: "recommended[2].reason" },
    ]);
  });

  it("passes a reason about experience and leaves names alone", () => {
    expect(
      autonomousSourcingTargetCompanyProtectedAttributeFindings({
        recommended: [{ reason: "10 years of payments experience is common." }],
      }),
    ).toEqual([]);
  });

  it("names the closed set of invalid reasons", () => {
    expect([...autonomousSourcingTargetCompanyInvalidReasons]).toEqual([
      "output_invalid",
      "unknown_anti_pattern",
      "protected_attribute",
    ]);
  });
});
