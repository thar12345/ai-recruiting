import {
  sourcingBriefAnswerModes,
  sourcingBriefRecommendationSources,
  sourcingBriefSkipReasons,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  emptySourcingBrief,
  parseStoredSourcingBrief,
  sourcingBriefCardAnswerSchema,
  sourcingBriefCardAnswersSchema,
  sourcingBriefCompanyTypeAnswerSchema,
  sourcingBriefMaximumBytes,
  sourcingBriefPendingItemKeys,
  sourcingBriefPendingQuestionSchema,
  sourcingBriefQuestionSchema,
  sourcingBriefRecommendedFromSchema,
  sourcingBriefStoredSchema,
  sourcingBriefV1Schema,
  sourcingBriefV2Schema,
  sourcingQuestionCardSchema,
  sourcingQuestionItemResultSchema,
  upgradeSourcingBriefV1,
  type SourcingBriefV1,
  type SourcingBriefV2,
} from "../src/index.ts";

const brainVersion = "11111111-1111-4111-8111-111111111111";
const otherBrainVersion = "22222222-2222-4222-8222-222222222222";
const toolCallId = "33333333-3333-4333-8333-333333333333";
const turnId = "44444444-4444-4444-8444-444444444444";

const roleBrainCitation = {
  ordinal: 2,
  roleBrainVersionId: brainVersion,
  section: "must_have",
};
const anyCompanies = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any",
} as const;

function withItem(
  brief: SourcingBriefV2,
  key: keyof SourcingBriefV2["items"],
  item: unknown,
): unknown {
  return { ...brief, items: { ...brief.items, [key]: item } };
}

const item = (overrides: Record<string, unknown>) => ({
  answer: null,
  citations: [],
  skipReason: null,
  source: null,
  status: "open",
  ...overrides,
});

const answeredItem = (answer: unknown, overrides = {}) =>
  item({ answer, source: "member", status: "answered", ...overrides });

const companyTypeAnswer = {
  any: false,
  description: null,
  fundingStages: ["series_b", "series_c"],
  highGrowth: true,
  industries: ["Fintech"],
  minTotalRaisedUsd: 100_000_000,
};

const companyOptions = (recommended: readonly boolean[]) =>
  recommended.map((flag, index) => ({
    label: `Company ${String(index)}`,
    providerCompanyId: `company-${String(index)}`,
    recommended: flag,
  }));

const companiesQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "target_companies",
  kind: "companies",
  options: companyOptions([true, true, false]),
  quantifier: "any",
  recommendedFrom: { section: "competitor", source: "company_brain" },
  text: "Which companies should I look at?",
  ...overrides,
});

const choiceOptions = (recommended: readonly boolean[]) =>
  recommended.map((flag, index) => ({
    answer: {
      any: false,
      leadsTeam: null,
      levels: [],
      maxYears: index + 6,
      minYears: index + 3,
    },
    label: `${String(index + 3)}-${String(index + 6)} years`,
    recommended: flag,
  }));

const seniorityQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "seniority",
  kind: "choice",
  options: choiceOptions([false, true, false]),
  recommendedFrom: { source: "job_description" },
  text: "How many years of experience?",
  ...overrides,
});

const companyTypeQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "company_type",
  kind: "choice",
  options: [
    {
      answer: companyTypeAnswer,
      label: "Fintech, Series B+",
      recommended: true,
    },
    {
      answer: { ...companyTypeAnswer, description: "Large public tech" },
      label: "Large public tech companies",
      recommended: false,
    },
    {
      answer: {
        any: true,
        description: null,
        fundingStages: [],
        highGrowth: null,
        industries: [],
        minTotalRaisedUsd: null,
      },
      label: "Any",
      recommended: false,
    },
  ],
  recommendedFrom: {
    citation: { ...roleBrainCitation, section: "target_background" },
    section: "target_background",
    source: "role_brain",
  },
  text: "What kind of companies?",
  ...overrides,
});

const parses =
  (schema: { safeParse: (v: unknown) => { success: boolean } }) =>
  (value: unknown) =>
    schema.safeParse(value).success;

describe("the vocabulary shared with the domain", () => {
  it("accepts every skip reason and every recommendation source and nothing else", () => {
    const empty = emptySourcingBrief(null);
    for (const reason of sourcingBriefSkipReasons) {
      expect(
        parses(sourcingBriefV2Schema)(
          withItem(
            empty,
            "compensation",
            item({ skipReason: reason, source: "member", status: "skipped" }),
          ),
        ),
      ).toBe(true);
    }
    expect(
      parses(sourcingBriefV2Schema)(
        withItem(
          empty,
          "compensation",
          item({ skipReason: "later", source: "member", status: "skipped" }),
        ),
      ),
    ).toBe(false);
    const sources = [
      {
        source: "role_brain",
        citation: { ...roleBrainCitation, section: "salary_band" },
        section: "salary_band",
      },
      { section: "talent_source", source: "company_brain" },
      { source: "job_description" },
      { source: "agent" },
    ];
    expect(sources.map((from) => from.source).sort()).toEqual(
      [...sourcingBriefRecommendationSources].sort(),
    );
    for (const from of sources) {
      expect(parses(sourcingBriefRecommendedFromSchema)(from)).toBe(true);
    }
    expect(
      parses(sourcingBriefRecommendedFromSchema)({ source: "member" }),
    ).toBe(false);
  });

  it("accepts a card answer for every answer mode", () => {
    const answers = [
      { itemKey: "location", mode: "any" },
      { itemKey: "location", mode: "skip" },
      { itemKey: "location", mode: "unknown" },
      {
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: ["a", "b"],
        quantifier: "current",
      },
      { itemKey: "company_type", mode: "recommended" },
      { itemKey: "seniority", mode: "option", optionIndex: 5 },
    ];
    expect(answers.map((answer) => answer.mode).sort()).toEqual(
      [...sourcingBriefAnswerModes].sort(),
    );
    for (const answer of answers) {
      expect(parses(sourcingBriefCardAnswerSchema)(answer)).toBe(true);
    }
  });
});

describe("the asked question count", () => {
  const empty = emptySourcingBrief(null);

  it("starts at 0, defaults to 0 when a stored row has none, and stops at 6", () => {
    expect(empty.askedQuestionCount).toBe(0);
    const stored = { ...empty, askedQuestionCount: undefined };
    expect(sourcingBriefStoredSchema.parse(stored).askedQuestionCount).toBe(0);
    expect(sourcingBriefV2Schema.parse(stored).askedQuestionCount).toBe(0);
    expect(
      parses(sourcingBriefV2Schema)({ ...empty, askedQuestionCount: 6 }),
    ).toBe(true);
    expect(
      parses(sourcingBriefV2Schema)({ ...empty, askedQuestionCount: 7 }),
    ).toBe(false);
    expect(
      parses(sourcingBriefV2Schema)({ ...empty, askedQuestionCount: -1 }),
    ).toBe(false);
    expect(
      parses(sourcingBriefV2Schema)({ ...empty, askedQuestionCount: 1.5 }),
    ).toBe(false);
  });

  it("is 0 after a version 1 brief is upgraded", () => {
    const v1 = {
      items: Object.fromEntries(
        Object.entries(empty.items)
          .filter(([key]) => key !== "company_type")
          .map(([key, item]) => [
            key,
            Object.fromEntries(
              Object.entries(item).filter(
                ([field]) => field !== "citations" && field !== "skipReason",
              ),
            ),
          ]),
      ),
      pendingQuestion: null,
      roleBrainVersionId: null,
      schemaVersion: 1,
    };
    expect(sourcingBriefStoredSchema.parse(v1).askedQuestionCount).toBe(0);
  });
});

describe("a version 2 item", () => {
  const schema = sourcingBriefV2Schema;
  const empty = emptySourcingBrief(brainVersion);

  it("accepts the empty brief and holds a skip to a reason", () => {
    expect(schema.parse(empty)).toEqual(empty);
    const skipped = (skipReason: unknown, status = "skipped") =>
      withItem(
        empty,
        "compensation",
        item({ skipReason, source: "member", status }),
      );
    expect(parses(schema)(skipped("no_preference"))).toBe(true);
    expect(parses(schema)(skipped("unknown"))).toBe(true);
    expect(parses(schema)(skipped(null))).toBe(false);
    expect(
      parses(schema)(
        withItem(
          empty,
          "compensation",
          answeredItem(
            { currency: "EUR", max: 2, min: 1, note: null },
            { skipReason: "unknown" },
          ),
        ),
      ),
    ).toBe(false);
    expect(
      parses(schema)(
        withItem(empty, "compensation", item({ skipReason: "unknown" })),
      ),
    ).toBe(false);
  });

  it("refuses a stray key and a missing field", () => {
    expect(parses(schema)({ ...empty, extra: 1 })).toBe(false);
    expect(
      parses(schema)(
        withItem(empty, "location", { ...empty.items.location, extra: 1 }),
      ),
    ).toBe(false);
    const uncited = { ...empty.items.location, citations: undefined };
    expect(parses(schema)(withItem(empty, "location", uncited))).toBe(false);
    expect(parses(schema)({ ...empty, schemaVersion: 1 })).toBe(false);
    expect(parses(schema)({ ...empty, schemaVersion: 3 })).toBe(false);
  });

  it("carries a Role Brain citation only on an answered Role Brain item", () => {
    const location = {
      any: true,
      countryCodes: [],
      places: [],
      relocationOk: null,
      workMode: "any",
    };
    const cited = (overrides: Record<string, unknown>) =>
      withItem(
        empty,
        "location",
        answeredItem(location, {
          citations: [roleBrainCitation],
          source: "role_brain",
          ...overrides,
        }),
      );
    expect(parses(schema)(cited({}))).toBe(true);
    expect(parses(schema)(cited({ source: "member" }))).toBe(false);
    expect(parses(schema)(cited({ source: "company_brain" }))).toBe(false);
    expect(
      parses(schema)(
        withItem(
          empty,
          "location",
          item({
            citations: [roleBrainCitation],
            skipReason: "unknown",
            source: "role_brain",
            status: "skipped",
          }),
        ),
      ),
    ).toBe(false);
    expect(
      parses(schema)(
        withItem(empty, "location", item({ citations: [roleBrainCitation] })),
      ),
    ).toBe(false);
  });

  it("lets a Role Brain answer stay uncited when it was stored before citations existed", () => {
    expect(
      parses(schema)(
        withItem(
          empty,
          "location",
          answeredItem(
            {
              any: true,
              countryCodes: [],
              places: [],
              relocationOk: null,
              workMode: "any",
            },
            { source: "role_brain" },
          ),
        ),
      ),
    ).toBe(true);
  });

  it("refuses a citation that repeats, over the cap, or names another Role Brain version", () => {
    const location = {
      any: true,
      countryCodes: [],
      places: [],
      relocationOk: null,
      workMode: "any",
    };
    const brief = (
      citations: unknown[],
      roleBrainVersionId = brainVersion,
    ) => ({
      ...(withItem(
        emptySourcingBrief(roleBrainVersionId),
        "location",
        answeredItem(location, { citations, source: "role_brain" }),
      ) as object),
    });
    expect(parses(schema)(brief([roleBrainCitation]))).toBe(true);
    expect(parses(schema)(brief([roleBrainCitation, roleBrainCitation]))).toBe(
      false,
    );
    expect(
      parses(schema)(
        brief(
          Array.from({ length: 11 }, (_, ordinal) => ({
            ordinal,
            roleBrainVersionId: brainVersion,
            section: "must_have",
          })),
        ),
      ),
    ).toBe(false);
    expect(
      parses(schema)(
        brief([
          {
            ordinal: 1,
            roleBrainVersionId: otherBrainVersion,
            section: "must_have",
          },
        ]),
      ),
    ).toBe(false);
    expect(parses(schema)(brief([roleBrainCitation], null as never))).toBe(
      false,
    );
    expect(parses(schema)(brief([{ ...roleBrainCitation, ordinal: -1 }]))).toBe(
      false,
    );
  });

  it("identifies a cited line by version, section and ordinal", () => {
    const location = {
      any: true,
      countryCodes: [],
      places: [],
      relocationOk: null,
      workMode: "any",
    };
    const brief = (citations: unknown[]) =>
      withItem(
        emptySourcingBrief(brainVersion),
        "location",
        answeredItem(location, { citations, source: "role_brain" }),
      );
    const withoutSection = { ...roleBrainCitation, section: undefined };
    expect(parses(schema)(brief([withoutSection]))).toBe(false);
    expect(
      parses(schema)(brief([{ ...roleBrainCitation, section: "nope" }])),
    ).toBe(false);
    expect(
      parses(schema)(
        brief([
          roleBrainCitation,
          { ...roleBrainCitation, section: "seniority" },
        ]),
      ),
    ).toBe(true);
    expect(
      parses(schema)(brief([roleBrainCitation, { ...roleBrainCitation }])),
    ).toBe(false);
  });

  it("lets must_haves cite when an entry came from the Role Brain, and no other item", () => {
    const mustHaves = (origin: string, source: string) =>
      withItem(
        empty,
        "must_haves",
        answeredItem(
          { mustHaves: [{ origin, text: "Has shipped payments" }] },
          { citations: [roleBrainCitation], source },
        ),
      );
    expect(parses(schema)(mustHaves("role_brain", "member"))).toBe(true);
    expect(parses(schema)(mustHaves("role_brain", "role_brain"))).toBe(true);
    expect(parses(schema)(mustHaves("member", "member"))).toBe(false);
  });

  it("keeps the education requiredBecause rules", () => {
    const education = (answer: unknown, requiredBecause: unknown) =>
      withItem(empty, "education", answeredItem(answer, { requiredBecause }));
    const vague = { degreeLevels: [], fields: [], schools: [] };
    expect(parses(schema)(education(vague, { kind: "member" }))).toBe(false);
    expect(parses(schema)(education(vague, null))).toBe(true);
  });
});

describe("the company_type answer", () => {
  const parse = parses(sourcingBriefCompanyTypeAnswerSchema);
  const any = {
    any: true,
    description: null,
    fundingStages: [],
    highGrowth: null,
    industries: [],
    minTotalRaisedUsd: null,
  };

  it("takes any exactly when nothing is stated", () => {
    expect(parse(companyTypeAnswer)).toBe(true);
    expect(parse(any)).toBe(true);
    expect(parse({ ...any, any: false })).toBe(false);
    for (const stated of [
      { description: "Seed-stage fintechs" },
      { fundingStages: ["seed"] },
      { highGrowth: false },
      { industries: ["Fintech"] },
      { minTotalRaisedUsd: 0 },
    ]) {
      expect(parse({ ...any, ...stated })).toBe(false);
      expect(parse({ ...any, ...stated, any: false })).toBe(true);
    }
  });

  it("refuses a repeated or unknown funding stage, a negative amount and a stray key", () => {
    expect(
      parse({ ...companyTypeAnswer, fundingStages: ["seed", "seed"] }),
    ).toBe(false);
    expect(parse({ ...companyTypeAnswer, fundingStages: ["series_z"] })).toBe(
      false,
    );
    expect(parse({ ...companyTypeAnswer, minTotalRaisedUsd: -1 })).toBe(false);
    expect(parse({ ...companyTypeAnswer, extra: 1 })).toBe(false);
  });

  it("is an item of the version 2 brief", () => {
    const empty = emptySourcingBrief(null);
    expect(
      parses(sourcingBriefV2Schema)(
        withItem(empty, "company_type", answeredItem(companyTypeAnswer)),
      ),
    ).toBe(true);
    expect(
      parses(sourcingBriefV2Schema)(
        withItem(empty, "company_type", answeredItem(anyCompanies)),
      ),
    ).toBe(false);
  });
});

describe("the questions of a card", () => {
  const parse = parses(sourcingBriefQuestionSchema);

  it("accepts a companies question and a choice question about every other item", () => {
    expect(parse(companiesQuestion())).toBe(true);
    expect(
      parse(
        companiesQuestion({
          itemKey: "excluded_companies",
          options: companyOptions([true]),
        }),
      ),
    ).toBe(true);
    expect(parse(seniorityQuestion())).toBe(true);
    expect(parse(companyTypeQuestion())).toBe(true);
    const single = (itemKey: string, answer: unknown) =>
      parse({
        itemKey,
        kind: "choice",
        options: [{ answer, label: "Option", recommended: true }],
        recommendedFrom: { source: "agent" },
        text: "Question?",
      });
    expect(
      single("location", {
        any: false,
        countryCodes: ["US"],
        places: [],
        relocationOk: null,
        workMode: "remote",
      }),
    ).toBe(true);
    expect(
      single("education", {
        degreeLevels: ["master"],
        fields: [],
        schools: [],
      }),
    ).toBe(true);
    expect(
      single("compensation", { currency: "USD", max: 2, min: 1, note: null }),
    ).toBe(true);
    expect(
      single("must_haves", {
        mustHaves: [{ origin: "agent", text: "A must" }],
      }),
    ).toBe(true);
  });

  it("refuses a choice without exactly one recommended option", () => {
    expect(
      parse(seniorityQuestion({ options: choiceOptions([false, false]) })),
    ).toBe(false);
    expect(
      parse(seniorityQuestion({ options: choiceOptions([true, true]) })),
    ).toBe(false);
    expect(parse(seniorityQuestion({ options: choiceOptions([true]) }))).toBe(
      true,
    );
  });

  it("refuses companies without a recommended company, and lets several be recommended", () => {
    expect(
      parse(companiesQuestion({ options: companyOptions([false, false]) })),
    ).toBe(false);
    expect(
      parse(companiesQuestion({ options: companyOptions([true, true, true]) })),
    ).toBe(true);
  });

  it("refuses no option, seven options, a repeated company and a repeated label", () => {
    expect(parse(companiesQuestion({ options: [] }))).toBe(false);
    expect(
      parse(
        companiesQuestion({
          options: companyOptions([
            true,
            false,
            false,
            false,
            false,
            false,
            false,
          ]),
        }),
      ),
    ).toBe(false);
    expect(
      parse(
        companiesQuestion({
          options: companyOptions([true, false, false, false, false, false]),
        }),
      ),
    ).toBe(true);
    const repeated = companyOptions([true, false]);
    expect(
      parse(
        companiesQuestion({
          options: [
            repeated[0],
            { ...repeated[1], providerCompanyId: "company-0" },
          ],
        }),
      ),
    ).toBe(false);
    expect(parse(seniorityQuestion({ options: [] }))).toBe(false);
    expect(
      parse(
        seniorityQuestion({
          options: Array.from({ length: 7 }, (_, index) => ({
            ...choiceOptions([index === 0])[0],
            label: `Option ${String(index)}`,
          })),
        }),
      ),
    ).toBe(false);
    const options = choiceOptions([true, false]);
    expect(
      parse(
        seniorityQuestion({
          options: [options[0], { ...options[1], label: options[0]?.label }],
        }),
      ),
    ).toBe(false);
  });

  it("refuses an option whose answer is not valid for its item", () => {
    expect(
      parse(
        seniorityQuestion({
          options: [
            {
              answer: {
                any: true,
                leadsTeam: null,
                levels: ["senior"],
                maxYears: null,
                minYears: null,
              },
              label: "Broken",
              recommended: true,
            },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      parse(
        seniorityQuestion({
          options: [
            {
              answer: companyTypeAnswer,
              label: "Wrong item",
              recommended: true,
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it("refuses the wrong kind for an item, a stray key, long text and a missing recommendation source", () => {
    expect(parse(companiesQuestion({ itemKey: "location" }))).toBe(false);
    expect(parse(seniorityQuestion({ kind: "companies" }))).toBe(false);
    expect(parse(seniorityQuestion({ extra: 1 }))).toBe(false);
    expect(parse(seniorityQuestion({ text: "x".repeat(301) }))).toBe(false);
    expect(parse(seniorityQuestion({ text: "x".repeat(300) }))).toBe(true);
    expect(parse(seniorityQuestion({ text: " " }))).toBe(false);
    expect(parse(seniorityQuestion({ recommendedFrom: undefined }))).toBe(
      false,
    );
    expect(
      parse(
        seniorityQuestion({
          recommendedFrom: { source: "role_brain", section: "seniority" },
        }),
      ),
    ).toBe(false);
    expect(
      parse(
        seniorityQuestion({
          recommendedFrom: { section: "pricing", source: "company_brain" },
        }),
      ),
    ).toBe(false);
  });

  it("refuses a Role Brain recommendation whose citation is of another section", () => {
    expect(
      parse(
        seniorityQuestion({
          recommendedFrom: {
            citation: { ...roleBrainCitation, section: "seniority" },
            section: "seniority",
            source: "role_brain",
          },
        }),
      ),
    ).toBe(true);
    expect(
      parse(
        seniorityQuestion({
          recommendedFrom: {
            citation: { ...roleBrainCitation, section: "must_have" },
            section: "seniority",
            source: "role_brain",
          },
        }),
      ),
    ).toBe(false);
  });

  it("holds a card to one to three questions about different items", () => {
    const card = parses(sourcingQuestionCardSchema);
    expect(card([companiesQuestion()])).toBe(true);
    expect(
      card([companiesQuestion(), companyTypeQuestion(), seniorityQuestion()]),
    ).toBe(true);
    expect(card([])).toBe(false);
    expect(
      card([
        companiesQuestion(),
        companyTypeQuestion(),
        seniorityQuestion(),
        companiesQuestion({ itemKey: "excluded_companies" }),
      ]),
    ).toBe(false);
    expect(card([seniorityQuestion(), seniorityQuestion()])).toBe(false);
  });
});

describe("the pending question", () => {
  const schema = sourcingBriefPendingQuestionSchema;
  const empty = emptySourcingBrief(brainVersion);
  const card = {
    kind: "card",
    questions: [companiesQuestion(), companyTypeQuestion()],
    toolCallId,
    turnId,
  };

  it("takes the item form and the card form, and names what each waits on", () => {
    const item = { itemKey: "location", kind: "item", toolCallId, turnId };
    expect(parses(schema)(item)).toBe(true);
    expect(parses(schema)(card)).toBe(true);
    expect(sourcingBriefPendingQuestionSchema.parse(item)).toEqual(item);
    expect(sourcingBriefPendingItemKeys(null)).toEqual([]);
    expect(sourcingBriefPendingItemKeys(schema.parse(item))).toEqual([
      "location",
    ]);
    expect(sourcingBriefPendingItemKeys(schema.parse(card))).toEqual([
      "target_companies",
      "company_type",
    ]);
  });

  it("refuses an item-form question about company_type, which only a card may ask, in every form", () => {
    const companyType = {
      itemKey: "company_type",
      toolCallId,
      turnId,
    };
    expect(parses(schema)({ ...companyType, kind: "item" })).toBe(false);
    expect(
      parses(sourcingBriefV1Schema)({
        items: emptySourcingBrief(null).items,
        pendingQuestion: companyType,
        roleBrainVersionId: null,
        schemaVersion: 1,
      }),
    ).toBe(false);
    expect(
      parses(sourcingBriefStoredSchema)({
        ...emptySourcingBrief(null),
        pendingQuestion: { ...companyType, kind: "item" },
      }),
    ).toBe(false);
    expect(
      parses(sourcingQuestionItemResultSchema)({
        itemKey: "company_type",
        progress: { aboutTotal: 6, questionNumber: 1 },
        required: false,
        roleId: toolCallId,
        skippable: true,
        suggestions: [],
        toolCallId,
        versionNumber: 1,
        whyAsking: "Why.",
      }),
    ).toBe(false);
  });

  it("refuses a form without its kind, mixed forms and a card without ids", () => {
    expect(parses(schema)({ itemKey: "location", toolCallId, turnId })).toBe(
      false,
    );
    expect(parses(schema)({ ...card, itemKey: "location" })).toBe(false);
    expect(parses(schema)({ ...card, questions: [] })).toBe(false);
    expect(parses(schema)({ ...card, turnId: "x" })).toBe(false);
    expect(
      parses(schema)({
        itemKey: "location",
        kind: "item",
        questions: card.questions,
        toolCallId,
        turnId,
      }),
    ).toBe(false);
  });

  it("is stored in the brief, and every Role Brain citation in it names the brief's version", () => {
    expect(
      parses(sourcingBriefV2Schema)({ ...empty, pendingQuestion: card }),
    ).toBe(true);
    expect(
      parses(sourcingBriefV2Schema)({
        ...emptySourcingBrief(otherBrainVersion),
        pendingQuestion: card,
      }),
    ).toBe(false);
    expect(
      parses(sourcingBriefV2Schema)({
        ...emptySourcingBrief(null),
        pendingQuestion: card,
      }),
    ).toBe(false);
  });
});

describe("the card answers", () => {
  const schema = sourcingBriefCardAnswersSchema;
  const answers = [
    { itemKey: "target_companies", mode: "recommended" },
    { itemKey: "seniority", mode: "skip" },
  ];

  it("takes one to three answers about different items with the call they answer", () => {
    expect(parses(schema)({ answers, toolCallId })).toBe(true);
    expect(parses(schema)({ answers: [], toolCallId })).toBe(false);
    expect(
      parses(schema)({ answers: [...answers, ...answers], toolCallId }),
    ).toBe(false);
    expect(
      parses(schema)({
        answers: [
          ...answers,
          { itemKey: "location", mode: "any" },
          { itemKey: "education", mode: "unknown" },
        ],
        toolCallId,
      }),
    ).toBe(false);
    expect(parses(schema)({ answers, toolCallId: "x" })).toBe(false);
    expect(parses(schema)({ answers })).toBe(false);
    expect(parses(schema)({ answers, toolCallId, extra: 1 })).toBe(false);
  });

  it("refuses an unknown mode, a companies answer for another item, repeated or empty ids, and an option past the sixth", () => {
    const one = parses(sourcingBriefCardAnswerSchema);
    expect(one({ itemKey: "location", mode: "maybe" })).toBe(false);
    expect(
      one({
        itemKey: "location",
        mode: "companies",
        providerCompanyIds: ["a"],
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      one({
        itemKey: "excluded_companies",
        mode: "companies",
        providerCompanyIds: ["a", "a"],
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      one({
        itemKey: "excluded_companies",
        mode: "companies",
        providerCompanyIds: [],
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      one({
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: Array.from(
          { length: 51 },
          (_, i) => `c${String(i)}`,
        ),
        quantifier: "any",
      }),
    ).toBe(false);
    expect(one({ itemKey: "seniority", mode: "option", optionIndex: 6 })).toBe(
      false,
    );
    expect(one({ itemKey: "seniority", mode: "option", optionIndex: -1 })).toBe(
      false,
    );
    expect(one({ itemKey: "seniority", mode: "option" })).toBe(false);
    expect(one({ itemKey: "seniority", mode: "skip", optionIndex: 0 })).toBe(
      false,
    );
    expect(one({ itemKey: "salary", mode: "skip" })).toBe(false);
  });
});

describe("upgrading a stored version 1 brief", () => {
  const open = { answer: null, source: null, status: "open" } as const;
  const location = {
    any: false,
    countryCodes: ["US"],
    places: ["Austin, TX"],
    relocationOk: null,
    workMode: "hybrid" as const,
  };
  const v1: SourcingBriefV1 = {
    items: {
      compensation: { answer: null, source: "member", status: "skipped" },
      education: {
        answer: { degreeLevels: ["master"], fields: [], schools: [] },
        requiredBecause: {
          kind: "role_brain",
          ordinal: 3,
          roleBrainVersionId: brainVersion,
        },
        source: "role_brain",
        status: "answered",
      },
      excluded_companies: { ...open },
      location: { answer: location, source: "role_brain", status: "answered" },
      must_haves: {
        answer: {
          mustHaves: [
            { origin: "role_brain", text: "Has shipped payments" },
            { origin: "member", text: "Has led a team" },
          ],
        },
        source: "member",
        status: "answered",
      },
      seniority: { ...open },
      target_companies: {
        answer: {
          any: false,
          companies: [{ name: "Stripe", providerCompanyId: "stripe" }],
          description: "Payments companies",
          quantifier: "current",
        },
        source: "agent",
        status: "answered",
      },
    },
    pendingQuestion: { itemKey: "seniority", toolCallId, turnId },
    roleBrainVersionId: brainVersion,
    schemaVersion: 1,
  };

  it("keeps every answer, source and status and adds the new fields", () => {
    const upgraded = sourcingBriefStoredSchema.parse(v1);
    expect(upgraded.schemaVersion).toBe(2);
    expect(upgraded.roleBrainVersionId).toBe(brainVersion);
    for (const key of Object.keys(
      v1.items,
    ) as (keyof SourcingBriefV1["items"])[]) {
      expect(upgraded.items[key]).toMatchObject(v1.items[key]);
      expect(upgraded.items[key].citations).toEqual([]);
    }
    expect(upgraded.items.compensation.skipReason).toBe("no_preference");
    expect(upgraded.items.location.skipReason).toBeNull();
    expect(upgraded.items.education.requiredBecause).toEqual(
      v1.items.education.requiredBecause,
    );
    expect(upgraded.items.target_companies.answer?.description).toBe(
      "Payments companies",
    );
    expect(upgraded.items.company_type).toEqual({
      answer: null,
      citations: [],
      skipReason: null,
      source: null,
      status: "open",
    });
    expect(upgraded.pendingQuestion).toEqual({
      itemKey: "seniority",
      kind: "item",
      toolCallId,
      turnId,
    });
    expect(upgradeSourcingBriefV1(sourcingBriefV1Schema.parse(v1))).toEqual(
      upgraded,
    );
  });

  it("upgrades an empty brief to the empty version 2 brief, and a null pending question stays null", () => {
    const emptyV1: SourcingBriefV1 = {
      ...v1,
      items: {
        compensation: open,
        education: { ...open, requiredBecause: null },
        excluded_companies: open,
        location: open,
        must_haves: open,
        seniority: open,
        target_companies: open,
      },
      pendingQuestion: null,
      roleBrainVersionId: null,
    };
    expect(parseStoredSourcingBrief(emptyV1)).toEqual({
      data: emptySourcingBrief(null),
      success: true,
    });
  });

  it("reads a version 2 brief unchanged and refuses what neither version accepts", () => {
    const current = emptySourcingBrief(brainVersion);
    expect(sourcingBriefStoredSchema.parse(current)).toEqual(current);
    expect(
      parseStoredSourcingBrief({ ...current, schemaVersion: 3 }).success,
    ).toBe(false);
    expect(parseStoredSourcingBrief({ ...v1, schemaVersion: 3 }).success).toBe(
      false,
    );
    expect(parseStoredSourcingBrief({ ...v1, extra: 1 }).success).toBe(false);
    expect(parseStoredSourcingBrief(null).success).toBe(false);
    expect(parseStoredSourcingBrief("{}").success).toBe(false);
    expect(
      parseStoredSourcingBrief({
        ...v1,
        items: { ...v1.items, location: { ...open, source: "member" } },
      }).success,
    ).toBe(false);
  });

  it("upgrades a version 1 brief that holds an uncited Role Brain source", () => {
    const upgraded = sourcingBriefStoredSchema.parse(v1);
    expect(upgraded.items.location).toMatchObject({
      citations: [],
      source: "role_brain",
      status: "answered",
    });
    expect(parses(sourcingBriefV2Schema)(upgraded)).toBe(true);
  });

  it("upgrades a version 1 brief that fits the size cap by less than the upgrade adds, which the write path then refuses", () => {
    const nearCap = (
      nameLength: number,
      mustHaveLength: number,
    ): SourcingBriefV1 => {
      const company = (index: number) => ({
        name: `${String(index).padStart(3, "0")}${"x".repeat(nameLength)}`,
        providerCompanyId: `${String(index).padStart(3, "0")}${"y".repeat(61)}`,
      });
      const big = (offset: number) => ({
        any: false,
        companies: Array.from({ length: 50 }, (_, index) =>
          company(index + offset),
        ),
        description: "d".repeat(300),
        quantifier: "any" as const,
      });
      return {
        ...v1,
        items: {
          ...v1.items,
          excluded_companies: {
            answer: big(100),
            source: "member",
            status: "answered",
          },
          must_haves: {
            answer: {
              mustHaves: Array.from({ length: 10 }, (_, index) => ({
                origin: "member" as const,
                text: `${String(index)}${"m".repeat(mustHaveLength)}`,
              })),
            },
            source: "member",
            status: "answered",
          },
          target_companies: {
            answer: big(0),
            source: "member",
            status: "answered",
          },
        },
        pendingQuestion: null,
      };
    };
    const fits = (nameLength: number, mustHaveLength: number) =>
      JSON.stringify(nearCap(nameLength, mustHaveLength)).length <=
      sourcingBriefMaximumBytes;
    // Grow the brief until the next byte would not fit: first the company names
    // (a hundred bytes a step, to the 200-character limit), then the must-haves
    // (ten bytes a step), so the brief ends within ten bytes of the cap.
    let nameLength = 1;
    while (nameLength < 197 && fits(nameLength + 1, 1)) nameLength += 1;
    let mustHaveLength = 1;
    while (mustHaveLength < 299 && fits(nameLength, mustHaveLength + 1)) {
      mustHaveLength += 1;
    }
    const near = nearCap(nameLength, mustHaveLength);
    const size = JSON.stringify(near).length;
    expect(size).toBeLessThanOrEqual(sourcingBriefMaximumBytes);
    expect(size).toBeGreaterThan(sourcingBriefMaximumBytes - 10);
    expect(sourcingBriefV1Schema.safeParse(near).success).toBe(true);

    const upgraded = sourcingBriefStoredSchema.parse(near);
    expect(upgraded.items.target_companies.answer?.companies).toHaveLength(50);
    expect(JSON.stringify(upgraded).length).toBeGreaterThan(
      sourcingBriefMaximumBytes,
    );
    expect(sourcingBriefV2Schema.safeParse(upgraded).success).toBe(false);
    expect(sourcingBriefV2Schema.safeParse(upgraded).error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: "The brief is too large." }),
      ]),
    );
  });

  it("refuses to write a version 1 brief", () => {
    expect(sourcingBriefV2Schema.safeParse(v1).success).toBe(false);
  });
});
