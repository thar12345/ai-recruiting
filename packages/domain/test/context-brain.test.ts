import { describe, expect, it } from "vitest";

import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextBrainSectionsFor,
  contextBrainSegmentKey,
  contextQuoteAppearsInSegment,
  deriveContextBrainStableKey,
  groundContextBrainDraft,
  isContextBrainStableKey,
  normalizeContextBrainItemText,
  normalizeContextQuoteText,
  type ContextBrainCarriedMemberItem,
  type ContextBrainDraft,
  type ContextBrainDraftEvidence,
  type ContextBrainDraftItem,
  type ContextBrainSection,
  type ContextBrainSegmentTexts,
} from "../src/index.js";

const itemId = "11111111-1111-4111-8111-111111111111";
const otherItemId = "22222222-2222-4222-8222-222222222222";
const memberId = "33333333-3333-4333-8333-333333333333";
const key = (character: string) => character.repeat(32);

const segmentText =
  "We sell to  mid-size\nlogistics firms.\tThe CTO said: “we don’t ship on Fridays” and it stuck.";

function segments(): ContextBrainSegmentTexts {
  return new Map<string, string | null>([
    [contextBrainSegmentKey(itemId, 1), segmentText],
    [contextBrainSegmentKey(itemId, 2), null],
    [contextBrainSegmentKey(otherItemId, 1), "Plain second item text."],
  ]);
}

function cite(quote: string, position = 1): ContextBrainDraftEvidence {
  return {
    kind: "context_segment",
    contextItemId: itemId,
    segmentPosition: position,
    quote,
  };
}

function composed(
  overrides: Partial<ContextBrainDraftItem> = {},
): ContextBrainDraftItem {
  return {
    sectionKey: "what_they_do",
    text: "Sells to mid-size logistics firms",
    origin: "composed",
    stableKey: key("a"),
    pinned: false,
    evidence: [cite("mid-size logistics firms")],
    ...overrides,
  };
}

function carriedMember(
  overrides: Partial<ContextBrainCarriedMemberItem> = {},
): ContextBrainCarriedMemberItem {
  return {
    sectionKey: "what_they_do",
    stableKey: key("a"),
    text: "Sells to mid-size logistics firms",
    pinned: true,
    memberId,
    ...overrides,
  };
}

function draft(
  items: readonly ContextBrainDraftItem[],
  overrides: Partial<ContextBrainDraft> = {},
): ContextBrainDraft {
  return { scope: "company", items, seniorityBand: null, ...overrides };
}

describe("the quote rule", () => {
  it("accepts an exact quote", () => {
    expect(
      contextQuoteAppearsInSegment(
        "mid-size logistics firms.",
        "We sell to mid-size logistics firms.",
      ),
    ).toBe(true);
    expect(
      contextQuoteAppearsInSegment("Mid-size logistics firms.", segmentText),
    ).toBe(false);
  });

  it("ignores differences in white space, across newlines, tabs, no-break spaces and repeats", () => {
    expect(
      contextQuoteAppearsInSegment(
        "mid-size logistics firms. The CTO",
        segmentText,
      ),
    ).toBe(true);
    expect(
      contextQuoteAppearsInSegment(
        "mid-size  logistics\n\nfirms.",
        segmentText,
      ),
    ).toBe(true);
    expect(
      contextQuoteAppearsInSegment("  firms. The CTO  ", segmentText),
    ).toBe(true);
  });

  it("reads curly quotes as straight ones in both directions", () => {
    expect(
      contextQuoteAppearsInSegment(
        `said: "we don't ship on Fridays"`,
        segmentText,
      ),
    ).toBe(true);
    expect(
      contextQuoteAppearsInSegment(
        "said: “we don’t ship on Fridays”",
        `said: "we don't ship on Fridays"`,
      ),
    ).toBe(true);
    expect(contextQuoteAppearsInSegment("don‘t", "don't")).toBe(true);
    expect(contextQuoteAppearsInSegment("„word‟", `"word"`)).toBe(true);
  });

  it("fails when one word changes", () => {
    expect(
      contextQuoteAppearsInSegment("mid-size shipping firms", segmentText),
    ).toBe(false);
    expect(
      contextQuoteAppearsInSegment(
        "We sell to large logistics firms",
        segmentText,
      ),
    ).toBe(false);
  });

  it("is case sensitive and never matches a null segment or an empty quote", () => {
    expect(
      contextQuoteAppearsInSegment("MID-SIZE logistics", segmentText),
    ).toBe(false);
    expect(contextQuoteAppearsInSegment("anything", null)).toBe(false);
    expect(contextQuoteAppearsInSegment(" \n\t ", segmentText)).toBe(false);
    expect(contextQuoteAppearsInSegment("", segmentText)).toBe(false);
  });

  it("normalizes a quote to the form the store keeps", () => {
    expect(normalizeContextQuoteText("  “a b”\n")).toBe('"a b"');
    expect(normalizeContextQuoteText("﻿x　y")).toBe("x y");
  });
});

describe("item text and stable keys", () => {
  it("normalizes item text to NFC with single spaces and trimmed ends", () => {
    expect(normalizeContextBrainItemText("  Café  menu\n")).toBe("Café menu");
  });

  it("gives the same key to white-space and case variants of one fact", async () => {
    const first = await deriveContextBrainStableKey(
      "what_they_do",
      "Sells to mid-size logistics firms",
    );
    const second = await deriveContextBrainStableKey(
      "what_they_do",
      "  sells to   MID-SIZE logistics firms ",
    );
    expect(second).toBe(first);
  });

  it("gives a different key per section and per text, in the stored format", async () => {
    const base = await deriveContextBrainStableKey(
      "what_they_do",
      "Same words",
    );
    expect(
      await deriveContextBrainStableKey("selling_points", "Same words"),
    ).not.toBe(base);
    expect(
      await deriveContextBrainStableKey("what_they_do", "Other words"),
    ).not.toBe(base);
    expect(isContextBrainStableKey(base)).toBe(true);
    expect(base).toMatch(/^[a-f0-9]{32}$/u);
    expect(isContextBrainStableKey("ABC")).toBe(false);
    expect(isContextBrainStableKey(key("A"))).toBe(false);
    expect(isContextBrainStableKey(5)).toBe(false);
  });
});

describe("groundContextBrainDraft", () => {
  it("keeps a grounded item and stores the normalized quote", () => {
    const result = groundContextBrainDraft(
      draft([composed({ evidence: [cite("firms.  The\nCTO")] })]),
      segments(),
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      sectionKey: "what_they_do",
      position: 1,
      origin: "composed",
      pinned: false,
    });
    expect(result.items[0]!.evidence).toEqual([
      {
        position: 1,
        kind: "context_segment",
        contextItemId: itemId,
        segmentPosition: 1,
        quote: "firms. The CTO",
        webUrl: null,
        webTitle: null,
        webPublisher: null,
        memberId: null,
      },
    ]);
    expect(result.dropped).toEqual({ ungrounded: 0, duplicate: 0, invalid: 0 });
  });

  it("lists every section of the scope in catalogue order, covered only when an item is kept", () => {
    const result = groundContextBrainDraft(
      draft([composed({ sectionKey: "selling_points", stableKey: key("b") })]),
      segments(),
    );
    expect(result.sections.map((section) => section.sectionKey)).toEqual([
      ...contextBrainCompanySections,
    ]);
    expect(
      result.sections.filter((section) => section.coverage === "covered"),
    ).toEqual([{ sectionKey: "selling_points", coverage: "covered" }]);
    expect(contextBrainSectionsFor("role")).toEqual([
      ...contextBrainRoleSections,
    ]);
  });

  it("drops an item with no evidence, with a changed word, with an unknown or removed segment", () => {
    const result = groundContextBrainDraft(
      draft([
        composed({ stableKey: key("1"), evidence: [] }),
        composed({
          text: "Changed word",
          stableKey: key("2"),
          evidence: [cite("mid-size shipping firms")],
        }),
        composed({
          text: "Unknown segment",
          stableKey: key("3"),
          evidence: [cite("mid-size logistics firms", 9)],
        }),
        composed({
          text: "Removed segment",
          stableKey: key("4"),
          evidence: [cite("anything", 2)],
        }),
      ]),
      segments(),
    );
    expect(result.items).toEqual([]);
    expect(result.dropped).toEqual({ ungrounded: 4, duplicate: 0, invalid: 0 });
    expect(
      result.sections.every((section) => section.coverage === "not_covered"),
    ).toBe(true);
  });

  it("keeps only the evidence that holds up", () => {
    const result = groundContextBrainDraft(
      draft([
        composed({
          evidence: [
            cite("not in the segment"),
            cite("logistics firms"),
            cite("logistics firms"),
          ],
        }),
      ]),
      segments(),
    );
    expect(result.items[0]!.evidence.map((row) => row.quote)).toEqual([
      "logistics firms",
    ]);
  });

  it("accepts a web source on a Company Brain only, with a normal-form address", () => {
    const web: ContextBrainDraftEvidence = {
      kind: "web_source",
      url: "https://example.test/about",
      title: "  About   Example ",
      publisher: "example.test",
    };
    const company = groundContextBrainDraft(
      draft([composed({ evidence: [web] })]),
      segments(),
    );
    expect(company.items[0]!.evidence[0]).toMatchObject({
      kind: "web_source",
      webUrl: "https://example.test/about",
      webTitle: "About Example",
      webPublisher: "example.test",
      quote: null,
    });
    const role = groundContextBrainDraft(
      draft([composed({ sectionKey: "must_have", evidence: [web] })], {
        scope: "role",
      }),
      segments(),
    );
    expect(role.items).toEqual([]);
    expect(role.dropped.ungrounded).toBe(1);
    for (const bad of [
      { ...web, url: "http://example.test/about" },
      { ...web, url: "https://example.test/about#top" },
      { ...web, url: "https://example.test:443/about" },
      { ...web, url: "https://www.linkedin.com/in/someone" },
      { ...web, title: "  " },
      { ...web, title: "x".repeat(301) },
      { ...web, title: "Mail jane@example.test" },
      { ...web, publisher: "Example Inc" },
      { ...web, publisher: "" },
    ])
      expect(
        groundContextBrainDraft(
          draft([composed({ evidence: [bad] })]),
          segments(),
        ).items,
      ).toEqual([]);
  });

  it("applies the Member rules: one statement, nothing else, and none on a composed item", () => {
    const statement: ContextBrainDraftEvidence = {
      kind: "member_statement",
      memberId,
    };
    const member = groundContextBrainDraft(
      draft([
        composed({
          origin: "member",
          evidence: [cite("logistics firms"), statement, statement],
        }),
      ]),
      segments(),
      [carriedMember({ pinned: false })],
    );
    expect(member.items[0]!.evidence).toEqual([
      expect.objectContaining({
        kind: "member_statement",
        memberId,
        position: 1,
      }),
    ]);
    expect(
      groundContextBrainDraft(
        draft([
          composed({ origin: "member", evidence: [cite("logistics firms")] }),
        ]),
        segments(),
      ).dropped.ungrounded,
    ).toBe(1);
    const mixed = groundContextBrainDraft(
      draft([composed({ evidence: [statement, cite("logistics firms")] })]),
      segments(),
    );
    expect(mixed.items[0]!.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
    ]);
    expect(
      groundContextBrainDraft(
        draft([
          composed({
            origin: "member",
            evidence: [{ kind: "member_statement", memberId: "not-a-uuid" }],
          }),
        ]),
        segments(),
        [carriedMember({ pinned: false })],
      ).dropped.ungrounded,
    ).toBe(1);
  });

  it("keeps a Member item only when it is carried over unchanged from the current version", () => {
    const proposed = (overrides: Partial<ContextBrainDraftItem> = {}) =>
      composed({
        origin: "member",
        pinned: true,
        evidence: [{ kind: "member_statement", memberId }],
        ...overrides,
      });
    const ground = (
      item: ContextBrainDraftItem,
      carried: readonly ContextBrainCarriedMemberItem[],
    ) => groundContextBrainDraft(draft([item]), segments(), carried);

    const kept = ground(proposed(), [carriedMember()]);
    expect(kept.items).toHaveLength(1);
    expect(kept.items[0]).toMatchObject({ origin: "member", pinned: true });
    expect(
      ground(proposed({ text: "  Sells to   mid-size logistics firms " }), [
        carriedMember(),
      ]).items,
    ).toHaveLength(1);

    for (const [name, item, carried] of [
      ["no carried item", proposed(), []],
      [
        "another text",
        proposed({ text: "Sells to large firms" }),
        [carriedMember()],
      ],
      ["another key", proposed({ stableKey: key("f") }), [carriedMember()]],
      ["another pinned flag", proposed({ pinned: false }), [carriedMember()]],
      [
        "another Member",
        proposed(),
        [carriedMember({ memberId: "44444444-4444-4444-8444-444444444444" })],
      ],
      [
        "another section",
        proposed(),
        [carriedMember({ sectionKey: "selling_points" })],
      ],
    ] as const) {
      const result = ground(item, carried);
      expect(result.items, name).toEqual([]);
      expect(result.dropped.ungrounded, name).toBe(1);
    }
  });

  it("drops an item that repeats an earlier key or an earlier text of its section", () => {
    const result = groundContextBrainDraft(
      draft([
        composed(),
        composed({ text: "Another fact", stableKey: key("a") }),
        composed({
          text: "  SELLS to mid-size   logistics firms ",
          stableKey: key("b"),
        }),
        composed({ sectionKey: "selling_points", stableKey: key("c") }),
      ]),
      segments(),
    );
    expect(
      result.items.map((item) => [item.sectionKey, item.position]),
    ).toEqual([
      ["what_they_do", 1],
      ["selling_points", 1],
    ]);
    expect(result.dropped).toEqual({ ungrounded: 0, duplicate: 2, invalid: 0 });
  });

  it("drops unusable text, keys and sections, and counts them as invalid", () => {
    const result = groundContextBrainDraft(
      draft([
        composed({ text: "   " }),
        composed({ text: "x".repeat(1_501), stableKey: key("1") }),
        composed({ text: "Has a\u0007bell", stableKey: key("2") }),
        composed({ text: "Mail jane@example.test", stableKey: key("3") }),
        composed({ text: "Short key", stableKey: "abc" }),
        composed({
          text: "Wrong section",
          stableKey: key("4"),
          sectionKey: "must_have" as ContextBrainSection,
        }),
      ]),
      segments(),
    );
    expect(result.items).toEqual([]);
    expect(result.dropped).toEqual({ ungrounded: 0, duplicate: 0, invalid: 6 });
  });

  it("renumbers positions from 1 in each section after drops", () => {
    const result = groundContextBrainDraft(
      draft([
        composed({ text: "First", stableKey: key("1") }),
        composed({ text: "Dropped", stableKey: key("2"), evidence: [] }),
        composed({ text: "Second", stableKey: key("3") }),
        composed({
          sectionKey: "selling_points",
          text: "Other section",
          stableKey: key("4"),
        }),
      ]),
      segments(),
    );
    expect(
      result.items.map(
        (item) => `${item.sectionKey}:${item.position}:${item.text}`,
      ),
    ).toEqual([
      "what_they_do:1:First",
      "what_they_do:2:Second",
      "selling_points:1:Other section",
    ]);
  });

  it("keeps at most 25 items per section and 10 evidence rows per item", () => {
    const many = Array.from({ length: 27 }, (_, index) =>
      composed({
        text: `Fact number ${index}`,
        stableKey: index.toString(16).padStart(32, "0"),
      }),
    );
    const result = groundContextBrainDraft(draft(many), segments());
    expect(result.items).toHaveLength(25);
    expect(result.dropped.invalid).toBe(2);
    const twelve = Array.from({ length: 12 }, (_, index) => ({
      kind: "web_source" as const,
      url: `https://example.test/page-${index}`,
      title: `Page ${index}`,
      publisher: "example.test",
    }));
    const capped = groundContextBrainDraft(
      draft([composed({ evidence: twelve })]),
      segments(),
    );
    expect(capped.items[0]!.evidence).toHaveLength(10);
    expect(capped.items[0]!.evidence.map((row) => row.position)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it("keeps a valid band only on a Role Brain whose seniority section is covered", () => {
    const band = {
      levelMin: "mid",
      levelMax: "senior",
      yearsMin: 3,
      yearsMax: 8,
    };
    const seniority = composed({
      sectionKey: "seniority",
      text: "Senior level",
      stableKey: key("5"),
    });
    const role = (items: readonly ContextBrainDraftItem[], value: unknown) =>
      groundContextBrainDraft(
        draft(items, { scope: "role", seniorityBand: value }),
        segments(),
      );
    expect(role([seniority], band).seniorityBand).toEqual(band);
    expect(
      role([composed({ sectionKey: "must_have" })], band).seniorityBand,
    ).toBe(null);
    expect(role([seniority], { ...band, yearsMin: 9 }).seniorityBand).toBe(
      null,
    );
    expect(role([seniority], { ...band, extra: 1 }).seniorityBand).toBe(null);
    expect(role([seniority], null).seniorityBand).toBe(null);
    expect(
      groundContextBrainDraft(
        draft([composed()], { scope: "company", seniorityBand: band }),
        segments(),
      ).seniorityBand,
    ).toBe(null);
  });

  it("does not mutate its input", () => {
    const items = [composed()];
    const before = JSON.stringify(items);
    groundContextBrainDraft(draft(items), segments());
    expect(JSON.stringify(items)).toBe(before);
  });
});
