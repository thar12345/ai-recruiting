import { describe, expect, it } from "vitest";

import {
  buildContextBrainCompositionDraft,
  carriedContextBrainItems,
  contextBrainCompanySections,
  contextBrainCompositionSectionFor,
  contextBrainResearchSectionMap,
  contextBrainSegmentKey,
  deriveContextBrainStableKey,
  groundContextBrainDraft,
  settleContextBrainConflict,
  type CarriedContextBrainItem,
  type ContextBrainCarriedMemberItem,
  type ContextBrainCompositionCallOutput,
  type ContextBrainCompositionDraftItem,
  type ContextBrainCompositionFact,
  type ContextBrainCompositionPreviousItem,
  type ContextBrainCompositionProposal,
  type ContextBrainCompositionWebItem,
  type ContextBrainEvidenceRow,
  type GroundedContextBrainItem,
} from "../src/index.js";

const itemId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const segmentText =
  "Northwind closed its Series C in March 2026.  It sells freight software to carriers.";
const fundingQuote = "Northwind closed its Series C in March 2026.";
const productQuote = "It sells freight software to carriers.";

const segments = new Map<string, string | null>([
  [contextBrainSegmentKey(itemId, 1), segmentText],
  [contextBrainSegmentKey(itemId, 2), null],
]);

const client = { kind: "client", datedOn: null } as const;
const web = { kind: "web", datedOn: null } as const;

function fact(
  overrides: Partial<ContextBrainCompositionFact> = {},
): ContextBrainCompositionFact {
  return {
    ref: "f1",
    sectionKey: "stage_and_funding",
    datedOn: "2026-04-01",
    quotes: [
      { contextItemId: itemId, segmentPosition: 1, quote: fundingQuote },
    ],
    ...overrides,
  };
}

function webItem(
  overrides: Partial<ContextBrainCompositionWebItem> = {},
): ContextBrainCompositionWebItem {
  return {
    ref: "w1",
    sectionKey: "stage_and_funding",
    publishedOn: "2025-05-01",
    sources: [
      {
        url: "https://news.example.com/northwind-series-b",
        title: "Northwind raises a Series B",
        publisher: "news.example.com",
      },
    ],
    ...overrides,
  };
}

function proposal(
  items: ContextBrainCompositionProposal["sections"][number]["items"],
  conflicts: ContextBrainCompositionProposal["conflicts"] = [],
  section: ContextBrainCompositionProposal["sections"][number]["section"] = "stage_and_funding",
): ContextBrainCompositionProposal {
  return {
    sections: [{ section, coverage: "covered", items }],
    conflicts,
  };
}

function item(
  overrides: Partial<
    ContextBrainCompositionProposal["sections"][number]["items"][number]
  > = {},
): ContextBrainCompositionProposal["sections"][number]["items"][number] {
  return {
    text: "Northwind closed a Series C in March 2026.",
    factRefs: ["f1"],
    webRefs: [],
    previousRef: null,
    contradictsPrevious: false,
    ...overrides,
  };
}

type DraftOverrides = Partial<
  Omit<Parameters<typeof buildContextBrainCompositionDraft>[0], "calls">
> & {
  /** Answers of calls that were sent everything, so each can cite any reference. */
  outputs?: readonly ContextBrainCompositionProposal[];
  calls?: Parameters<typeof buildContextBrainCompositionDraft>[0]["calls"];
};

function draft(overrides: DraftOverrides = {}) {
  const { outputs = [proposal([item()])], calls, ...rest } = overrides;
  const input = {
    facts: [fact()],
    webItems: [webItem()],
    previousItems: [],
    carried: [],
    ...rest,
  };
  const everyRef = [
    ...input.facts.map((entry) => entry.ref),
    ...input.webItems.map((entry) => entry.ref),
    ...input.previousItems.map((entry) => entry.ref),
  ];
  return buildContextBrainCompositionDraft({
    ...input,
    calls:
      calls ??
      outputs.map((output) => ({
        output,
        sections: contextBrainCompanySections,
        refs: everyRef,
      })),
  });
}

async function grounded(
  items: readonly ContextBrainCompositionDraftItem[],
  carriedMemberItems: readonly ContextBrainCarriedMemberItem[] = [],
) {
  const keyed = await Promise.all(
    items.map(async (candidate) => ({
      ...candidate,
      stableKey:
        candidate.stableKey ??
        (await deriveContextBrainStableKey(
          candidate.sectionKey,
          candidate.text,
        )),
    })),
  );
  return groundContextBrainDraft(
    { scope: "company", items: keyed, seniorityBand: null },
    segments,
    carriedMemberItems,
  );
}

describe("settleContextBrainConflict", () => {
  it("lets the client's statement beat an undated web statement", () => {
    expect(settleContextBrainConflict(client, web)).toEqual({
      winners: ["a"],
      losers: ["b"],
      unsettled: false,
    });
    expect(settleContextBrainConflict(web, client)).toEqual({
      winners: ["b"],
      losers: ["a"],
      unsettled: false,
    });
  });

  it("lets the client beat an older web statement and a dated client beat an undated web one", () => {
    expect(
      settleContextBrainConflict(
        { kind: "client", datedOn: "2026-04-01" },
        { kind: "web", datedOn: "2025-05-01" },
      ),
    ).toMatchObject({ losers: ["b"], unsettled: false });
    expect(
      settleContextBrainConflict(
        { kind: "client", datedOn: "2026-04-01" },
        { kind: "web", datedOn: null },
      ),
    ).toMatchObject({ losers: ["b"], unsettled: false });
  });

  it("keeps the client when the web is newer, and counts the clash as unsettled", () => {
    expect(
      settleContextBrainConflict(
        { kind: "client", datedOn: "2024-01-15" },
        { kind: "web", datedOn: "2026-02-01" },
      ),
    ).toEqual({ winners: ["a"], losers: ["b"], unsettled: true });
  });

  it("lets newer beat older within one kind when both are dated", () => {
    expect(
      settleContextBrainConflict(
        { kind: "client", datedOn: "2024-01-15" },
        { kind: "client", datedOn: "2025-06-01" },
      ),
    ).toEqual({ winners: ["b"], losers: ["a"], unsettled: false });
    expect(
      settleContextBrainConflict(
        { kind: "web", datedOn: "2026-01-01" },
        { kind: "web", datedOn: "2025-01-01" },
      ),
    ).toEqual({ winners: ["a"], losers: ["b"], unsettled: false });
  });

  it("keeps both and counts it when two statements of one kind cannot be ordered", () => {
    for (const [a, b] of [
      [client, client],
      [
        { kind: "client", datedOn: "2025-01-01" },
        { kind: "client", datedOn: null },
      ],
      [
        { kind: "client", datedOn: "2025-01-01" },
        { kind: "client", datedOn: "2025-01-01" },
      ],
      [
        { kind: "web", datedOn: "not a date" },
        { kind: "web", datedOn: "2025-01-01" },
      ],
    ] as const) {
      expect(settleContextBrainConflict(a, b)).toEqual({
        winners: ["a", "b"],
        losers: [],
        unsettled: true,
      });
    }
  });
});

describe("the research section map", () => {
  it("maps the two singular stored names and skips the retired section", () => {
    expect(contextBrainCompositionSectionFor("competitor")).toBe("competitors");
    expect(contextBrainCompositionSectionFor("selling_point")).toBe(
      "selling_points",
    );
    expect(contextBrainCompositionSectionFor("what_they_do")).toBe(
      "what_they_do",
    );
    expect(contextBrainCompositionSectionFor("talent_source")).toBeNull();
    expect(contextBrainCompositionSectionFor("constructor")).toBeNull();
    expect(Object.keys(contextBrainResearchSectionMap)).toHaveLength(8);
  });
});

describe("buildContextBrainCompositionDraft", () => {
  it("builds evidence from the facts' quotes and the web items' sources", async () => {
    const result = draft({
      outputs: [
        proposal([
          item({ factRefs: ["f1"], webRefs: ["w1"] }),
          item({
            text: "Northwind raised a Series B in 2025.",
            factRefs: [],
            webRefs: ["w1"],
          }),
        ]),
      ],
    });
    expect(result.counts).toEqual({
      proposed: 2,
      unresolved: 0,
      conflictLost: 0,
      conflicts: 0,
    });
    const both = result.items[0]!;
    expect(both.evidence).toEqual([
      {
        kind: "context_segment",
        contextItemId: itemId,
        segmentPosition: 1,
        quote: fundingQuote,
      },
      {
        kind: "web_source",
        url: "https://news.example.com/northwind-series-b",
        title: "Northwind raises a Series B",
        publisher: "news.example.com",
      },
    ]);
    const { items } = await grounded(result.items);
    expect(items).toHaveLength(2);
    expect(items[0]!.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
      "web_source",
    ]);
  });

  it("normalizes a web address, uses the address host when the stored publisher is unusable and skips an unsafe address", () => {
    const result = draft({
      outputs: [proposal([item({ factRefs: [], webRefs: ["w1"] })])],
      webItems: [
        webItem({
          sources: [
            {
              url: "https://News.Example.com/a?utm=1",
              title: "  A   title ",
              publisher: "Not A Host",
            },
            {
              url: "http://insecure.example.com/a",
              title: "x",
              publisher: null,
            },
            { url: "https://127.0.0.1/a", title: "x", publisher: null },
            {
              url: "https://blog.example.com/b",
              title: "   ",
              publisher: null,
            },
          ],
        }),
      ],
    });
    const evidence = result.items[0]!.evidence;
    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toMatchObject({
      kind: "web_source",
      title: "A title",
      publisher: "news.example.com",
    });
    expect(evidence[1]).toMatchObject({
      kind: "web_source",
      title: "blog.example.com",
      publisher: "blog.example.com",
    });
  });

  it("drops an item whose reference names nothing the build was given", () => {
    const result = draft({
      outputs: [
        proposal([
          item(),
          item({ text: "A fabricated claim.", factRefs: ["f99"] }),
          item({ text: "Another one.", factRefs: [], webRefs: ["w7"] }),
          item({ text: "Cites nothing.", factRefs: [], webRefs: [] }),
          item({ text: "Half real.", factRefs: ["f1", "f99"] }),
        ]),
      ],
    });
    expect(result.items).toHaveLength(1);
    expect(result.counts).toMatchObject({ proposed: 5, unresolved: 4 });
  });

  it("lets the client win a reported conflict and drops the item that rests only on the web", () => {
    const result = draft({
      outputs: [
        proposal(
          [
            item(),
            item({
              text: "Northwind raised a Series B in 2025.",
              factRefs: [],
              webRefs: ["w1"],
            }),
          ],
          [{ section: "stage_and_funding", refs: ["f1", "w1"] }],
        ),
      ],
    });
    expect(result.items.map((candidate) => candidate.text)).toEqual([
      "Northwind closed a Series C in March 2026.",
    ]);
    expect(result.counts).toEqual({
      proposed: 2,
      unresolved: 0,
      conflictLost: 1,
      conflicts: 0,
    });
  });

  it("takes only the losing reference off an item that also cites a winner", () => {
    const result = draft({
      outputs: [
        proposal(
          [item({ factRefs: ["f1"], webRefs: ["w1"] })],
          [{ section: "stage_and_funding", refs: ["w1", "f1"] }],
        ),
      ],
    });
    expect(result.items[0]!.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
    ]);
  });

  it("counts an unsettled conflict and keeps the client's statement", () => {
    const result = draft({
      facts: [fact({ datedOn: "2024-01-15" })],
      webItems: [webItem({ publishedOn: "2026-02-01" })],
      outputs: [
        proposal(
          [
            item(),
            item({
              text: "Northwind is at Series B.",
              factRefs: [],
              webRefs: ["w1"],
            }),
          ],
          [{ section: "stage_and_funding", refs: ["f1", "w1"] }],
        ),
      ],
    });
    expect(result.counts.conflicts).toBe(1);
    expect(result.items.map((candidate) => candidate.text)).toEqual([
      "Northwind closed a Series C in March 2026.",
    ]);
  });

  it("counts one unsettled conflict once however often or in which order it is reported", () => {
    const result = draft({
      facts: [fact(), fact({ ref: "f2", datedOn: null })],
      outputs: [
        proposal(
          [item({ factRefs: ["f1", "f2"] })],
          [
            { section: "stage_and_funding", refs: ["f1", "f2"] },
            { section: "stage_and_funding", refs: ["f2", "f1"] },
          ],
        ),
      ],
    });
    expect(result.counts.conflicts).toBe(1);
    expect(result.items).toHaveLength(1);
  });

  it("ignores a conflict that names an unknown reference or the same reference twice", () => {
    const result = draft({
      outputs: [
        proposal(
          [item()],
          [
            { section: "stage_and_funding", refs: ["f1", "f40"] },
            { section: "stage_and_funding", refs: ["f1", "f1"] },
          ],
        ),
      ],
    });
    expect(result.counts.conflicts).toBe(0);
    expect(result.items).toHaveLength(1);
  });

  it("lets the newer of two dated client facts win", () => {
    const result = draft({
      facts: [
        fact({ ref: "f1", datedOn: "2024-01-15" }),
        fact({ ref: "f2", datedOn: "2026-04-01" }),
      ],
      outputs: [
        proposal(
          [
            item({ text: "Old claim.", factRefs: ["f1"] }),
            item({ text: "New claim.", factRefs: ["f2"] }),
          ],
          [{ section: "stage_and_funding", refs: ["f1", "f2"] }],
        ),
      ],
    });
    expect(result.items.map((candidate) => candidate.text)).toEqual([
      "New claim.",
    ]);
    expect(result.counts).toMatchObject({ conflictLost: 1, conflicts: 0 });
  });

  it("keeps the previous key and wording unless the item is contradicted", () => {
    const previousItems: ContextBrainCompositionPreviousItem[] = [
      {
        ref: "p1",
        sectionKey: "stage_and_funding",
        text: "Northwind has raised a Series C.",
        stableKey: "a".repeat(32),
      },
    ];
    const kept = draft({
      previousItems,
      outputs: [proposal([item({ previousRef: "p1" })])],
    });
    expect(kept.items[0]).toMatchObject({
      text: "Northwind has raised a Series C.",
      stableKey: "a".repeat(32),
    });
    const contradicted = draft({
      previousItems,
      outputs: [
        proposal([item({ previousRef: "p1", contradictsPrevious: true })]),
      ],
    });
    expect(contradicted.items[0]).toMatchObject({
      text: "Northwind closed a Series C in March 2026.",
      stableKey: "a".repeat(32),
    });
  });

  it("gives a second use of one previous reference, or a reference of another section, a fresh key", () => {
    const previousItems: ContextBrainCompositionPreviousItem[] = [
      {
        ref: "p1",
        sectionKey: "stage_and_funding",
        text: "Northwind has raised a Series C.",
        stableKey: "a".repeat(32),
      },
      {
        ref: "p2",
        sectionKey: "what_they_do",
        text: "Northwind sells freight software.",
        stableKey: "b".repeat(32),
      },
    ];
    const result = draft({
      previousItems,
      outputs: [
        proposal([
          item({ previousRef: "p1" }),
          item({ text: "A second item.", previousRef: "p1" }),
          item({ text: "A third item.", previousRef: "p2" }),
          item({ text: "A fourth item.", previousRef: "p9" }),
        ]),
      ],
    });
    expect(result.items.map((candidate) => candidate.stableKey)).toEqual([
      "a".repeat(32),
      undefined,
      undefined,
      undefined,
    ]);
    expect(result.items[1]!.text).toBe("A second item.");
  });

  it("carries Member and pinned items first and unchanged", async () => {
    const memberRow: ContextBrainEvidenceRow = {
      position: 1,
      kind: "member_statement",
      contextItemId: null,
      segmentPosition: null,
      quote: null,
      webUrl: null,
      webTitle: null,
      webPublisher: null,
      memberId,
    };
    const pinnedRow: ContextBrainEvidenceRow = {
      position: 1,
      kind: "context_segment",
      contextItemId: itemId,
      segmentPosition: 1,
      quote: productQuote,
      webUrl: null,
      webTitle: null,
      webPublisher: null,
      memberId: null,
    };
    const items: CarriedContextBrainItem[] = [
      {
        sectionKey: "what_they_do",
        text: "A Member wrote this.",
        origin: "member",
        stableKey: "c".repeat(32),
        pinned: false,
        evidence: [memberRow],
      },
      {
        sectionKey: "what_they_do",
        text: "Pinned and composed.",
        origin: "composed",
        stableKey: "d".repeat(32),
        pinned: true,
        evidence: [pinnedRow],
      },
      {
        sectionKey: "what_they_do",
        text: "Composed and not pinned.",
        origin: "composed",
        stableKey: "e".repeat(32),
        pinned: false,
        evidence: [pinnedRow],
      },
    ];
    const carried = carriedContextBrainItems({ items });
    expect(carried.map((candidate) => candidate.text)).toEqual([
      "A Member wrote this.",
      "Pinned and composed.",
    ]);
    const result = draft({
      carried,
      outputs: [
        proposal(
          [
            item({
              text: "Northwind sells freight software.",
              factRefs: ["f2"],
            }),
          ],
          [],
          "what_they_do",
        ),
      ],
      facts: [
        fact(),
        fact({
          ref: "f2",
          sectionKey: "what_they_do",
          quotes: [
            { contextItemId: itemId, segmentPosition: 1, quote: productQuote },
          ],
        }),
      ],
    });
    const carriedMember: ContextBrainCarriedMemberItem = {
      sectionKey: "what_they_do",
      stableKey: "c".repeat(32),
      text: "A Member wrote this.",
      pinned: false,
      memberId,
    };
    const { items: kept } = await grounded(result.items, [carriedMember]);
    expect(kept.map((candidate) => candidate.text)).toEqual([
      "A Member wrote this.",
      "Pinned and composed.",
      "Northwind sells freight software.",
    ]);
    const { items: withoutCurrentVersion } = await grounded(result.items);
    expect(withoutCurrentVersion.map((candidate) => candidate.text)).toEqual([
      "Pinned and composed.",
      "Northwind sells freight software.",
    ]);
    expect(kept[0]).toMatchObject({
      origin: "member",
      pinned: false,
      stableKey: "c".repeat(32),
      evidence: [memberRow],
    });
    expect(kept[1]).toMatchObject({ pinned: true, stableKey: "d".repeat(32) });
  });

  it("drops a carried item whose only evidence lost its segment, so removal wins over a pin", async () => {
    const result = draft({
      carried: [
        {
          sectionKey: "what_they_do",
          text: "Pinned, but its source was removed.",
          origin: "composed",
          stableKey: "d".repeat(32),
          pinned: true,
          evidence: [
            {
              position: 1,
              kind: "context_segment",
              contextItemId: itemId,
              segmentPosition: 2,
              quote: "Gone words in a removed segment.",
              webUrl: null,
              webTitle: null,
              webPublisher: null,
              memberId: null,
            },
          ],
        },
      ],
      outputs: [proposal([item()])],
    });
    const { items, dropped } = await grounded(result.items);
    expect(items.map((candidate) => candidate.text)).toEqual([
      "Northwind closed a Series C in March 2026.",
    ]);
    expect(dropped.ungrounded).toBe(1);
  });

  it("yields the previous version's items exactly when the model echoes them", async () => {
    const first = draft({
      facts: [
        fact(),
        fact({
          ref: "f2",
          sectionKey: "what_they_do",
          quotes: [
            { contextItemId: itemId, segmentPosition: 1, quote: productQuote },
          ],
        }),
      ],
      outputs: [
        {
          sections: [
            {
              section: "what_they_do",
              coverage: "covered",
              items: [
                item({
                  text: "Northwind sells freight software.",
                  factRefs: ["f2"],
                }),
              ],
            },
            {
              section: "stage_and_funding",
              coverage: "covered",
              items: [item({ factRefs: ["f1"], webRefs: ["w1"] })],
            },
          ],
          conflicts: [],
        },
      ],
    });
    const previous: readonly GroundedContextBrainItem[] = (
      await grounded(first.items)
    ).items;
    expect(previous).toHaveLength(2);

    const echoed = draft({
      facts: [
        fact(),
        fact({
          ref: "f2",
          sectionKey: "what_they_do",
          quotes: [
            { contextItemId: itemId, segmentPosition: 1, quote: productQuote },
          ],
        }),
      ],
      previousItems: previous.map((candidate, index) => ({
        ref: `p${index + 1}`,
        sectionKey:
          candidate.sectionKey as ContextBrainCompositionPreviousItem["sectionKey"],
        text: candidate.text,
        stableKey: candidate.stableKey,
      })),
      outputs: [
        {
          sections: [
            {
              section: "what_they_do",
              coverage: "covered",
              items: [
                item({
                  text: "Northwind sells freight software, as it says.",
                  factRefs: ["f2"],
                  previousRef: "p1",
                }),
              ],
            },
            {
              section: "stage_and_funding",
              coverage: "covered",
              items: [
                item({
                  text: "A reworded Series C line.",
                  factRefs: ["f1"],
                  webRefs: ["w1"],
                  previousRef: "p2",
                }),
              ],
            },
          ],
          conflicts: [],
        },
      ],
    });
    const again = (await grounded(echoed.items)).items;
    expect(again).toEqual(previous);
  });

  it("counts items across several section outputs", () => {
    const result = draft({
      outputs: [
        proposal([item()]),
        proposal(
          [item({ text: "Cites a fact the build lacks.", factRefs: ["f5"] })],
          [],
          "what_they_do",
        ),
      ],
    });
    expect(result.counts).toMatchObject({ proposed: 2, unresolved: 1 });
    expect(result.items).toHaveLength(1);
  });

  describe("section by section", () => {
    const funding = fact();
    const product = fact({
      ref: "f2",
      sectionKey: "what_they_do",
      quotes: [
        { contextItemId: itemId, segmentPosition: 1, quote: productQuote },
      ],
    });
    const fundingCall = (
      output: ContextBrainCompositionProposal,
    ): ContextBrainCompositionCallOutput => ({
      output,
      sections: ["stage_and_funding"],
      refs: ["f1", "w1"],
    });
    const productCall = (
      output: ContextBrainCompositionProposal,
    ): ContextBrainCompositionCallOutput => ({
      output,
      sections: ["what_they_do"],
      refs: ["f2"],
    });

    it("drops an item that cites a reference which exists but was sent to another section's call", () => {
      const result = draft({
        facts: [funding, product],
        calls: [
          fundingCall(
            proposal([
              item(),
              item({ text: "Borrowed from another call.", factRefs: ["f2"] }),
            ]),
          ),
          productCall(
            proposal(
              [item({ text: "Sells freight software.", factRefs: ["f2"] })],
              [],
              "what_they_do",
            ),
          ),
        ],
      });
      expect(result.items.map((candidate) => candidate.text)).toEqual([
        "Northwind closed a Series C in March 2026.",
        "Sells freight software.",
      ]);
      expect(result.counts).toMatchObject({ proposed: 3, unresolved: 1 });
    });

    it("drops an item in a section the call was not asked for", () => {
      const result = draft({
        facts: [funding, product],
        calls: [
          fundingCall({
            sections: [
              {
                section: "stage_and_funding",
                coverage: "covered",
                items: [item()],
              },
              {
                section: "what_they_do",
                coverage: "covered",
                items: [
                  item({ text: "Named a section it was not asked for." }),
                ],
              },
            ],
            conflicts: [],
          }),
        ],
      });
      expect(result.items.map((candidate) => candidate.text)).toEqual([
        "Northwind closed a Series C in March 2026.",
      ]);
      expect(result.counts).toMatchObject({ proposed: 2, unresolved: 1 });
    });

    it("lets a call settle a conflict only between references it was sent", () => {
      const result = draft({
        facts: [funding, product],
        webItems: [webItem()],
        calls: [
          fundingCall(
            proposal([
              item({
                text: "The press reported a Series B.",
                factRefs: [],
                webRefs: ["w1"],
              }),
            ]),
          ),
          productCall(
            proposal(
              [item({ text: "Sells freight software.", factRefs: ["f2"] })],
              [{ section: "what_they_do", refs: ["f2", "w1"] }],
              "what_they_do",
            ),
          ),
        ],
      });
      expect(result.counts).toMatchObject({
        conflictLost: 0,
        conflicts: 0,
        unresolved: 0,
      });
      expect(result.items).toHaveLength(2);
    });

    it("gives a previous reference only to the call that was sent it", () => {
      const earlier: ContextBrainCompositionPreviousItem = {
        ref: "p1",
        sectionKey: "stage_and_funding",
        text: "Earlier wording.",
        stableKey: "a".repeat(32),
      };
      const result = draft({
        previousItems: [earlier],
        calls: [
          {
            output: proposal([item({ previousRef: "p1" })]),
            sections: ["stage_and_funding"],
            refs: ["f1", "w1"],
          },
        ],
      });
      expect(result.items[0]!.stableKey).toBeUndefined();
      expect(result.items[0]!.text).toBe(
        "Northwind closed a Series C in March 2026.",
      );
    });
  });
});
