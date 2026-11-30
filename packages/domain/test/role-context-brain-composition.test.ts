import { describe, expect, it } from "vitest";

import {
  buildRoleContextBrainCompositionDraft,
  contextBrainBuildItemsMaximum,
  contextBrainBuildRunsMaximum,
  contextBrainRoleSections,
  groundContextBrainDraft,
  contextBrainSegmentKey,
  resolveRoleSeniorityBand,
  roleContextMustHaveHedgePhrases,
  roleContextSourceRankByKind,
  roleContextSourceRankFor,
  roleMustHaveStands,
  roleSalaryFiguresAreStated,
  settleRoleContextBrainConflict,
  type CarriedContextBrainItem,
  type ContextBrainCompositionProposal,
  type RoleContextBrainBandProposal,
  type RoleContextBrainCompositionFact,
} from "../src/index.js";

const jobDescriptionId = "11111111-1111-4111-8111-111111111111";
const transcriptId = "33333333-3333-4333-8333-333333333333";
const memberId = "22222222-2222-4222-8222-222222222222";

const conversation = { rank: "conversation", datedOn: null } as const;
const written = { rank: "written", datedOn: null } as const;

function fact(
  overrides: Partial<RoleContextBrainCompositionFact> = {},
): RoleContextBrainCompositionFact {
  return {
    ref: "f1",
    sectionKey: "must_have",
    itemKind: "job_description",
    statement: "The role requires 6 or more years of experience.",
    datedOn: "2026-08-01",
    quotes: [
      {
        contextItemId: jobDescriptionId,
        segmentPosition: 1,
        quote: "You have 6+ years of experience.",
      },
    ],
    ...overrides,
  };
}

function proposal(
  items: ContextBrainCompositionProposal["sections"][number]["items"],
  section: ContextBrainCompositionProposal["sections"][number]["section"] = "must_have",
  conflicts: ContextBrainCompositionProposal["conflicts"] = [],
): ContextBrainCompositionProposal {
  return { sections: [{ section, coverage: "covered", items }], conflicts };
}

function item(
  text: string,
  factRefs: readonly string[],
  overrides: Partial<
    ContextBrainCompositionProposal["sections"][number]["items"][number]
  > = {},
) {
  return {
    text,
    factRefs,
    webRefs: [],
    previousRef: null,
    contradictsPrevious: false,
    ...overrides,
  };
}

/** A build whose one call was sent every fact and previous item and asked for every section. */
function draft(
  input: Partial<
    Omit<Parameters<typeof buildRoleContextBrainCompositionDraft>[0], "calls">
  > &
    Readonly<{
      outputs?: readonly ContextBrainCompositionProposal[];
      seniorityBand?: RoleContextBrainBandProposal | null;
      calls?: Parameters<
        typeof buildRoleContextBrainCompositionDraft
      >[0]["calls"];
    }>,
) {
  const { outputs = [], seniorityBand = null, calls, ...rest } = input;
  const facts = rest.facts ?? [fact()];
  const previousItems = rest.previousItems ?? [];
  const refs = [
    ...facts.map((entry) => entry.ref),
    ...previousItems.map((entry) => entry.ref),
  ];
  return buildRoleContextBrainCompositionDraft({
    facts,
    previousItems,
    carried: [],
    sellingPoints: [],
    ...rest,
    calls:
      calls ??
      outputs.map((output, index) => ({
        output,
        seniorityBand: index === 0 ? seniorityBand : null,
        sections: contextBrainRoleSections,
        refs,
      })),
  });
}

const band: RoleContextBrainBandProposal = {
  levelMin: "senior",
  levelMax: "lead",
  yearsMin: 4,
  yearsMax: 10,
  factRefs: ["f1"],
};

describe("the Role source ranks", () => {
  it("ranks the hiring team's own words above written material by item kind", () => {
    expect(roleContextSourceRankByKind).toEqual({
      meeting_transcript: "conversation",
      chat_thread: "conversation",
      email_thread: "conversation",
      note: "conversation",
      job_description: "written",
      document: "written",
      org_chart: "written",
    });
    expect(roleContextSourceRankFor("note")).toBe("conversation");
    expect(roleContextSourceRankFor("org_chart")).toBe("written");
    expect(roleContextSourceRankFor("something_new")).toBe("written");
  });

  it("pins the limits the database repeats", () => {
    expect(contextBrainBuildRunsMaximum).toBe(contextBrainRoleSections.length);
    expect(contextBrainBuildItemsMaximum).toBe(
      contextBrainRoleSections.length * 25,
    );
  });
});

describe("settleRoleContextBrainConflict", () => {
  it("lets a transcript beat an undated job description", () => {
    expect(settleRoleContextBrainConflict(conversation, written)).toEqual({
      winners: ["a"],
      losers: ["b"],
      unsettled: false,
    });
    expect(settleRoleContextBrainConflict(written, conversation)).toEqual({
      winners: ["b"],
      losers: ["a"],
      unsettled: false,
    });
  });

  it("lets a newer transcript beat an older job description without a clash", () => {
    expect(
      settleRoleContextBrainConflict(
        { rank: "conversation", datedOn: "2026-10-05" },
        { rank: "written", datedOn: "2026-08-01" },
      ),
    ).toMatchObject({ winners: ["a"], unsettled: false });
  });

  it("keeps the transcript and counts the clash when the job description is the newer", () => {
    expect(
      settleRoleContextBrainConflict(
        { rank: "conversation", datedOn: "2026-01-10" },
        { rank: "written", datedOn: "2026-09-01" },
      ),
    ).toEqual({ winners: ["a"], losers: ["b"], unsettled: true });
  });

  it("lets the newer of two dated sources of one rank win", () => {
    expect(
      settleRoleContextBrainConflict(
        { rank: "written", datedOn: "2026-03-01" },
        { rank: "written", datedOn: "2026-08-01" },
      ),
    ).toEqual({ winners: ["b"], losers: ["a"], unsettled: false });
  });

  it("keeps both and counts it when two sources of one rank cannot be ordered", () => {
    expect(settleRoleContextBrainConflict(conversation, conversation)).toEqual({
      winners: ["a", "b"],
      losers: [],
      unsettled: true,
    });
    expect(
      settleRoleContextBrainConflict(
        { rank: "written", datedOn: "2026-08-01" },
        { rank: "written", datedOn: "2026-08-01" },
      ),
    ).toMatchObject({ losers: [], unsettled: true });
    expect(
      settleRoleContextBrainConflict(
        { rank: "written", datedOn: "not a day" },
        { rank: "written", datedOn: "2026-08-01" },
      ),
    ).toMatchObject({ losers: [], unsettled: true });
  });
});

describe("roleMustHaveStands", () => {
  it("keeps a requirement that cites a must-have fact and hedges nowhere", () => {
    expect(
      roleMustHaveStands("Six or more years of experience.", [fact()]),
    ).toBe(true);
  });

  it("demotes it when a cited quote or statement hedges, whatever the case", () => {
    expect(
      roleMustHaveStands("Experience with Kubernetes.", [
        fact({
          statement: "Kubernetes experience is expected.",
          quotes: [
            {
              contextItemId: jobDescriptionId,
              segmentPosition: 1,
              quote: "Ideally you have run Kubernetes in production.",
            },
          ],
        }),
      ]),
    ).toBe(false);
    expect(
      roleMustHaveStands("Experience with Kubernetes.", [
        fact({ statement: "Kubernetes is a PLUS for the team." }),
      ]),
    ).toBe(false);
  });

  it("demotes it when its own text hedges", () => {
    expect(
      roleMustHaveStands("Preferably a degree in computer science.", [fact()]),
    ).toBe(false);
  });

  it("matches hedge phrases on word boundaries only", () => {
    expect(
      roleMustHaveStands("Manages the idealistic roadmap.", [fact()]),
    ).toBe(true);
    expect(roleMustHaveStands("Is a plusone guest.", [fact()])).toBe(true);
    expect(roleMustHaveStands("A nice-to-have degree.", [fact()])).toBe(false);
    expect(roleMustHaveStands("It is nice  if you code.", [fact()])).toBe(
      false,
    );
    for (const phrase of roleContextMustHaveHedgePhrases)
      expect(roleMustHaveStands(`This is ${phrase} here.`, [fact()])).toBe(
        false,
      );
  });

  it("demotes it when a cited fact is a nice-to-have, or when no cited fact is a must-have", () => {
    expect(
      roleMustHaveStands("Experience with Kubernetes.", [
        fact(),
        fact({ ref: "f2", sectionKey: "nice_to_have" }),
      ]),
    ).toBe(false);
    expect(
      roleMustHaveStands("Experience with Kubernetes.", [
        fact({ sectionKey: "target_background" }),
      ]),
    ).toBe(false);
  });
});

describe("roleSalaryFiguresAreStated", () => {
  const source = ["Salary is £95,000–£115,000 a year."];

  it("keeps an item that repeats the figures and the currency", () => {
    expect(
      roleSalaryFiguresAreStated("£95,000 to £115,000 a year.", source),
    ).toBe(true);
    expect(
      roleSalaryFiguresAreStated("Between £95,000 and £115,000.", source),
    ).toBe(true);
  });

  it("treats separators as formatting but not a suffix or a rounding", () => {
    expect(roleSalaryFiguresAreStated("£95 000", source)).toBe(true);
    expect(roleSalaryFiguresAreStated("£95k to £115k", source)).toBe(false);
    expect(roleSalaryFiguresAreStated("£95,500", source)).toBe(false);
    expect(
      roleSalaryFiguresAreStated("£95k", ["The band starts at £95k."]),
    ).toBe(true);
    expect(roleSalaryFiguresAreStated("£1.5m", ["Equity worth £1.5m."])).toBe(
      true,
    );
  });

  it("drops a currency the sources never wrote", () => {
    expect(roleSalaryFiguresAreStated("$95,000", source)).toBe(false);
    expect(roleSalaryFiguresAreStated("95,000 USD", source)).toBe(false);
    expect(
      roleSalaryFiguresAreStated("95,000 GBP", ["The salary is 95,000 GBP."]),
    ).toBe(true);
  });

  it("drops a figure without a currency when the sources name one", () => {
    expect(roleSalaryFiguresAreStated("95,000 to 115,000", source)).toBe(false);
    expect(
      roleSalaryFiguresAreStated("95,000", ["Salary of 95,000, paid monthly."]),
    ).toBe(true);
  });

  it("does not take a role abbreviation for a currency", () => {
    expect(
      roleSalaryFiguresAreStated("Reports to the CTO, £95,000.", source),
    ).toBe(true);
  });

  it("keeps an item with no figure", () => {
    expect(
      roleSalaryFiguresAreStated("Salary is discussed at interview.", source),
    ).toBe(true);
  });
});

describe("resolveRoleSeniorityBand", () => {
  const standing = new Set(["f1", "f2"]);

  it("keeps a valid band whose references all stand, without the references", () => {
    expect(resolveRoleSeniorityBand(band, standing)).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
  });

  it("returns null for no proposal, no reference, an unknown or lost reference, or an invalid band", () => {
    expect(resolveRoleSeniorityBand(null, standing)).toBeNull();
    expect(
      resolveRoleSeniorityBand({ ...band, factRefs: [] }, standing),
    ).toBeNull();
    expect(
      resolveRoleSeniorityBand({ ...band, factRefs: ["f1", "f9"] }, standing),
    ).toBeNull();
    expect(resolveRoleSeniorityBand(band, new Set(["f2"]))).toBeNull();
    expect(
      resolveRoleSeniorityBand(
        { ...band, levelMin: "lead", levelMax: "senior" },
        standing,
      ),
    ).toBeNull();
    expect(
      resolveRoleSeniorityBand({ ...band, yearsMin: 12 }, standing),
    ).toBeNull();
    expect(
      resolveRoleSeniorityBand({ ...band, levelMax: "wizard" }, standing),
    ).toBeNull();
    expect(
      resolveRoleSeniorityBand({ ...band, yearsMax: 51 }, standing),
    ).toBeNull();
  });
});

describe("buildRoleContextBrainCompositionDraft", () => {
  it("builds evidence from the cited facts' quotes", () => {
    const result = draft({
      outputs: [proposal([item("Six or more years of experience.", ["f1"])])],
    });
    expect(result.items).toEqual([
      {
        sectionKey: "must_have",
        text: "Six or more years of experience.",
        origin: "composed",
        pinned: false,
        evidence: [
          {
            kind: "context_segment",
            contextItemId: jobDescriptionId,
            segmentPosition: 1,
            quote: "You have 6+ years of experience.",
          },
        ],
      },
    ]);
    expect(result.counts).toEqual({
      proposed: 1,
      unresolved: 0,
      conflictLost: 0,
      demoted: 0,
      salaryUnstated: 0,
      copiedBackground: 0,
      bandUnsupportedItems: 0,
      conflicts: 0,
    });
  });

  it("drops an item whose reference is unknown, or a web reference", () => {
    const result = draft({
      outputs: [
        proposal([
          item("Invented.", ["f99"]),
          item("Mixed.", ["f1", "f99"]),
          item("Nothing cited.", []),
          item("Web.", ["f1"], { webRefs: ["w1"] }),
          item("Fine.", ["f1"]),
        ]),
      ],
    });
    expect(result.items.map((entry) => entry.text)).toEqual(["Fine."]);
    expect(result.counts).toMatchObject({ proposed: 5, unresolved: 4 });
  });

  it("lets the transcript win a reported conflict and counts the clash only when it could not be settled", () => {
    const facts = [
      fact({ ref: "f1", datedOn: "2026-08-01" }),
      fact({
        ref: "f2",
        itemKind: "meeting_transcript",
        statement: "Four or more years is fine.",
        datedOn: "2026-10-05",
        quotes: [
          {
            contextItemId: transcriptId,
            segmentPosition: 1,
            quote: "Four plus years is fine for us.",
          },
        ],
      }),
    ];
    const result = draft({
      facts,
      outputs: [
        proposal(
          [
            item("Six or more years of experience.", ["f1"]),
            item("Four or more years of experience.", ["f2"]),
          ],
          "must_have",
          [{ section: "must_have", refs: ["f1", "f2"] }],
        ),
      ],
    });
    expect(result.items.map((entry) => entry.text)).toEqual([
      "Four or more years of experience.",
    ]);
    expect(result.counts).toMatchObject({ conflictLost: 1, conflicts: 0 });

    const clash = draft({
      facts: [
        fact({ ref: "f1", datedOn: "2026-11-01" }),
        { ...facts[1]!, datedOn: "2026-10-05" },
      ],
      outputs: [
        proposal(
          [item("Four or more years of experience.", ["f1", "f2"])],
          "must_have",
          [{ section: "must_have", refs: ["f2", "f1"] }],
        ),
      ],
    });
    expect(clash.counts).toMatchObject({ conflictLost: 0, conflicts: 1 });
    expect(clash.items).toHaveLength(1);
    expect(clash.items[0]!.evidence).toHaveLength(1);
  });

  it("moves a must-have the sources do not state as required to nice_to_have", () => {
    const result = draft({
      facts: [
        fact({
          statement: "Kubernetes experience is expected.",
          quotes: [
            {
              contextItemId: jobDescriptionId,
              segmentPosition: 1,
              quote: "Ideally you have run Kubernetes.",
            },
          ],
        }),
      ],
      outputs: [proposal([item("Experience running Kubernetes.", ["f1"])])],
    });
    expect(result.items).toMatchObject([
      { sectionKey: "nice_to_have", text: "Experience running Kubernetes." },
    ]);
    expect(result.counts.demoted).toBe(1);
  });

  it("gives a demoted item the key of a previous nice_to_have only", () => {
    const hedged = fact({
      quotes: [
        {
          contextItemId: jobDescriptionId,
          segmentPosition: 1,
          quote: "Ideally you have run Kubernetes.",
        },
      ],
    });
    const key = "a".repeat(32);
    const otherKey = "b".repeat(32);
    const kept = draft({
      facts: [hedged],
      outputs: [
        proposal([
          item("Kubernetes, reworded.", ["f1"], { previousRef: "p1" }),
        ]),
      ],
      previousItems: [
        {
          ref: "p1",
          sectionKey: "nice_to_have",
          text: "Experience running Kubernetes.",
          stableKey: key,
        },
      ],
    });
    expect(kept.items).toMatchObject([
      {
        sectionKey: "nice_to_have",
        stableKey: key,
        text: "Experience running Kubernetes.",
      },
    ]);
    const other = draft({
      facts: [hedged],
      outputs: [
        proposal([
          item("Kubernetes, reworded.", ["f1"], { previousRef: "p1" }),
        ]),
      ],
      previousItems: [
        {
          ref: "p1",
          sectionKey: "must_have",
          text: "Experience running Kubernetes.",
          stableKey: otherKey,
        },
      ],
    });
    expect(other.items).toHaveLength(1);
    expect(other.items[0]).not.toHaveProperty("stableKey");
    expect(other.items[0]!.text).toBe("Kubernetes, reworded.");
  });

  it("drops a salary item whose figures or currency are not in its sources", () => {
    const salary = fact({
      ref: "f1",
      sectionKey: "salary_band",
      statement: "Salary is £95,000–£115,000.",
      quotes: [
        {
          contextItemId: jobDescriptionId,
          segmentPosition: 1,
          quote: "Salary: £95,000–£115,000.",
        },
      ],
    });
    const result = draft({
      facts: [salary],
      outputs: [
        proposal(
          [
            item("£95,000 to £115,000 a year.", ["f1"]),
            item("£95k to £115k a year.", ["f1"]),
            item("$95,000 to $115,000 a year.", ["f1"]),
          ],
          "salary_band",
        ),
      ],
    });
    expect(result.items.map((entry) => entry.text)).toEqual([
      "£95,000 to £115,000 a year.",
    ]);
    expect(result.counts.salaryUnstated).toBe(2);
  });

  it("keeps the band and a composed seniority item when the band is earned", () => {
    const result = draft({
      seniorityBand: band,
      outputs: [proposal([item("Senior to lead level.", ["f1"])], "seniority")],
    });
    expect(result.seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
    expect(result.items).toMatchObject([{ sectionKey: "seniority" }]);
  });

  it("drops composed seniority items when no band is earned but keeps a carried one", () => {
    const carried: CarriedContextBrainItem = {
      sectionKey: "seniority",
      text: "A senior hire.",
      origin: "member",
      stableKey: "c".repeat(32),
      pinned: false,
      evidence: [
        {
          position: 1,
          kind: "member_statement",
          contextItemId: null,
          segmentPosition: null,
          quote: null,
          webUrl: null,
          webTitle: null,
          webPublisher: null,
          memberId,
        },
      ],
    };
    for (const unearned of [
      null,
      { ...band, factRefs: ["f9"] },
      { ...band, yearsMin: 20 },
    ]) {
      const result = draft({
        seniorityBand: unearned,
        carried: [carried],
        outputs: [
          proposal([item("Senior to lead level.", ["f1"])], "seniority"),
        ],
      });
      expect(result.seniorityBand).toBeNull();
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        origin: "member",
        sectionKey: "seniority",
      });
      expect(result.counts.bandUnsupportedItems).toBe(1);
    }
  });

  it("drops a band that rests on a reference that lost a conflict", () => {
    const facts = [
      fact({ ref: "f1" }),
      fact({ ref: "f2", itemKind: "meeting_transcript" }),
    ];
    const result = draft({
      facts,
      seniorityBand: band,
      outputs: [
        proposal([], "seniority", [
          { section: "seniority", refs: ["f1", "f2"] },
        ]),
      ],
    });
    expect(result.seniorityBand).toBeNull();
  });

  it("drops an item that cites a fact its call was not sent, or a section it was not asked for", () => {
    const facts = [
      fact({ ref: "f1", sectionKey: "must_have" }),
      fact({ ref: "f2", sectionKey: "nice_to_have" }),
    ];
    const result = draft({
      facts,
      calls: [
        {
          output: proposal([
            item("Six or more years of experience.", ["f1"]),
            item("Experience running Kubernetes.", ["f2"]),
          ]),
          seniorityBand: null,
          sections: ["must_have"],
          refs: ["f1"],
        },
        {
          output: proposal(
            [item("Experience running Kubernetes.", ["f2"])],
            "anti_pattern",
          ),
          seniorityBand: null,
          sections: ["nice_to_have"],
          refs: ["f2"],
        },
      ],
    });
    expect(result.items.map((entry) => entry.text)).toEqual([
      "Six or more years of experience.",
    ]);
    expect(result.counts).toMatchObject({ proposed: 3, unresolved: 2 });
  });

  it("takes the band only from the seniority call", () => {
    const facts = [
      fact({ ref: "f1", sectionKey: "must_have" }),
      fact({ ref: "f2", sectionKey: "seniority" }),
    ];
    const calls = (
      mustHaveBand: RoleContextBrainBandProposal | null,
      seniorityBand: RoleContextBrainBandProposal | null,
    ) => [
      {
        output: proposal([item("Six or more years of experience.", ["f1"])]),
        seniorityBand: mustHaveBand,
        sections: ["must_have"] as const,
        refs: ["f1"],
      },
      {
        output: proposal([item("Senior to lead level.", ["f2"])], "seniority"),
        seniorityBand,
        sections: ["seniority"] as const,
        refs: ["f2"],
      },
    ];
    const earned = { ...band, factRefs: ["f2"] };
    expect(
      draft({ facts, calls: calls({ ...band, factRefs: ["f1"] }, null) })
        .seniorityBand,
    ).toBeNull();
    expect(draft({ facts, calls: calls(null, earned) }).seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
  });

  it("refuses a band that cites a fact the seniority call was not sent", () => {
    const facts = [
      fact({ ref: "f1", sectionKey: "must_have" }),
      fact({ ref: "f2", sectionKey: "seniority" }),
    ];
    const result = draft({
      facts,
      calls: [
        {
          output: proposal(
            [item("Senior to lead level.", ["f2"])],
            "seniority",
          ),
          seniorityBand: { ...band, factRefs: ["f1"] },
          sections: ["seniority"],
          refs: ["f2"],
        },
      ],
    });
    expect(result.seniorityBand).toBeNull();
    expect(result.counts.bandUnsupportedItems).toBe(1);
  });

  it("matches a previous item only in a call that was sent it", () => {
    const previousItems = [
      {
        ref: "p1",
        sectionKey: "must_have" as const,
        text: "Earlier wording.",
        stableKey: "a".repeat(32),
      },
    ];
    const result = draft({
      previousItems,
      calls: [
        {
          output: proposal([
            item("New wording.", ["f1"], { previousRef: "p1" }),
          ]),
          seniorityBand: null,
          sections: ["must_have"],
          refs: ["f1"],
        },
      ],
    });
    expect(result.items).toMatchObject([{ text: "New wording." }]);
    expect(result.items[0]).not.toHaveProperty("stableKey");
  });

  it("drops an item that repeats a selling point of the Company Brain", () => {
    const result = draft({
      sellingPoints: ["  Remote-first,   four-day week. "],
      outputs: [
        proposal(
          [
            item("remote-first, four-day week.", ["f1"]),
            item("Remote-first, four-day week, plus a stipend.", ["f1"]),
          ],
          "selling_point",
        ),
      ],
    });
    expect(result.items.map((entry) => entry.text)).toEqual([
      "Remote-first, four-day week, plus a stipend.",
    ]);
    expect(result.counts.copiedBackground).toBe(1);
  });

  it("puts Member and pinned items first, unchanged, and ignores items of another scope", () => {
    const pinned: CarriedContextBrainItem = {
      sectionKey: "anti_pattern",
      text: "No agency veterans.",
      origin: "composed",
      stableKey: "d".repeat(32),
      pinned: true,
      evidence: [
        {
          position: 1,
          kind: "context_segment",
          contextItemId: transcriptId,
          segmentPosition: 2,
          quote: "No agency veterans.",
          webUrl: null,
          webTitle: null,
          webPublisher: null,
          memberId: null,
        },
      ],
    };
    const result = draft({
      carried: [pinned, { ...pinned, sectionKey: "founders_and_team" }],
      outputs: [proposal([item("Six or more years of experience.", ["f1"])])],
    });
    expect(result.items.map((entry) => entry.sectionKey)).toEqual([
      "anti_pattern",
      "must_have",
    ]);
    expect(result.items[0]).toMatchObject({
      text: "No agency veterans.",
      stableKey: "d".repeat(32),
      pinned: true,
    });
  });

  it("feeds the grounding so a quote that is not in the segment still drops the item", () => {
    const result = draft({
      outputs: [proposal([item("Six or more years of experience.", ["f1"])])],
    });
    const grounded = groundContextBrainDraft(
      {
        scope: "role",
        items: result.items.map((entry) => ({
          ...entry,
          stableKey: "e".repeat(32),
        })),
        seniorityBand: null,
      },
      new Map([[contextBrainSegmentKey(jobDescriptionId, 1), "Other text."]]),
    );
    expect(grounded.items).toHaveLength(0);
    expect(grounded.dropped.ungrounded).toBe(1);
  });
});
