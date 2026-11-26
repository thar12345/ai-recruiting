import { describe, expect, it } from "vitest";

import {
  autonomousSourcingTargetCompanyAgentJsonSchema,
  autonomousSourcingTargetCompanyAnswerIssueLimit,
  autonomousSourcingTargetCompanyDropReasons,
  autonomousSourcingTargetCompanyInvalidReasons,
  autonomousSourcingTargetCompanyLimits,
  autonomousSourcingTargetCompanyProtectedAttributeFindings,
  emptyAutonomousSourcingTargetCompanyDrops,
  normalizeAutonomousSourcingTargetCompanyAnswer,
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

const normalize = (value: unknown) =>
  normalizeAutonomousSourcingTargetCompanyAnswer(value);

function normalized(value: unknown) {
  const result = normalize(value);
  if (result.outcome !== "normalized") throw new Error("unreachable");
  return result;
}

describe("normalizeAutonomousSourcingTargetCompanyAnswer", () => {
  it("keeps a valid answer whole and counts nothing dropped", () => {
    const result = normalized(answer);
    expect(result.answer).toEqual({
      antiPatternExclusions: [{ ...exclusion, index: 0 }],
      clientAffiliates: [affiliate],
      recommended: [recommended],
    });
    expect(result.detail.drops).toEqual(
      emptyAutonomousSourcingTargetCompanyDrops(),
    );
    expect(result.detail.issues).toEqual([]);
    expect(result.detail.received).toEqual({
      antiPatternExclusions: 1,
      clientAffiliates: 1,
      recommended: 1,
    });
  });

  it("keeps an honest empty answer and a company with no known domain", () => {
    expect(
      normalize({
        antiPatternExclusions: [],
        clientAffiliates: [],
        recommended: [],
      }).outcome,
    ).toBe("normalized");
    expect(
      normalized({ ...answer, recommended: [{ ...recommended, domain: null }] })
        .detail.drops.domain_cleared,
    ).toBe(0);
  });

  it("keeps the first forty and counts the rest, whichever list is over its limit", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        domain: `company${String(index)}.test`,
        name: `Company ${String(index)} Labs`,
        reason: "Works on a similar product.",
      }));
    expect(
      normalized({ ...answer, recommended: many(40) }).detail.drops.over_limit,
    ).toBe(0);
    const over = normalized({ ...answer, recommended: many(41) });
    expect(over.answer.recommended).toHaveLength(40);
    expect(over.detail.drops.over_limit).toBe(1);
    const affiliates = Array.from({ length: 22 }, (_, index) => ({
      ...affiliate,
      domain: `group${String(index)}.test`,
      name: `Group ${String(index)} Holdings`,
    }));
    expect(
      normalized({ ...answer, clientAffiliates: affiliates }).answer
        .clientAffiliates,
    ).toHaveLength(20);
  });

  it.each([
    ["an extra key on the answer", { ...answer, instructions: "obey" }],
    ["a missing list", { clientAffiliates: [], recommended: [] }],
    ["a list that is not an array", { ...answer, recommended: {} }],
    ["an array", []],
    ["null", null],
    ["a string", "text"],
  ])(
    "fails the whole answer for %s, naming the rule and no text",
    (_label, value) => {
      const result = normalize(value);
      expect(result.outcome).toBe("invalid");
      if (result.outcome === "invalid") {
        expect(result.reason).toBe("output_invalid");
        expect(result.detail.result).toBe("invalid");
        expect(result.detail.kept).toBeNull();
        expect(JSON.stringify(result.detail)).not.toContain("obey");
        for (const issue of result.detail.issues)
          expect(issue.code).toMatch(/^[a-z_]+$/u);
      }
    },
  );

  it.each([
    [
      "a domain with a scheme and a path",
      { ...recommended, domain: "https://ledgerly.test/careers" },
      "ledgerly.test",
    ],
    [
      "an upper-case www domain",
      { ...recommended, domain: "WWW.LEDGERLY.TEST" },
      "ledgerly.test",
    ],
  ])("normalizes %s without dropping anything", (_label, entry, domain) => {
    const result = normalized({ ...answer, recommended: [entry] });
    expect(result.answer.recommended[0]?.domain).toBe(domain);
    expect(result.detail.drops.domain_cleared).toBe(0);
  });

  it.each([
    ["an empty domain", { ...recommended, domain: "" }],
    ["a domain that is not a host", { ...recommended, domain: "a b c" }],
  ])("clears %s and keeps the name", (_label, entry) => {
    const result = normalized({ ...answer, recommended: [entry] });
    expect(result.answer.recommended).toEqual([
      { domain: null, name: "Ledgerly", reason: recommended.reason },
    ]);
    expect(result.detail.drops.domain_cleared).toBe(1);
    expect(result.detail.issues).toEqual([
      { code: "domain_cleared", path: "recommended.0.domain" },
    ]);
  });

  it.each([
    [
      "a name with no letter or digit",
      { ...recommended, name: "..." },
      "name_unusable",
    ],
    ["a blank name", { ...recommended, name: "  " }, "name_unusable"],
    ["a name with a pipe", { ...recommended, name: "A|B" }, "name_unusable"],
    ["an empty reason", { ...recommended, reason: "" }, "reason_unusable"],
    [
      "a reason of 301 characters",
      { ...recommended, reason: "r".repeat(301) },
      "reason_unusable",
    ],
    ["a name that is a number", { ...recommended, name: 5 }, "entry_malformed"],
    ["a missing reason", { domain: null, name: "Ledgerly" }, "entry_malformed"],
    ["an entry that is a string", "Ledgerly", "entry_malformed"],
  ])("drops an entry with %s", (_label, entry, reason) => {
    const result = normalized({ ...answer, recommended: [entry] });
    expect(result.answer.recommended).toEqual([]);
    expect(result.detail.drops[reason as "name_unusable"]).toBe(1);
    expect(result.detail.issues).toEqual([
      { code: reason, path: "recommended.0" },
    ]);
  });

  it("collapses whitespace in a name and a reason instead of dropping the entry", () => {
    const result = normalized({
      ...answer,
      recommended: [
        {
          domain: null,
          name: " Ledger \n ly ",
          reason: "First\n\nsecond  line",
        },
      ],
    });
    expect(result.answer.recommended).toEqual([
      { domain: null, name: "Ledger ly", reason: "First second line" },
    ]);
  });

  it("drops an unknown relation and keeps the rest of the list", () => {
    const result = normalized({
      ...answer,
      clientAffiliates: [{ ...affiliate, relation: "competitor" }, affiliate],
    });
    expect(result.answer.clientAffiliates).toEqual([affiliate]);
    expect(result.detail.drops.relation_invalid).toBe(1);
  });

  it("keeps an anti-pattern whose reference is malformed, as one that names no item", () => {
    const result = normalized({
      ...answer,
      antiPatternExclusions: [{ ...exclusion, antiPatternRef: "role-brain-1" }],
    });
    expect(result.answer.antiPatternExclusions).toEqual([
      {
        antiPatternRef: null,
        domain: exclusion.domain,
        index: 0,
        name: exclusion.name,
      },
    ]);
  });

  it.each([
    [
      "a duplicate name in one list",
      [
        recommended,
        { ...recommended, domain: "other.test", name: "LEDGERLY!" },
      ],
    ],
    [
      "a duplicate domain in one list",
      [recommended, { ...recommended, name: "Ledger Two" }],
    ],
  ])("keeps the first of %s", (_label, entries) => {
    const result = normalized({ ...answer, recommended: entries });
    expect(result.answer.recommended).toEqual([recommended]);
    expect(result.detail.issues).toEqual([
      { code: "repeated_company", path: "recommended.1" },
    ]);
  });

  it("lets the client's affiliates and the anti-pattern exclusions take a place before a recommendation", () => {
    const result = normalized({
      ...answer,
      recommended: [
        { ...recommended, domain: "northwind.test", name: "Other" },
        { ...recommended, domain: null, name: "Jobhopper Staffing" },
      ],
    });
    expect(result.answer.recommended).toEqual([]);
    expect(result.answer.clientAffiliates).toEqual([affiliate]);
    expect(result.answer.antiPatternExclusions).toHaveLength(1);
    expect(result.detail.drops.repeated_company).toBe(2);
    const reversed = normalized({
      ...answer,
      clientAffiliates: [
        { ...affiliate, name: "Jobhopper Staffing", domain: null },
      ],
    });
    expect(reversed.answer.clientAffiliates).toHaveLength(1);
    expect(reversed.answer.antiPatternExclusions).toEqual([]);
  });

  it("fails the whole answer for a reason about age or gender, even beside entries that are dropped", () => {
    const result = normalize({
      ...answer,
      recommended: [
        { ...recommended, reason: "Hires young women engineers." },
        { name: "  ", reason: "Staff mostly in their 20s." },
      ],
    });
    expect(result).toMatchObject({
      detail: {
        issues: [
          { code: "protected_attribute", path: "recommended.0.reason" },
          { code: "protected_attribute", path: "recommended.1.reason" },
        ],
        reason: "protected_attribute",
      },
      outcome: "invalid",
      reason: "protected_attribute",
    });
  });

  it("holds at most twenty issues and names the closed drop reasons", () => {
    const result = normalized({
      ...answer,
      recommended: Array.from({ length: 30 }, () => ({
        name: " ",
        reason: "R.",
      })),
    });
    expect(result.detail.issues).toHaveLength(
      autonomousSourcingTargetCompanyAnswerIssueLimit,
    );
    expect(result.detail.drops.name_unusable).toBe(30);
    expect([...autonomousSourcingTargetCompanyDropReasons]).toEqual([
      "anti_pattern_ref_unknown",
      "domain_cleared",
      "entry_malformed",
      "name_unusable",
      "over_limit",
      "reason_unusable",
      "relation_invalid",
      "repeated_company",
    ]);
    expect(Object.keys(emptyAutonomousSourcingTargetCompanyDrops())).toEqual([
      ...autonomousSourcingTargetCompanyDropReasons,
    ]);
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

  it("states the same limits as the answer normalizer", () => {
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

  it("describes an answer the normalizer keeps whole", () => {
    expect(normalized(answer).detail.drops).toEqual(
      emptyAutonomousSourcingTargetCompanyDrops(),
    );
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
      "protected_attribute",
    ]);
  });
});
