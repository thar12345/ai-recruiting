import { describe, expect, it } from "vitest";

import {
  contextFactQuoteMinimumCharacters,
  contextFactStoredQuotesPerFactMaximum,
  groundContextExtractionWindow,
  mergeContextExtractionFacts,
  type ContextExtractionDraftFact,
  type ContextExtractionWindowInput,
  type GroundedContextFact,
} from "../src/index.js";

const roleId = "11111111-1111-4111-8111-111111111111";
const otherRoleId = "22222222-2222-4222-8222-222222222222";

const segmentOne =
  "We sell to  mid-size\nlogistics firms.\tThe CTO said: “we don’t ship on Fridays” and it stuck.";
const segmentTwo = "Hiring plan: two backend engineers by March.";
const segmentFour = "Outside the window, the founders met in 2019.";

function input(
  overrides: Partial<ContextExtractionWindowInput> = {},
): ContextExtractionWindowInput {
  return {
    itemScope: "company",
    itemRoleId: null,
    roleRefs: new Map([["role_1", roleId]]),
    segments: new Map<number, string | null>([
      [1, segmentOne],
      [2, segmentTwo],
      [3, null],
      [4, segmentFour],
    ]),
    firstPosition: 1,
    lastPosition: 3,
    ...overrides,
  };
}

function fact(
  overrides: Partial<ContextExtractionDraftFact> = {},
): ContextExtractionDraftFact {
  return {
    scope: "company",
    roleRef: null,
    section: "customers_and_business_model",
    subject: "organisation",
    statement: "They sell to mid-size logistics firms.",
    quotes: [{ segment: 1, text: "We sell to mid-size logistics firms." }],
    ...overrides,
  };
}

function kept(facts: readonly ContextExtractionDraftFact[], i = input()) {
  return groundContextExtractionWindow(facts, i);
}

describe("quote check", () => {
  it("keeps a fact whose quote is word for word in the named segment", () => {
    const result = kept([fact()]);
    expect(result.facts).toHaveLength(1);
    expect(result.facts[0]?.quotes).toEqual([
      { segmentPosition: 1, quote: "We sell to mid-size logistics firms." },
    ]);
    expect(result.counts).toEqual({
      returned: 1,
      unquoted: 0,
      scope: 0,
      privateIndividual: 0,
      duplicate: 0,
    });
  });

  it("matches across newlines, tabs, non-breaking spaces and repeated spaces", () => {
    const result = kept([
      fact({
        quotes: [{ segment: 1, text: "mid-size  logistics\nfirms.\tThe CTO" }],
      }),
    ]);
    expect(result.facts[0]?.quotes[0]?.quote).toBe(
      "mid-size logistics firms. The CTO",
    );
  });

  it("matches curly quotes against straight ones and the other way round", () => {
    const straight = kept([
      fact({
        quotes: [
          { segment: 1, text: `The CTO said: "we don't ship on Fridays"` },
        ],
      }),
    ]);
    expect(straight.facts).toHaveLength(1);
    const curly = kept(
      [
        fact({
          quotes: [
            { segment: 1, text: "The CTO said: “we don’t ship on Fridays”" },
          ],
        }),
      ],
      input({
        segments: new Map([
          [1, `The CTO said: "we don't ship on Fridays" and it stuck.`],
        ]),
      }),
    );
    expect(curly.facts).toHaveLength(1);
  });

  it("drops a fact whose quote changes one word", () => {
    const result = kept([
      fact({
        quotes: [{ segment: 1, text: "We sell to large logistics firms." }],
      }),
    ]);
    expect(result.facts).toHaveLength(0);
    expect(result.counts.unquoted).toBe(1);
  });

  it("is case sensitive", () => {
    const result = kept([
      fact({
        quotes: [{ segment: 1, text: "we sell to mid-size logistics firms." }],
      }),
    ]);
    expect(result.counts.unquoted).toBe(1);
  });

  it("drops a quote that is in another segment than the one it names", () => {
    const result = kept([
      fact({
        quotes: [{ segment: 2, text: "We sell to mid-size logistics firms." }],
      }),
    ]);
    expect(result.counts.unquoted).toBe(1);
  });

  it("drops a quote whose segment is outside the window, even when the text is real", () => {
    const result = kept([
      fact({
        quotes: [
          { segment: 4, text: "the founders met in 2019." },
          { segment: 0, text: "We sell to mid-size logistics firms." },
        ],
      }),
    ]);
    expect(result.counts.unquoted).toBe(1);
  });

  it("drops a quote of a segment whose text was removed or is unknown", () => {
    const result = kept([
      fact({
        quotes: [
          { segment: 3, text: "any text at all, long enough" },
          { segment: 3.5, text: "We sell to mid-size logistics firms." },
        ],
      }),
    ]);
    expect(result.counts.unquoted).toBe(1);
    const unknown = kept(
      [
        fact({
          quotes: [
            { segment: 3, text: "We sell to mid-size logistics firms." },
          ],
        }),
      ],
      input({ segments: new Map([[1, segmentOne]]) }),
    );
    expect(unknown.counts.unquoted).toBe(1);
  });

  it("drops a quote shorter than the minimum or longer than the maximum", () => {
    const shortQuote = "Hiring plan";
    expect(shortQuote.length).toBeLessThan(contextFactQuoteMinimumCharacters);
    const tooShort = kept([
      fact({ quotes: [{ segment: 2, text: shortQuote }] }),
    ]);
    expect(tooShort.counts.unquoted).toBe(1);
    const long = "word ".repeat(130).trim();
    const tooLong = kept(
      [fact({ quotes: [{ segment: 1, text: long }] })],
      input({ segments: new Map([[1, long]]) }),
    );
    expect(tooLong.counts.unquoted).toBe(1);
  });

  it("keeps the good quote of a fact and drops the bad one", () => {
    const result = kept([
      fact({
        quotes: [
          { segment: 1, text: "We sell to large logistics firms." },
          { segment: 2, text: "two backend engineers by March." },
          { segment: 2, text: "two  backend engineers by March." },
        ],
      }),
    ]);
    expect(result.facts[0]?.quotes).toEqual([
      { segmentPosition: 2, quote: "two backend engineers by March." },
    ]);
  });
});

describe("scope, section and Role reference", () => {
  it("drops a Company fact that names a Role", () => {
    const result = kept([fact({ roleRef: "role_1" })]);
    expect(result.counts.scope).toBe(1);
    expect(result.facts).toHaveLength(0);
  });

  it("drops a Role fact whose reference was not given", () => {
    const result = kept([
      fact({
        scope: "role",
        roleRef: "role_9",
        section: "must_have",
        statement: "Two backend engineers by March.",
        quotes: [{ segment: 2, text: "two backend engineers by March." }],
      }),
    ]);
    expect(result.counts.scope).toBe(1);
  });

  it("drops a Role fact with no reference", () => {
    const result = kept([
      fact({ scope: "role", roleRef: null, section: "must_have" }),
    ]);
    expect(result.counts.scope).toBe(1);
  });

  it("maps a known reference to the Role it stands for", () => {
    const result = kept([
      fact({
        scope: "role",
        roleRef: "role_1",
        section: "must_have",
        statement: "Two backend engineers by March.",
        quotes: [{ segment: 2, text: "two backend engineers by March." }],
      }),
    ]);
    expect(result.facts[0]).toMatchObject({
      scope: "role",
      roleId,
      sectionKey: "must_have",
    });
  });

  it("drops a section of the other scope", () => {
    const companyWithRoleSection = kept([fact({ section: "must_have" })]);
    expect(companyWithRoleSection.counts.scope).toBe(1);
    const roleWithCompanySection = kept([
      fact({
        scope: "role",
        roleRef: "role_1",
        section: "what_they_do",
      }),
    ]);
    expect(roleWithCompanySection.counts.scope).toBe(1);
  });

  it("holds a Role item to its own Role", () => {
    const roleItem = input({
      itemScope: "role",
      itemRoleId: roleId,
      roleRefs: new Map([
        ["role_1", roleId],
        ["role_2", otherRoleId],
      ]),
    });
    const own = kept(
      [
        fact({
          scope: "role",
          roleRef: "role_1",
          section: "must_have",
          statement: "Two backend engineers by March.",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
      ],
      roleItem,
    );
    expect(own.facts).toHaveLength(1);
    const foreign = kept(
      [
        fact({
          scope: "role",
          roleRef: "role_2",
          section: "must_have",
          statement: "Two backend engineers by March.",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
      ],
      roleItem,
    );
    expect(foreign.counts.scope).toBe(1);
    const company = kept([fact()], roleItem);
    expect(company.facts).toHaveLength(1);
  });

  it("drops an unusable statement as scope", () => {
    expect(kept([fact({ statement: "   " })]).counts.scope).toBe(1);
    expect(kept([fact({ statement: "x".repeat(401) })]).counts.scope).toBe(1);
    expect(kept([fact({ statement: "bad\u0007text" })]).counts.scope).toBe(1);
    expect(kept([fact({ statement: "x".repeat(400) })]).facts).toHaveLength(1);
  });

  it("stores the statement normalized", () => {
    const result = kept([fact({ statement: "  They   sell\tto logistics. " })]);
    expect(result.facts[0]?.statement).toBe("They sell to logistics.");
  });
});

describe("private individuals", () => {
  it("drops a fact about a private individual even with a real quote", () => {
    const result = kept([fact({ subject: "private_individual" })]);
    expect(result.facts).toHaveLength(0);
    expect(result.counts.privateIndividual).toBe(1);
  });

  it("keeps a fact about leadership", () => {
    const result = kept([
      fact({
        section: "founders_and_team",
        subject: "leadership",
        statement: "The CTO does not ship on Fridays.",
        quotes: [{ segment: 1, text: "we don’t ship on Fridays" }],
      }),
    ]);
    expect(result.facts[0]?.subject).toBe("leadership");
  });
});

describe("merge of exact duplicates", () => {
  const base: GroundedContextFact = {
    scope: "company",
    roleId: null,
    sectionKey: "what_they_do",
    subject: "organisation",
    statement: "They sell freight software.",
    quotes: [{ segmentPosition: 1, quote: "freight software for carriers" }],
  };

  it("merges a repeat inside one window and counts it", () => {
    const result = kept([
      fact({ statement: "They sell to mid-size logistics firms." }),
      fact({
        statement: "THEY sell to mid-size logistics firms.",
        quotes: [{ segment: 2, text: "two backend engineers by March." }],
      }),
    ]);
    expect(result.facts).toHaveLength(1);
    expect(result.facts[0]?.quotes).toHaveLength(2);
    expect(result.counts.duplicate).toBe(1);
  });

  it("does not merge facts of another Role or section", () => {
    const merged = mergeContextExtractionFacts([
      base,
      { ...base, roleId },
      { ...base, sectionKey: "competitors" },
    ]);
    expect(merged.facts).toHaveLength(3);
    expect(merged.duplicateCount).toBe(0);
  });

  it("unions the quotes of a repeat from another window and caps them", () => {
    const quotes = (from: number) =>
      Array.from({ length: 4 }, (_, index) => ({
        segmentPosition: from + index,
        quote: `quote number ${from + index}`,
      }));
    const merged = mergeContextExtractionFacts([
      { ...base, quotes: quotes(1) },
      { ...base, quotes: [...quotes(3), ...quotes(1)] },
    ]);
    expect(merged.duplicateCount).toBe(1);
    expect(merged.facts[0]?.quotes).toHaveLength(
      contextFactStoredQuotesPerFactMaximum,
    );
    expect(
      merged.facts[0]?.quotes.map((quote) => quote.segmentPosition),
    ).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("counts", () => {
  it("add up to the facts returned", () => {
    const facts: ContextExtractionDraftFact[] = [
      fact(),
      fact(),
      fact({ subject: "private_individual" }),
      fact({ roleRef: "role_1" }),
      fact({ quotes: [{ segment: 1, text: "We sell to other firms." }] }),
      fact({
        statement: "Another.",
        quotes: [{ segment: 2, text: "two backend engineers by March." }],
      }),
    ];
    const result = kept(facts);
    const { returned, ...drops } = result.counts;
    expect(returned).toBe(6);
    expect(
      result.facts.length + Object.values(drops).reduce((a, b) => a + b, 0),
    ).toBe(returned);
    expect(drops).toEqual({
      unquoted: 1,
      scope: 1,
      privateIndividual: 1,
      duplicate: 1,
    });
  });
});
