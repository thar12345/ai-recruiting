// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  emptySourcingBrief,
  sourcingBriefSeniorityAnswerSchema,
  type SourcingBrief,
} from "@provena/contracts";

import {
  okCall,
  sourcingQuestionCardFixture,
} from "@/features/chat/chat-fixtures";
import {
  answeredCount,
  editStates,
  planQuestion,
  planSend,
  recommendedStates,
  sameState,
  valueFromBrief,
  valueFromState,
  type QuestionState,
} from "@/features/chat/sourcing-question-card-answers";
import {
  toToolCallView,
  type SourcingQuestionCardQuestionModel,
} from "@/features/chat/tool-result-view-model";

function questions(): readonly SourcingQuestionCardQuestionModel[] {
  const { view } = toToolCallView(
    okCall("sourcing_question", sourcingQuestionCardFixture),
  );
  if (
    view.state !== "ready" ||
    !("form" in view.model) ||
    view.model.form !== "card"
  ) {
    throw new Error("expected a ready card");
  }
  return view.model.questions;
}

const [companies, companyType, seniority] = questions();
if (
  companies === undefined ||
  companyType === undefined ||
  seniority === undefined
) {
  throw new Error("the fixture has three questions");
}

const none: QuestionState = { extras: [], flag: null, picks: [] };

describe("recommendedStates", () => {
  it("presses every recommended option and flags nothing", () => {
    expect(recommendedStates(questions())).toEqual([
      {
        extras: [],
        flag: null,
        picks: ["stripe-com", "plaid-com", "ramp-com"],
      },
      { extras: [], flag: null, picks: ["0"] },
      { extras: [], flag: null, picks: ["1"] },
    ]);
  });

  it("counts a question with a pick, not a flagged or empty one", () => {
    const [a, b, c] = recommendedStates(questions());
    expect(answeredCount([a!, b!, c!])).toBe(3);
    expect(
      answeredCount([
        a!,
        { ...none, flag: "unknown" },
        { ...none, flag: "skip" },
      ]),
    ).toBe(1);
    expect(answeredCount([none, none, none])).toBe(0);
  });
});

describe("planQuestion on a card the brief waits on", () => {
  it("saves the recommended answers as recommended", () => {
    const [a, b, c] = recommendedStates(questions());
    expect(planQuestion(companies, a!, true)).toEqual({
      answer: { itemKey: "target_companies", mode: "recommended" },
      kind: "save",
    });
    expect(planQuestion(companyType, b!, true)).toEqual({
      answer: { itemKey: "company_type", mode: "recommended" },
      kind: "save",
    });
    expect(planQuestion(seniority, c!, true)).toEqual({
      answer: { itemKey: "seniority", mode: "recommended" },
      kind: "save",
    });
  });

  it("saves another choice option by index", () => {
    expect(planQuestion(seniority, { ...none, picks: ["2"] }, true)).toEqual({
      answer: { itemKey: "seniority", mode: "option", optionIndex: 2 },
      kind: "save",
    });
  });

  it("saves other picked companies by id with the question's quantifier", () => {
    expect(
      planQuestion(
        companies,
        { ...none, picks: ["ramp-com", "brex-com"] },
        true,
      ),
    ).toEqual({
      answer: {
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: ["ramp-com", "brex-com"],
        quantifier: "any",
      },
      kind: "save",
    });
  });

  it("keeps the recommended set as recommended whatever order it was pressed in", () => {
    expect(
      planQuestion(
        companies,
        { ...none, picks: ["ramp-com", "stripe-com", "plaid-com"] },
        true,
      ),
    ).toMatchObject({ answer: { mode: "recommended" } });
  });

  it("saves Skip as skip, Not sure as unknown and nothing picked as skip", () => {
    expect(
      planQuestion(seniority, { ...none, flag: "skip" }, true),
    ).toMatchObject({ answer: { mode: "skip" }, kind: "save" });
    expect(
      planQuestion(seniority, { ...none, flag: "unknown" }, true),
    ).toMatchObject({ answer: { mode: "unknown" }, kind: "save" });
    expect(planQuestion(seniority, none, true)).toMatchObject({
      answer: { mode: "skip" },
    });
    expect(planQuestion(companies, none, true)).toMatchObject({
      answer: { mode: "skip" },
    });
  });
});

describe("planQuestion once the card is no longer pending (an edit)", () => {
  it("still saves skip, not sure and companies by code, with companies as ids", () => {
    expect(
      planQuestion(
        companies,
        { ...none, picks: ["stripe-com", "plaid-com", "ramp-com"] },
        false,
      ),
    ).toMatchObject({
      answer: {
        mode: "companies",
        providerCompanyIds: ["stripe-com", "plaid-com", "ramp-com"],
      },
      kind: "save",
    });
    expect(
      planQuestion(seniority, { ...none, flag: "unknown" }, false),
    ).toMatchObject({ answer: { mode: "unknown" }, kind: "save" });
  });

  it("keeps companies the card did not offer", () => {
    expect(
      planQuestion(
        companies,
        {
          extras: [{ name: "Mercury", providerCompanyId: "mercury-com" }],
          flag: null,
          picks: ["ramp-com", "mercury-com"],
        },
        false,
      ),
    ).toMatchObject({
      answer: { providerCompanyIds: ["ramp-com", "mercury-com"] },
    });
  });

  it("sends a changed choice to the agent in words", () => {
    expect(planQuestion(seniority, { ...none, picks: ["2"] }, false)).toEqual({
      answer: "8+ years",
      kind: "words",
    });
  });
});

describe("planSend", () => {
  it("answers every question of the card on the first send", () => {
    const plan = planSend(questions(), recommendedStates(questions()), null);
    expect(plan.answers.map((answer) => [answer.itemKey, answer.mode])).toEqual(
      [
        ["target_companies", "recommended"],
        ["company_type", "recommended"],
        ["seniority", "recommended"],
      ],
    );
    expect(plan.words).toEqual([]);
  });

  it("sends only the questions an edit changed", () => {
    const before = recommendedStates(questions());
    const after = before.map((state, index) =>
      index === 2
        ? { ...state, flag: "unknown" as const, picks: [] }
        : index === 1
          ? { ...state, picks: ["1"] }
          : state,
    );
    const plan = planSend(questions(), after, before);
    expect(plan.answers).toEqual([{ itemKey: "seniority", mode: "unknown" }]);
    expect(plan.words).toEqual([
      {
        answer: "High-growth startups that raised $100M+",
        question: "What kind of companies?",
      },
    ]);
  });

  it("sends nothing when an edit changed nothing", () => {
    const before = recommendedStates(questions());
    expect(planSend(questions(), before, before)).toEqual({
      answers: [],
      words: [],
    });
  });
});

describe("planSend keeps what is saved when an edit presses nothing", () => {
  const mercury = { name: "Mercury", providerCompanyId: "mercury-com" };
  const before: readonly QuestionState[] = [
    { extras: [mercury], flag: null, picks: ["ramp-com", "mercury-com"] },
    { extras: [], flag: null, picks: ["1"] },
    { extras: [], flag: null, picks: ["1"] },
  ];

  it("treats every chip unpressed as unchanged, not as a skip", () => {
    const after = before.map((state) => ({ ...state, picks: [] }));
    expect(planSend(questions(), after, before)).toEqual({
      answers: [],
      words: [],
    });
  });

  it("treats Skip pressed and taken off again as unchanged", () => {
    const skipped = before.map((state) => ({
      ...state,
      flag: "skip" as const,
      picks: [],
    }));
    expect(
      planSend(questions(), skipped, before).answers.map((a) => a.mode),
    ).toEqual(["skip", "skip", "skip"]);
    const taken = skipped.map((state) => ({ ...state, flag: null }));
    expect(planSend(questions(), taken, before)).toEqual({
      answers: [],
      words: [],
    });
  });

  it("keeps an extra company pressed or not in the list, and saves the pressed ones", () => {
    const repressed = before.map((state, index) =>
      index === 0 ? { ...state, picks: ["ramp-com"] } : state,
    );
    expect(planSend(questions(), repressed, before).answers).toEqual([
      {
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: ["ramp-com"],
        quantifier: "any",
      },
    ]);
  });

  it("still sends a first send with nothing picked as a skip", () => {
    const none = questions().map(() => ({ extras: [], flag: null, picks: [] }));
    expect(
      planSend(questions(), none, null).answers.map((a) => a.mode),
    ).toEqual(["skip", "skip", "skip"]);
  });
});

describe("sameState", () => {
  it("compares picks as a set and the flag", () => {
    expect(
      sameState({ ...none, picks: ["a", "b"] }, { ...none, picks: ["b", "a"] }),
    ).toBe(true);
    expect(sameState(none, { ...none, flag: "skip" })).toBe(false);
  });
});

function briefWith(items: Partial<SourcingBrief["items"]>): SourcingBrief {
  const empty = emptySourcingBrief(null);
  return { ...empty, items: { ...empty.items, ...items } };
}

const memberSkipped = {
  answer: null,
  citations: [],
  skipReason: "unknown" as const,
  source: "member" as const,
  status: "skipped" as const,
};

describe("editStates and valueFromBrief", () => {
  const seniorityOption = sourcingBriefSeniorityAnswerSchema.parse(
    seniority.options[1]?.answer,
  );
  const held = briefWith({
    company_type: memberSkipped,
    seniority: {
      answer: seniorityOption,
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    },
    target_companies: {
      answer: {
        any: false,
        companies: [
          { name: "Ramp", providerCompanyId: "ramp-com" },
          { name: "Mercury", providerCompanyId: "mercury-com" },
        ],
        description: null,
        quantifier: "any",
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    },
  });

  it("opens each question on what the brief holds", () => {
    expect(editStates(questions(), held)).toEqual([
      {
        extras: [{ name: "Mercury", providerCompanyId: "mercury-com" }],
        flag: null,
        picks: ["ramp-com", "mercury-com"],
      },
      { extras: [], flag: "unknown", picks: [] },
      { extras: [], flag: null, picks: ["1"] },
    ]);
  });

  it("opens an unanswered item and an answer that equals no option on nothing", () => {
    expect(editStates(questions(), briefWith({}))).toEqual([none, none, none]);
    const other = briefWith({
      seniority: {
        answer: {
          any: false,
          leadsTeam: true,
          levels: ["lead"],
          maxYears: null,
          minYears: null,
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    expect(editStates(questions(), other)[2]).toEqual(none);
  });

  it("reads the rows back from the brief", () => {
    const summarise = (key: string) => (key === "seniority" ? "Senior" : null);
    expect(valueFromBrief(companies, held, summarise)).toEqual({
      kind: "list",
      values: ["Ramp", "Mercury"],
    });
    expect(valueFromBrief(companyType, held, summarise)).toEqual({
      kind: "notSure",
    });
    expect(valueFromBrief(seniority, held, summarise)).toEqual({
      kind: "line",
      text: "5-8 years",
    });
    expect(valueFromBrief(seniority, briefWith({}), summarise)).toEqual({
      kind: "noAnswer",
    });
    expect(
      valueFromBrief(
        seniority,
        briefWith({
          seniority: { ...memberSkipped, skipReason: "no_preference" },
        }),
        summarise,
      ),
    ).toEqual({ kind: "skipped" });
  });

  it("falls back to the brief's own line, then to answered", () => {
    const other = briefWith({
      seniority: {
        answer: {
          any: false,
          leadsTeam: true,
          levels: ["lead"],
          maxYears: null,
          minYears: null,
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    });
    expect(
      valueFromBrief(seniority, other, () => "Lead; leads a team"),
    ).toEqual({
      kind: "line",
      text: "Lead; leads a team",
    });
    expect(valueFromBrief(seniority, other, () => null)).toEqual({
      kind: "answered",
    });
  });
});

describe("valueFromState", () => {
  it("names what was picked, and says Skipped for nothing", () => {
    expect(
      valueFromState(companies, recommendedStates(questions())[0]!),
    ).toEqual({ kind: "list", values: ["Stripe", "Plaid", "Ramp"] });
    expect(valueFromState(seniority, { ...none, picks: ["2"] })).toEqual({
      kind: "line",
      text: "8+ years",
    });
    expect(valueFromState(seniority, { ...none, flag: "unknown" })).toEqual({
      kind: "notSure",
    });
    expect(valueFromState(seniority, none)).toEqual({ kind: "skipped" });
    expect(valueFromState(companies, none)).toEqual({ kind: "skipped" });
  });
});
