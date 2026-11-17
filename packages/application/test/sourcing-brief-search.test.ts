import {
  emptySourcingBrief,
  sourcingChecklistSpecV2Schema,
  sourcingQueryPlanMaximumQueryLength,
  sourcingRunDefaultCostCapMicroUsd,
  type SourcingBrief,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  compileSourcingBriefSearch,
  type SourcingBriefSearchModelInput,
} from "../src/index.ts";

const versionId = "11111111-1111-4111-8111-111111111111";
type Items = SourcingBrief["items"];

const answered = <T>(
  answer: T,
  source: "agent" | "member" = "member",
): Readonly<{
  answer: T;
  citations: [];
  skipReason: null;
  source: "agent" | "member";
  status: "answered";
}> => ({
  answer,
  citations: [],
  skipReason: null,
  source,
  status: "answered",
});

const companies = (
  list: readonly (readonly [string, string])[],
  quantifier: "any" | "current" = "any",
) => ({
  any: false,
  companies: list.map(([providerCompanyId, name]) => ({
    name,
    providerCompanyId,
  })),
  description: null,
  quantifier,
});

const anyCompanies = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any" as const,
};

function readyBrief(overrides: Partial<Items> = {}): SourcingBrief {
  const empty = emptySourcingBrief(versionId);
  return {
    ...empty,
    items: {
      ...empty.items,
      excluded_companies: answered(anyCompanies),
      location: answered({
        any: true,
        countryCodes: [],
        places: [],
        relocationOk: null,
        workMode: "any",
      }),
      seniority: answered({
        any: true,
        leadsTeam: null,
        levels: [],
        maxYears: null,
        minYears: null,
      }),
      target_companies: answered(anyCompanies),
      ...overrides,
    } as Items,
  };
}

const input = (
  overrides: Partial<SourcingBriefSearchModelInput> = {},
): SourcingBriefSearchModelInput => ({
  preferences: [],
  summary: "Account executives for a synthetic analytics company.",
  variants: [
    {
      numResults: 50,
      query: "account executives selling analytics software in Synthetic City",
    },
  ],
  ...overrides,
});

const context = {
  grounded: new Map([
    ["exa-1", "Acme Corporation"],
    ["exa-2", "Globex"],
    ["exa-9", "Initech"],
  ]),
  maximumCostMicroUsd: sourcingRunDefaultCostCapMicroUsd,
  roleBrainState: "approved" as const,
};

function compiled(brief: SourcingBrief, model = input()) {
  const result = compileSourcingBriefSearch(brief, model, context);
  if (!result.ok) throw new Error(`refused: ${result.refusal.reason}`);
  return result;
}

describe("compiling a brief into a search", () => {
  it("makes a valid spec with no requirement when every item answers any", () => {
    const { spec, promptText } = compiled(readyBrief());
    expect(sourcingChecklistSpecV2Schema.safeParse(spec).success).toBe(true);
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking).toEqual([]);
    expect(spec.definitions).toEqual([]);
    expect(spec.queryPlan.variants).toHaveLength(1);
    expect(promptText).toBe(input().summary);
  });

  it("turns the company answers into an employer rule and a not group, under the lookup's names", () => {
    const { spec } = compiled(
      readyBrief({
        excluded_companies: answered(companies([["exa-9", "initech guess"]])),
        target_companies: answered(
          companies(
            [
              ["exa-1", "acme guess"],
              ["exa-2", "globex guess"],
            ],
            "current",
          ),
        ),
      }),
    );
    expect(spec.requirements.map((requirement) => requirement.id)).toEqual([
      "brief-target-companies",
      "brief-excluded-companies",
    ]);
    expect(spec.requirements[0]?.rule).toMatchObject({
      companyIds: ["exa-1", "exa-2"],
      kind: "employer",
      quantifier: "current",
      values: ["Acme Corporation", "Globex"],
    });
    expect(spec.requirements[1]?.rule).toMatchObject({
      kind: "group",
      op: "not",
    });
  });

  it("maps a country list to person_country and keeps the Member as the origin", () => {
    const { spec } = compiled(
      readyBrief({
        location: answered({
          any: false,
          countryCodes: ["US", "CA"],
          places: [],
          relocationOk: null,
          workMode: "remote",
        }),
      }),
    );
    expect(spec.requirements).toHaveLength(1);
    expect(spec.requirements[0]).toMatchObject({
      origin: "member",
      rule: { countryCodes: ["US", "CA"], kind: "person_country" },
    });
  });

  it("makes years a years_of_experience rule with the default allowance and level one judgement", () => {
    const { spec } = compiled(
      readyBrief({
        seniority: answered(
          {
            any: false,
            leadsTeam: true,
            levels: ["senior", "lead"],
            maxYears: 8,
            minYears: 5,
          },
          "agent",
        ),
      }),
    );
    expect(spec.requirements).toEqual([
      {
        allowance: { max: 2, min: 1 },
        id: "brief-seniority-years",
        label: "5 to 8 years of experience",
        origin: "agent",
        rule: { kind: "years_of_experience", max: 8, min: 5 },
      },
      {
        allowance: { max: null, min: null },
        id: "brief-seniority-level",
        label: "Works at the senior or lead level and leads a team",
        origin: "agent",
        rule: {
          kind: "judgement",
          text: "Works at the senior or lead level and leads a team",
        },
      },
    ]);
  });

  it("treats a minimum of zero years as no bound", () => {
    const { spec } = compiled(
      readyBrief({
        seniority: answered({
          any: false,
          leadsTeam: false,
          levels: [],
          maxYears: null,
          minYears: 0,
        }),
      }),
    );
    expect(spec.requirements.map((requirement) => requirement.id)).toEqual([
      "brief-seniority-level",
    ]);
    expect(spec.requirements[0]?.rule).toEqual({
      kind: "judgement",
      text: "Does not lead a team",
    });
  });

  it("requires schools and a degree judgement when a Brain item requires education", () => {
    const { spec } = compiled(
      readyBrief({
        education: {
          answer: {
            degreeLevels: ["bachelor", "master"],
            fields: ["computer science"],
            schools: ["Synthetic University"],
          },
          requiredBecause: { kind: "member" },
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      }),
    );
    expect(spec.requirements.map((requirement) => requirement.rule)).toEqual([
      { kind: "school", values: ["Synthetic University"] },
      {
        kind: "judgement",
        text: "Holds a bachelor's degree or master's degree in computer science",
      },
    ]);
    expect(spec.ranking).toEqual([]);
  });

  it("ranks education instead of requiring it when nothing requires it", () => {
    const { spec } = compiled(
      readyBrief({
        education: {
          answer: {
            degreeLevels: ["master"],
            fields: [],
            schools: ["Synthetic University"],
          },
          requiredBecause: null,
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      }),
    );
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking).toEqual([
      {
        companyIds: null,
        kind: "judgement",
        max: null,
        min: null,
        signal: null,
        text: "Holds a master's degree; studied at Synthetic University",
        values: null,
        weight: "medium",
      },
    ]);
  });

  it("makes each must-have a judgement requirement with its own origin and never compiles compensation", () => {
    const { spec } = compiled(
      readyBrief({
        compensation: answered({
          currency: "USD",
          max: 200_000,
          min: 150_000,
          note: null,
        }),
        must_haves: answered({
          mustHaves: [
            { origin: "member", text: "Has sold to banks" },
            { origin: "role_brain", text: "Has run a sales team" },
            { origin: "member", text: "Has sold to banks" },
          ],
        }),
      }),
    );
    expect(
      spec.requirements.map((requirement) => [
        requirement.id,
        requirement.origin,
        requirement.rule,
      ]),
    ).toEqual([
      [
        "brief-must-have-1",
        "member",
        { kind: "judgement", text: "Has sold to banks" },
      ],
      [
        "brief-must-have-2",
        "agent",
        { kind: "judgement", text: "Has run a sales team" },
      ],
    ]);
    expect(JSON.stringify(spec)).not.toContain("150000");
  });

  it("ranks the must-haves a Role Brain filled in on its own instead of requiring them", () => {
    const { spec } = compiled(
      readyBrief({
        must_haves: {
          answer: {
            mustHaves: [
              { origin: "role_brain", text: "Has run a sales team" },
              { origin: "role_brain", text: "Writes sharp outbound email" },
            ],
          },
          citations: [
            { ordinal: 0, roleBrainVersionId: versionId, section: "must_have" },
          ],
          skipReason: null,
          source: "role_brain",
          status: "answered",
        },
      } as Partial<Items>),
    );
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking.map((criterion) => criterion.text)).toEqual([
      "Has run a sales team",
      "Writes sharp outbound email",
    ]);
  });

  it("adds the agent's preferences as ranking, deduplicated and capped at five", () => {
    const { spec } = compiled(
      readyBrief(),
      input({
        preferences: [
          "Fintech experience",
          "Fintech experience",
          "Startup experience",
          "Enterprise sales",
          "Open source",
          "Public speaking",
          "Writes publicly",
        ],
      }),
    );
    expect(spec.ranking.map((criterion) => criterion.text)).toEqual([
      "Fintech experience",
      "Startup experience",
      "Enterprise sales",
      "Open source",
    ]);
  });

  it("compiles a brief with every item open once the Role Brain is approved", () => {
    const { spec } = compiled(emptySourcingBrief(versionId));
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking).toEqual([]);
  });

  it("compiles nothing for a skipped item", () => {
    const skipped = (skipReason: "no_preference" | "unknown") => ({
      answer: null,
      citations: [],
      skipReason,
      source: "member" as const,
      status: "skipped" as const,
    });
    const { spec } = compiled(
      readyBrief({
        company_type: skipped("unknown"),
        location: skipped("no_preference"),
        target_companies: skipped("unknown"),
      }),
    );
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking).toEqual([]);
  });

  it("refuses while a question waits or the Role Brain is not approved", () => {
    const waiting: SourcingBrief = {
      ...emptySourcingBrief(versionId),
      pendingQuestion: {
        itemKey: "location",
        kind: "item",
        toolCallId: "22222222-2222-4222-8222-222222222222",
        turnId: "33333333-3333-4333-8333-333333333333",
      },
    };
    expect(compileSourcingBriefSearch(waiting, input(), context)).toEqual({
      ok: false,
      refusal: { reason: "brief_not_ready" },
    });
    for (const roleBrainState of [
      "absent",
      "not_approved",
      "changed_since_approval",
    ] as const) {
      expect(
        compileSourcingBriefSearch(emptySourcingBrief(versionId), input(), {
          ...context,
          roleBrainState,
        }),
      ).toEqual({ ok: false, refusal: { reason: "brief_not_ready" } });
    }
  });

  it("turns a company type into one ranking preference about the current employer", () => {
    const { spec } = compiled(
      readyBrief({
        company_type: answered({
          any: false,
          description: "seed-stage fintechs",
          fundingStages: ["seed", "series_a"],
          highGrowth: true,
          industries: ["fintech", "payments"],
          minTotalRaisedUsd: 10_000_000,
        }),
      }),
      input({ preferences: ["Fintech experience"] }),
    );
    expect(spec.requirements).toEqual([]);
    expect(spec.ranking.map((criterion) => criterion.text)).toEqual([
      "Works at a company that matches seed-stage fintechs, works in fintech or payments, is at the seed or Series A funding stage, has raised at least $10,000,000 and is growing fast",
      "Fintech experience",
    ]);
    expect(spec.ranking[0]).toMatchObject({
      kind: "judgement",
      weight: "medium",
    });
  });

  it("says a single company-type fact plainly and reads highGrowth false as a fact", () => {
    const only = (answer: object) =>
      compiled(
        readyBrief({
          company_type: answered({
            any: false,
            description: null,
            fundingStages: [],
            highGrowth: null,
            industries: [],
            minTotalRaisedUsd: null,
            ...answer,
          }),
        }),
      ).spec.ranking.map((criterion) => criterion.text);
    expect(only({ industries: ["fintech"] })).toEqual([
      "Works at a company that works in fintech",
    ]);
    expect(only({ highGrowth: false })).toEqual([
      "Works at a company that is not a high-growth company",
    ]);
  });

  it("drops a company-type description's closing stop before the next clause", () => {
    const { spec } = compiled(
      readyBrief({
        company_type: answered({
          any: false,
          description: "Startups like Acme Corporation.",
          fundingStages: [],
          highGrowth: true,
          industries: [],
          minTotalRaisedUsd: null,
        }),
      } as Partial<Items>),
    );
    expect(spec.ranking.map((criterion) => criterion.text)).toEqual([
      "Works at a company that matches Startups like Acme Corporation and is growing fast",
    ]);
  });

  it("compiles nothing for a company type answered any", () => {
    const { spec } = compiled(
      readyBrief({
        company_type: answered({
          any: true,
          description: null,
          fundingStages: [],
          highGrowth: null,
          industries: [],
          minTotalRaisedUsd: null,
        }),
      }),
    );
    expect(spec.ranking).toEqual([]);
  });

  it("de-duplicates a company type the agent also lists as a preference", () => {
    const text = "Works at a company that works in fintech";
    const { spec } = compiled(
      readyBrief({
        company_type: answered({
          any: false,
          description: null,
          fundingStages: [],
          highGrowth: null,
          industries: ["fintech"],
          minTotalRaisedUsd: null,
        }),
      }),
      input({ preferences: [text] }),
    );
    expect(spec.ranking.map((criterion) => criterion.text)).toEqual([text]);
  });

  it("refuses a company type that is longer than a criterion holds", () => {
    expect(
      compileSourcingBriefSearch(
        readyBrief({
          company_type: answered({
            any: false,
            description: "a".repeat(290),
            fundingStages: [],
            highGrowth: null,
            industries: [],
            minTotalRaisedUsd: null,
          }),
        }),
        input(),
        context,
      ),
    ).toEqual({ ok: false, refusal: { reason: "brief_text_too_long" } });
  });

  it("counts a company type against the twelve judgement criteria", () => {
    const brief = readyBrief({
      company_type: answered({
        any: false,
        description: null,
        fundingStages: [],
        highGrowth: true,
        industries: [],
        minTotalRaisedUsd: null,
      }),
      must_haves: answered({
        mustHaves: Array.from({ length: 10 }, (_, index) => ({
          origin: "member" as const,
          text: `Must have number ${String(index)}`,
        })),
      }),
    });
    expect(
      compileSourcingBriefSearch(
        brief,
        input({ preferences: ["One"] }),
        context,
      ).ok,
    ).toBe(true);
    expect(
      compileSourcingBriefSearch(
        brief,
        input({ preferences: ["One", "Two"] }),
        context,
      ),
    ).toEqual({
      ok: false,
      refusal: { reason: "brief_too_many_requirements" },
    });
  });

  it("makes a Role Brain answer an agent-origin requirement", () => {
    const { spec } = compiled(
      readyBrief({
        target_companies: {
          answer: companies([["exa-1", "Acme"]], "current"),
          citations: [
            {
              ordinal: 0,
              roleBrainVersionId: versionId,
              section: "target_company",
            },
          ],
          skipReason: null,
          source: "role_brain",
          status: "answered",
        },
      }),
    );
    expect(spec.requirements[0]).toMatchObject({
      id: "brief-target-companies",
      origin: "agent",
    });
  });

  it("refuses more than twelve judgement criteria, or more than twelve requirements", () => {
    const mustHaves = Array.from({ length: 10 }, (_, index) => ({
      origin: "member" as const,
      text: `Must have number ${String(index)}`,
    }));
    const brief = readyBrief({ must_haves: answered({ mustHaves }) });
    expect(
      compileSourcingBriefSearch(
        brief,
        input({ preferences: ["One", "Two"] }),
        context,
      ).ok,
    ).toBe(true);
    const tooMany = compileSourcingBriefSearch(
      brief,
      input({ preferences: ["One", "Two", "Three"] }),
      context,
    );
    expect(tooMany).toEqual({
      ok: false,
      refusal: { reason: "brief_too_many_requirements" },
    });
    const withSeniority = compileSourcingBriefSearch(
      readyBrief({
        must_haves: answered({ mustHaves }),
        seniority: answered({
          any: false,
          leadsTeam: true,
          levels: ["senior"],
          maxYears: null,
          minYears: 5,
        }),
        target_companies: answered(companies([["exa-1", "Acme"]])),
      }),
      input({ preferences: ["One"] }),
      context,
    );
    expect(withSeniority).toEqual({
      ok: false,
      refusal: { reason: "brief_too_many_requirements" },
    });
  });

  it("refuses a judgement built from the brief that passes what a criterion holds", () => {
    const fields = Array.from(
      { length: 6 },
      (_, index) => `${"field ".repeat(8)}${String(index)}`,
    );
    const result = compileSourcingBriefSearch(
      readyBrief({
        education: {
          answer: { degreeLevels: [], fields, schools: [] },
          requiredBecause: { kind: "member" },
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      }),
      input(),
      context,
    );
    expect(result).toEqual({
      ok: false,
      refusal: { reason: "brief_text_too_long" },
    });
  });

  it("refuses a summary that asks for an age or a gender", () => {
    const result = compileSourcingBriefSearch(
      readyBrief(),
      input({ summary: "Young account executives in Synthetic City." }),
      context,
    );
    expect(result).toEqual({
      ok: false,
      refusal: { reason: "summary_protected_attribute" },
    });
  });

  it("lets only a Member-origin must-have carry protected wording, never a variant", () => {
    const protectedMustHave = (origin: "agent" | "member") =>
      readyBrief({
        must_haves: answered({
          mustHaves: [{ origin, text: "Is under 30 years old" }],
        }),
      });
    expect(
      compileSourcingBriefSearch(protectedMustHave("member"), input(), context)
        .ok,
    ).toBe(true);
    expect(
      compileSourcingBriefSearch(protectedMustHave("agent"), input(), context),
    ).toEqual({ ok: false, refusal: { reason: "spec_protected_attribute" } });
    expect(
      compileSourcingBriefSearch(
        readyBrief(),
        input({
          variants: [{ numResults: 10, query: "women account executives" }],
        }),
        context,
      ),
    ).toEqual({
      ok: false,
      refusal: { reason: "query_plan_protected_attribute" },
    });
  });

  it("refuses a company no lookup grounded and a plan over the cost cap", () => {
    const ungrounded = readyBrief({
      target_companies: answered(companies([["exa-404", "Nowhere Inc"]])),
    });
    expect(compileSourcingBriefSearch(ungrounded, input(), context)).toEqual({
      ok: false,
      refusal: { reason: "proposal_company_ungrounded" },
    });
    const variants = Array.from({ length: 25 }, (_, index) => ({
      numResults: 100,
      query: `account executives in synthetic city variant ${String(index)}`,
    }));
    expect(
      compileSourcingBriefSearch(readyBrief(), input({ variants }), {
        ...context,
        maximumCostMicroUsd: 2_000_000,
      }),
    ).toEqual({ ok: false, refusal: { reason: "query_plan_over_cost_cap" } });
    expect(
      compileSourcingBriefSearch(readyBrief(), input({ variants }), context).ok,
    ).toBe(true);
  });

  it("refuses a variant list the schema refuses", () => {
    expect(
      compileSourcingBriefSearch(
        readyBrief(),
        input({ variants: [] }),
        context,
      ),
    ).toEqual({ ok: false, refusal: { reason: "proposal_schema_invalid" } });
  });

  it("adds the brief's place, years and current target companies to every web search", () => {
    const { spec } = compiled(
      readyBrief({
        location: answered({
          any: false,
          countryCodes: ["US"],
          places: ["New York City, NY"],
          relocationOk: true,
          workMode: "onsite",
        }),
        seniority: answered({
          any: false,
          leadsTeam: false,
          levels: ["junior", "mid"],
          maxYears: 4,
          minYears: 1,
        }),
        target_companies: answered(
          companies(
            [
              ["exa-1", "Acme Corporation"],
              ["exa-2", "Globex"],
            ],
            "current",
          ),
        ),
      }),
      input({
        variants: [
          { numResults: 40, query: "sales development representatives." },
          { numResults: 30, query: "outbound business development reps" },
        ],
      }),
    );
    expect(spec.queryPlan.variants).toEqual([
      {
        numResults: 40,
        query:
          "sales development representatives, based in New York City, NY, with 1 to 4 years of experience, currently at Acme Corporation or Globex.",
      },
      {
        numResults: 30,
        query:
          "outbound business development reps, based in New York City, NY, with 1 to 4 years of experience, currently at Acme Corporation or Globex.",
      },
    ]);
  });

  it("names the countries when the brief lists no place, and past employers for any quantifier", () => {
    const { spec } = compiled(
      readyBrief({
        location: answered({
          any: false,
          countryCodes: ["US", "CA"],
          places: [],
          relocationOk: null,
          workMode: "remote",
        }),
        seniority: answered({
          any: false,
          leadsTeam: null,
          levels: [],
          maxYears: null,
          minYears: 5,
        }),
        target_companies: answered(companies([["exa-2", "Globex"]])),
      }),
    );
    expect(spec.queryPlan.variants[0]?.query).toBe(
      "account executives selling analytics software in Synthetic City, based in United States or Canada, with at least 5 years of experience, who have worked at Globex.",
    );
  });

  it("leaves a web search alone when the brief requires nothing a search can scope, or it already says it", () => {
    expect(compiled(readyBrief()).spec.queryPlan.variants).toEqual(
      input().variants,
    );
    const brief = readyBrief({
      seniority: answered({
        any: false,
        leadsTeam: null,
        levels: [],
        maxYears: 3,
        minYears: null,
      }),
    });
    const scoped = "account executives, with at most 3 years of experience.";
    expect(
      compiled(brief, input({ variants: [{ numResults: 10, query: scoped }] }))
        .spec.queryPlan.variants[0]?.query,
    ).toBe(scoped);
  });

  it("leaves out a part of the scope the web search already says", () => {
    const brief = readyBrief({
      location: answered({
        any: false,
        countryCodes: ["US"],
        places: ["New York City"],
        relocationOk: null,
        workMode: "onsite",
      }),
      target_companies: answered(
        companies(
          [
            ["exa-1", "Acme Corporation"],
            ["exa-2", "Globex"],
          ],
          "current",
        ),
      ),
    });
    const { spec } = compiled(
      brief,
      input({
        variants: [
          { numResults: 10, query: "New York City SDRs at Acme Corporation" },
          { numResults: 10, query: "SDRs at Acme Corporation or Globex" },
        ],
      }),
    );
    expect(spec.queryPlan.variants.map((variant) => variant.query)).toEqual([
      "New York City SDRs at Acme Corporation, currently at Acme Corporation or Globex.",
      "SDRs at Acme Corporation or Globex, based in New York City.",
    ]);
  });

  it("keeps a scoped web search within what a stored search holds", () => {
    const many = Array.from(
      { length: 40 },
      (_, index) =>
        [`exa-${String(index)}`, `Company ${String(index)}`] as const,
    );
    const { spec } = compileSourcingBriefSearch(
      readyBrief({ target_companies: answered(companies(many, "current")) }),
      input({
        variants: [{ numResults: 10, query: "a".repeat(240) }],
      }),
      {
        ...context,
        grounded: new Map(many.map(([id, name]) => [id, name])),
      },
    ) as Extract<ReturnType<typeof compileSourcingBriefSearch>, { ok: true }>;
    expect(spec.queryPlan.variants[0]?.query).toHaveLength(
      sourcingQueryPlanMaximumQueryLength,
    );
  });

  it("refuses a school the provider's wire format cannot carry, as an invalid spec", () => {
    const result = compileSourcingBriefSearch(
      readyBrief({
        education: {
          answer: { degreeLevels: [], fields: [], schools: ["A | B"] },
          requiredBecause: { kind: "member" },
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      }),
      input(),
      context,
    );
    expect(result).toEqual({
      ok: false,
      refusal: { reason: "proposal_schema_invalid" },
    });
  });
});
