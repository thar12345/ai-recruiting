import {
  emptySourcingBrief,
  sourcingChecklistRequirementV2Schema,
  type SourcingBrief,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  clearResolvedPendingQuestion,
  everySourcingBriefCompanyIdKnown,
  sourcingBriefCitationProblem,
  sourcingBriefCodeRequirements,
  sourcingBriefCompanyIds,
  sourcingBriefEducationProblem,
  sourcingBriefProtectedAttributeFindings,
  textMentionsEducation,
  ungroundedSourcingBriefCompanyIds,
  withCurrentRoleBrainVersion,
  withGroundedSourcingBriefNames,
  type SourcingBriefCitationRoleBrain,
} from "../src/index.ts";

const versionId = "11111111-1111-4111-8111-111111111111";

type Items = SourcingBrief["items"];

function briefWith(items: Partial<Items>): SourcingBrief {
  const empty = emptySourcingBrief(versionId);
  return { ...empty, items: { ...empty.items, ...items } };
}

const companies = (
  list: readonly (readonly [string, string])[],
): NonNullable<Items["target_companies"]["answer"]> => ({
  any: false,
  companies: list.map(([providerCompanyId, name]) => ({
    name,
    providerCompanyId,
  })),
  description: null,
  quantifier: "any",
});

describe("sourcing brief grounding", () => {
  const brief = briefWith({
    excluded_companies: {
      answer: companies([["exa-9", "Initech"]]),
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    },
    target_companies: {
      answer: companies([
        ["exa-1", "acme (guess)"],
        ["exa-2", "Globex"],
      ]),
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    },
  });

  it("lists the ids of both company answers once", () => {
    expect(sourcingBriefCompanyIds(brief)).toEqual(["exa-1", "exa-2", "exa-9"]);
  });

  it("refuses an id no lookup returned and names it", () => {
    const known = new Set(["exa-1", "exa-2"]);
    expect(everySourcingBriefCompanyIdKnown(brief, known)).toBe(false);
    expect(ungroundedSourcingBriefCompanyIds(brief, known)).toEqual(["exa-9"]);
    expect(
      everySourcingBriefCompanyIdKnown(brief, new Set([...known, "exa-9"])),
    ).toBe(true);
  });

  it("accepts a brief that names no company", () => {
    const none = emptySourcingBrief(null);
    expect(everySourcingBriefCompanyIdKnown(none, new Set())).toBe(true);
    expect(ungroundedSourcingBriefCompanyIds(none, new Set())).toEqual([]);
  });

  it("bounds the ids a refusal names to twenty", () => {
    const many = briefWith({
      target_companies: {
        answer: companies(
          Array.from({ length: 30 }, (_, index) => [
            `exa-${String(index)}`,
            `Company ${String(index)}`,
          ]),
        ),
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    expect(ungroundedSourcingBriefCompanyIds(many, new Set())).toHaveLength(20);
  });

  it("replaces a display name with the lookup's and leaves unknown ids alone", () => {
    const named = withGroundedSourcingBriefNames(
      brief,
      new Map([["exa-1", "Acme Corporation"]]),
    );
    expect(
      named.items.target_companies.answer?.companies.map((c) => c.name),
    ).toEqual(["Acme Corporation", "Globex"]);
    expect(named.items.excluded_companies.answer?.companies[0]?.name).toBe(
      "Initech",
    );
    expect(withGroundedSourcingBriefNames(brief, new Map())).toBe(brief);
  });
});

describe("sourcing brief protected attributes", () => {
  const mustHave = (origin: "agent" | "member" | "role_brain") =>
    briefWith({
      must_haves: {
        answer: { mustHaves: [{ origin, text: "Under 30 and female" }] },
        citations: [],
        skipReason: null,
        source: origin,
        status: "answered",
      },
    });

  it("refuses age or gender wording from the agent or a Brain", () => {
    for (const origin of ["agent", "role_brain"] as const) {
      expect(
        sourcingBriefProtectedAttributeFindings(mustHave(origin), () => true),
      ).toEqual([{ itemKey: "must_haves", path: "mustHaves[0]" }]);
    }
  });

  it("allows the same wording when the Member wrote it and the writer shows it", () => {
    expect(
      sourcingBriefProtectedAttributeFindings(mustHave("member"), () => true),
    ).toEqual([]);
  });

  it("screens wording claimed as the Member's when the Member's words do not hold it", () => {
    expect(
      sourcingBriefProtectedAttributeFindings(mustHave("member"), () => false),
    ).toEqual([{ itemKey: "must_haves", path: "mustHaves[0]" }]);
  });

  it("judges each must-have by its own origin", () => {
    const mixed = briefWith({
      must_haves: {
        answer: {
          mustHaves: [
            { origin: "member", text: "Female" },
            { origin: "agent", text: "Young team player" },
            { origin: "agent", text: "Five years of payments experience" },
          ],
        },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    expect(sourcingBriefProtectedAttributeFindings(mixed, () => true)).toEqual([
      { itemKey: "must_haves", path: "mustHaves[1]" },
    ]);
  });

  it("screens the other free text of an item the agent recorded", () => {
    const brief = briefWith({
      compensation: {
        answer: { currency: null, max: null, min: null, note: "women only" },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
      education: {
        answer: {
          degreeLevels: [],
          fields: ["young professionals"],
          schools: [],
        },
        requiredBecause: null,
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
      location: {
        answer: {
          any: false,
          countryCodes: [],
          places: ["Austin, TX", "male-dominated city"],
          relocationOk: null,
          workMode: "any",
        },
        citations: [],
        skipReason: null,
        source: "role_brain",
        status: "answered",
      },
      target_companies: {
        answer: { ...companies([]), description: "teams of men under 35" },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    expect(
      sourcingBriefProtectedAttributeFindings(brief, () => true).map(
        (finding) => `${finding.itemKey}:${finding.path}`,
      ),
    ).toEqual([
      "target_companies:description",
      "location:places[1]",
      "education:fields[0]",
      "compensation:note",
    ]);
  });

  it("does not take a number of years of experience for an age", () => {
    const brief = briefWith({
      must_haves: {
        answer: {
          mustHaves: [{ origin: "agent", text: "10+ years of experience" }],
        },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    expect(sourcingBriefProtectedAttributeFindings(brief, () => true)).toEqual(
      [],
    );
  });

  it("does not screen company names, which come from a lookup", () => {
    const brief = briefWith({
      target_companies: {
        answer: companies([["exa-7", "Young & Rubicam"]]),
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
    });
    expect(sourcingBriefProtectedAttributeFindings(brief, () => true)).toEqual(
      [],
    );
  });
});

describe("sourcing brief education requirement", () => {
  const roleBrain = {
    items: [
      { ordinal: 0, section: "must_have", text: "Five years of payments work" },
      {
        ordinal: 1,
        section: "must_have",
        text: "A master's degree in computer science",
      },
      {
        ordinal: 2,
        section: "nice_to_have",
        text: "Bachelor degree preferred",
      },
    ],
    versionId,
  };
  const required = (
    requiredBecause: SourcingBrief["items"]["education"]["requiredBecause"],
    briefVersion: string | null = versionId,
  ): SourcingBrief => {
    const empty = emptySourcingBrief(briefVersion);
    return {
      ...empty,
      items: {
        ...empty.items,
        education: { ...empty.items.education, requiredBecause },
      },
    };
  };
  const cite = (ordinal: number, roleBrainVersionId = versionId) =>
    ({ kind: "role_brain", ordinal, roleBrainVersionId }) as const;

  it("accepts a cited must-have that is about education", () => {
    expect(
      sourcingBriefEducationProblem(required(cite(1)), roleBrain),
    ).toBeNull();
  });

  it("accepts the Member's own requirement and an optional education item", () => {
    expect(
      sourcingBriefEducationProblem(required({ kind: "member" }), roleBrain),
    ).toBeNull();
    expect(sourcingBriefEducationProblem(required(null), roleBrain)).toBeNull();
  });

  it("refuses a citation that does not exist, is not about education, or is not a must-have", () => {
    expect(sourcingBriefEducationProblem(required(cite(9)), roleBrain)).toBe(
      "education_cite_unknown",
    );
    expect(sourcingBriefEducationProblem(required(cite(0)), roleBrain)).toBe(
      "education_cite_not_education",
    );
    expect(sourcingBriefEducationProblem(required(cite(2)), roleBrain)).toBe(
      "education_cite_unknown",
    );
  });

  it("refuses a citation to another Role Brain version", () => {
    const other = "22222222-2222-4222-8222-222222222222";
    expect(
      sourcingBriefEducationProblem(required(cite(1, other)), roleBrain),
    ).toBe("education_cite_wrong_version");
    expect(
      sourcingBriefEducationProblem(required(cite(1), other), roleBrain),
    ).toBe("education_cite_wrong_version");
    expect(
      sourcingBriefEducationProblem(required(cite(1)), {
        ...roleBrain,
        versionId: null,
      }),
    ).toBe("education_cite_wrong_version");
  });

  it("recognises education words and ignores near misses", () => {
    for (const text of [
      "PhD preferred",
      "Has an MBA",
      "University of Texas",
      "B.Sc. in physics",
    ]) {
      expect(textMentionsEducation(text)).toBe(true);
    }
    for (const text of [
      "Masterful communicator",
      "Collegial culture fit",
      "Built a degreeless pipeline",
    ]) {
      expect(textMentionsEducation(text)).toBe(false);
    }
  });
});

describe("sourcing brief code requirements", () => {
  const anyLocation: NonNullable<Items["location"]["answer"]> = {
    any: true,
    countryCodes: [],
    places: [],
    relocationOk: null,
    workMode: "any",
  };

  it("produces nothing for an empty brief or for every item answered any", () => {
    expect(sourcingBriefCodeRequirements(emptySourcingBrief(null))).toEqual([]);
    const anyAnswer: NonNullable<Items["target_companies"]["answer"]> = {
      any: true,
      companies: [],
      description: null,
      quantifier: "any",
    };
    const brief = briefWith({
      excluded_companies: {
        answer: anyAnswer,
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      location: {
        answer: anyLocation,
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      target_companies: {
        answer: anyAnswer,
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    expect(sourcingBriefCodeRequirements(brief)).toEqual([]);
  });

  it("turns named companies and countries into rules that pass the v2 requirement schema", () => {
    const brief = briefWith({
      excluded_companies: {
        answer: { ...companies([["exa-9", "Initech"]]), quantifier: "current" },
        citations: [],
        skipReason: null,
        source: "agent",
        status: "answered",
      },
      location: {
        answer: {
          any: false,
          countryCodes: ["US", "CA"],
          places: ["Austin, TX"],
          relocationOk: null,
          workMode: "hybrid",
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      target_companies: {
        answer: {
          ...companies([
            ["exa-1", "Acme Corporation"],
            ["exa-2", "Globex"],
          ]),
          quantifier: "current",
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    const requirements = sourcingBriefCodeRequirements(brief);
    expect(requirements.map((requirement) => requirement.rule)).toEqual([
      {
        companyIds: ["exa-1", "exa-2"],
        kind: "employer",
        quantifier: "current",
        values: ["Acme Corporation", "Globex"],
      },
      {
        kind: "group",
        op: "not",
        rules: [
          {
            companyIds: ["exa-9"],
            kind: "employer",
            quantifier: "current",
            values: ["Initech"],
          },
        ],
      },
      { countryCodes: ["US", "CA"], kind: "person_country" },
    ]);
    expect(requirements.map((requirement) => requirement.origin)).toEqual([
      "member",
      "agent",
      "member",
    ]);
    for (const requirement of requirements) {
      expect(
        sourcingChecklistRequirementV2Schema.safeParse(requirement).success,
      ).toBe(true);
    }
    expect(new Set(requirements.map((r) => r.id)).size).toBe(3);
  });

  it("makes no rule from a description alone or from a place with no country", () => {
    const brief = briefWith({
      location: {
        answer: {
          any: false,
          countryCodes: [],
          places: ["Austin, TX"],
          relocationOk: null,
          workMode: "any",
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      target_companies: {
        answer: { ...companies([]), description: "seed-stage fintechs" },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    expect(sourcingBriefCodeRequirements(brief)).toEqual([]);
  });

  it("keeps a long company list inside the requirement label limit", () => {
    const brief = briefWith({
      target_companies: {
        answer: companies(
          Array.from({ length: 40 }, (_, index) => [
            `exa-${String(index)}`,
            `A synthetic company named number ${String(index)}`,
          ]),
        ),
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    const [requirement] = sourcingBriefCodeRequirements(brief);
    expect(requirement!.label.length).toBeLessThanOrEqual(200);
    expect(
      sourcingChecklistRequirementV2Schema.safeParse(requirement).success,
    ).toBe(true);
  });
});

describe("sourcing brief Role Brain citations", () => {
  const otherVersionId = "22222222-2222-4222-8222-222222222222";
  const roleBrain: SourcingBriefCitationRoleBrain = {
    items: [
      { ordinal: 0, section: "location_rule", text: "Based in Europe" },
      { ordinal: 1, section: "location_rule", text: "Remote within the EU" },
      { ordinal: 0, section: "salary_band", text: "EUR 90k to 120k" },
      { ordinal: 0, section: "must_have", text: "Payments experience" },
    ],
    state: "approved",
    versionId,
  };
  const euLocation: NonNullable<Items["location"]["answer"]> = {
    any: false,
    countryCodes: ["DE"],
    places: [],
    relocationOk: null,
    workMode: "remote",
  };
  const fromBrain = (
    citations: Items["location"]["citations"],
  ): Items["location"] => ({
    answer: euLocation,
    citations,
    skipReason: null,
    source: "role_brain",
    status: "answered",
  });
  const cite = (
    section: Items["location"]["citations"][number]["section"],
    ordinal: number,
    roleBrainVersionId = versionId,
  ) => ({ ordinal, roleBrainVersionId, section });
  const problem = (
    citations: Items["location"]["citations"],
    brain: SourcingBriefCitationRoleBrain = roleBrain,
  ) =>
    sourcingBriefCitationProblem(
      briefWith({ location: fromBrain(citations) }),
      brain,
      ["location"],
    );

  it("accepts a Role Brain answer that cites lines the approved version has", () => {
    expect(problem([cite("location_rule", 0)])).toBeNull();
    expect(
      problem([cite("location_rule", 0), cite("location_rule", 1)]),
    ).toBeNull();
  });

  it("refuses a Role Brain answer without a citation", () => {
    expect(problem([])).toEqual({
      itemKey: "location",
      problem: "citation_missing",
    });
  });

  it("refuses a line of another version, or of a Brain that is not approved", () => {
    expect(problem([cite("location_rule", 0, otherVersionId)])).toEqual({
      itemKey: "location",
      problem: "citation_wrong_version",
    });
    for (const state of [
      "absent",
      "not_approved",
      "changed_since_approval",
    ] as const) {
      expect(
        problem([cite("location_rule", 0)], { ...roleBrain, state }),
      ).toEqual({ itemKey: "location", problem: "citation_wrong_version" });
    }
    expect(
      problem([cite("location_rule", 0)], { ...roleBrain, versionId: null }),
    ).toEqual({ itemKey: "location", problem: "citation_wrong_version" });
    expect(
      sourcingBriefCitationProblem(
        {
          ...briefWith({
            location: fromBrain([cite("location_rule", 0, otherVersionId)]),
          }),
          roleBrainVersionId: otherVersionId,
        },
        roleBrain,
        ["location"],
      ),
    ).toMatchObject({ problem: "citation_wrong_version" });
  });

  it("refuses a line from a section that cannot support the item", () => {
    expect(problem([cite("salary_band", 0)])).toEqual({
      itemKey: "location",
      problem: "citation_section_mismatch",
    });
  });

  it("refuses a line the version does not have, including one past the lines read", () => {
    expect(problem([cite("location_rule", 7)])).toEqual({
      itemKey: "location",
      problem: "citation_unknown",
    });
    expect(problem([cite("location_rule", 80)])).toEqual({
      itemKey: "location",
      problem: "citation_unknown",
    });
  });

  it("tells ordinals of different sections apart", () => {
    const salary: Items["compensation"] = {
      answer: { currency: "EUR", max: 120_000, min: 90_000, note: null },
      citations: [cite("salary_band", 0)] as never,
      skipReason: null,
      source: "role_brain",
      status: "answered",
    };
    expect(
      sourcingBriefCitationProblem(
        briefWith({ compensation: salary }),
        roleBrain,
        ["compensation"],
      ),
    ).toBeNull();
  });

  it("asks a must-have list for a citation when any entry came from the Role Brain", () => {
    const mustHaves = (
      origin: "member" | "role_brain",
      citations: Items["must_haves"]["citations"],
    ): Items["must_haves"] => ({
      answer: {
        mustHaves: [
          { origin: "member", text: "Knows our stack" },
          { origin, text: "Payments experience" },
        ],
      },
      citations,
      skipReason: null,
      source: "member",
      status: "answered",
    });
    const check = (item: Items["must_haves"]) =>
      sourcingBriefCitationProblem(briefWith({ must_haves: item }), roleBrain, [
        "must_haves",
      ]);
    expect(check(mustHaves("role_brain", []))).toEqual({
      itemKey: "must_haves",
      problem: "citation_missing",
    });
    expect(check(mustHaves("role_brain", [cite("must_have", 0)]))).toBeNull();
    expect(check(mustHaves("member", []))).toBeNull();
  });

  it("looks only at the keys it is given and at answered items", () => {
    const uncited = briefWith({ location: fromBrain([]) });
    expect(sourcingBriefCitationProblem(uncited, roleBrain, [])).toBeNull();
    expect(
      sourcingBriefCitationProblem(uncited, roleBrain, ["seniority"]),
    ).toBeNull();
    expect(
      sourcingBriefCitationProblem(emptySourcingBrief(versionId), roleBrain, [
        "location",
      ]),
    ).toBeNull();
  });
});

describe("pinning a brief to the current Role Brain version", () => {
  const otherVersionId = "22222222-2222-4222-8222-222222222222";
  const cited: Items["location"] = {
    answer: {
      any: true,
      countryCodes: [],
      places: [],
      relocationOk: null,
      workMode: "any",
    },
    citations: [
      { ordinal: 0, roleBrainVersionId: versionId, section: "location_rule" },
    ],
    skipReason: null,
    source: "role_brain",
    status: "answered",
  };

  it("moves the pin of a brief that rests on no Role Brain line", () => {
    expect(
      withCurrentRoleBrainVersion(emptySourcingBrief(null), versionId)
        .roleBrainVersionId,
    ).toBe(versionId);
    expect(
      withCurrentRoleBrainVersion(emptySourcingBrief(versionId), otherVersionId)
        .roleBrainVersionId,
    ).toBe(otherVersionId);
  });

  it("keeps the pin under a citation, a Role Brain education requirement or a cited recommendation", () => {
    const keep = (brief: SourcingBrief) =>
      withCurrentRoleBrainVersion(brief, otherVersionId).roleBrainVersionId;
    expect(keep(briefWith({ location: cited }))).toBe(versionId);
    expect(
      keep(
        briefWith({
          education: {
            answer: null,
            citations: [],
            requiredBecause: {
              kind: "role_brain",
              ordinal: 1,
              roleBrainVersionId: versionId,
            },
            skipReason: null,
            source: null,
            status: "open",
          },
        }),
      ),
    ).toBe(versionId);
    expect(
      keep({
        ...emptySourcingBrief(versionId),
        pendingQuestion: {
          kind: "card",
          questions: [
            {
              itemKey: "location",
              kind: "choice",
              options: [
                { answer: cited.answer!, label: "Anywhere", recommended: true },
              ],
              recommendedFrom: {
                citation: cited.citations[0]!,
                section: "location_rule",
                source: "role_brain",
              },
              text: "Where?",
            },
          ],
          toolCallId: "33333333-3333-4333-8333-333333333333",
          turnId: "44444444-4444-4444-8444-444444444444",
        },
      }),
    ).toBe(versionId);
  });

  it("leaves a brief alone when the version is unknown", () => {
    const brief = emptySourcingBrief(versionId);
    expect(withCurrentRoleBrainVersion(brief, null)).toBe(brief);
  });
});

describe("clearing a resolved pending question", () => {
  const cardOf = (...itemKeys: ("location" | "seniority")[]) =>
    ({
      kind: "card",
      questions: itemKeys.map((itemKey) => ({
        itemKey,
        kind: "choice",
        options: [
          {
            answer:
              itemKey === "location"
                ? {
                    any: true,
                    countryCodes: [],
                    places: [],
                    relocationOk: null,
                    workMode: "any",
                  }
                : {
                    any: true,
                    leadsTeam: null,
                    levels: [],
                    maxYears: null,
                    minYears: null,
                  },
            label: "Any",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "agent" },
        text: "Question?",
      })),
      toolCallId: "33333333-3333-4333-8333-333333333333",
      turnId: "44444444-4444-4444-8444-444444444444",
    }) as never;
  const skipped: Items["location"] = {
    answer: null,
    citations: [],
    skipReason: "unknown",
    source: "member",
    status: "skipped",
  };

  it("keeps a card until every one of its items is answered or skipped", () => {
    const waiting = {
      ...emptySourcingBrief(null),
      pendingQuestion: cardOf("location", "seniority"),
    };
    expect(clearResolvedPendingQuestion(waiting)).toBe(waiting);
    const half = {
      ...waiting,
      items: { ...waiting.items, location: skipped },
    };
    expect(clearResolvedPendingQuestion(half)).toBe(half);
    const both = {
      ...half,
      items: { ...half.items, seniority: skipped as Items["seniority"] },
    };
    expect(clearResolvedPendingQuestion(both).pendingQuestion).toBeNull();
  });

  it("clears the single-item form once that item is resolved, and does nothing with no question", () => {
    const item = {
      ...emptySourcingBrief(null),
      pendingQuestion: {
        itemKey: "location" as const,
        kind: "item" as const,
        toolCallId: "33333333-3333-4333-8333-333333333333",
        turnId: "44444444-4444-4444-8444-444444444444",
      },
    };
    expect(clearResolvedPendingQuestion(item).pendingQuestion).not.toBeNull();
    expect(
      clearResolvedPendingQuestion({
        ...item,
        items: { ...item.items, location: skipped },
      }).pendingQuestion,
    ).toBeNull();
    const none = emptySourcingBrief(null);
    expect(clearResolvedPendingQuestion(none)).toBe(none);
  });
});
