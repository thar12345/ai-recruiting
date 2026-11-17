import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  sourcingBriefV2Schema,
  type SourcingBrief,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import { applyMemberCardAnswers } from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cardCallId = id(70);
const otherCallId = id(71);

const seniority = (minYears: number, maxYears: number | null) => ({
  any: false,
  leadsTeam: null,
  levels: [],
  maxYears,
  minYears,
});

function card(toolCallId = cardCallId) {
  return sourcingBriefPendingQuestionSchema.parse({
    kind: "card",
    questions: [
      {
        itemKey: "target_companies",
        kind: "companies",
        options: [
          {
            label: "Stripe",
            providerCompanyId: "stripe-com",
            recommended: true,
          },
          { label: "Plaid", providerCompanyId: "plaid-com", recommended: true },
          { label: "Brex", providerCompanyId: "brex-com", recommended: false },
        ],
        quantifier: "current",
        recommendedFrom: { source: "agent" },
        text: "Which companies should I look at?",
      },
      {
        itemKey: "seniority",
        kind: "choice",
        options: [
          { answer: seniority(3, 5), label: "3-5 years", recommended: false },
          { answer: seniority(5, 8), label: "5-8 years", recommended: true },
        ],
        recommendedFrom: { source: "job_description" },
        text: "How many years of experience?",
      },
      {
        itemKey: "compensation",
        kind: "choice",
        options: [
          {
            answer: { currency: "USD", max: 200000, min: 150000, note: null },
            label: "USD 150k to 200k",
            recommended: true,
          },
        ],
        recommendedFrom: { source: "agent" },
        text: "What pay range?",
      },
    ],
    toolCallId,
    turnId: id(72),
  });
}

function waiting(pending = card()): SourcingBrief {
  return { ...emptySourcingBrief(null), pendingQuestion: pending };
}

const apply = (
  brief: SourcingBrief,
  answers: Parameters<typeof applyMemberCardAnswers>[1]["answers"],
  toolCallId = cardCallId,
) => applyMemberCardAnswers(brief, { answers, toolCallId });

const recommendedAll = [
  { itemKey: "target_companies", mode: "recommended" },
  { itemKey: "seniority", mode: "recommended" },
  { itemKey: "compensation", mode: "recommended" },
] as const;

function briefOf(result: ReturnType<typeof apply>): SourcingBrief {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.brief;
}

describe("applyMemberCardAnswers on the card the brief waits on", () => {
  it("records every recommended answer as the Member's and clears the card once", () => {
    const brief = briefOf(apply(waiting(), recommendedAll));

    expect(brief.pendingQuestion).toBeNull();
    expect(brief.items.target_companies).toMatchObject({
      answer: {
        any: false,
        companies: [
          { name: "Stripe", providerCompanyId: "stripe-com" },
          { name: "Plaid", providerCompanyId: "plaid-com" },
        ],
        quantifier: "current",
      },
      source: "member",
      status: "answered",
    });
    expect(brief.items.seniority).toMatchObject({
      answer: seniority(5, 8),
      source: "member",
      status: "answered",
    });
    expect(brief.items.compensation.answer).toMatchObject({ min: 150000 });
    expect(sourcingBriefV2Schema.safeParse(brief).success).toBe(true);
  });

  it("records another option, a subset of the offered companies, a skip and a not sure", () => {
    const brief = briefOf(
      apply(waiting(), [
        {
          itemKey: "target_companies",
          mode: "companies",
          providerCompanyIds: ["brex-com", "stripe-com"],
          quantifier: "any",
        },
        { itemKey: "seniority", mode: "option", optionIndex: 0 },
        { itemKey: "compensation", mode: "unknown" },
      ]),
    );
    expect(brief.items.target_companies.answer?.companies).toEqual([
      { name: "Company", providerCompanyId: "brex-com" },
      { name: "Company", providerCompanyId: "stripe-com" },
    ]);
    expect(brief.items.target_companies.answer?.quantifier).toBe("any");
    expect(brief.items.seniority.answer).toEqual(seniority(3, 5));
    expect(brief.items.compensation).toMatchObject({
      skipReason: "unknown",
      status: "skipped",
    });
    expect(brief.pendingQuestion).toBeNull();

    const skipped = briefOf(
      apply(waiting(), [
        { itemKey: "target_companies", mode: "skip" },
        { itemKey: "seniority", mode: "skip" },
        { itemKey: "compensation", mode: "skip" },
      ]),
    );
    expect(skipped.items.seniority).toMatchObject({
      skipReason: "no_preference",
      status: "skipped",
    });
    expect(skipped.pendingQuestion).toBeNull();
  });

  it("does not change the brief it was given", () => {
    const before = waiting();
    const copy = structuredClone(before);
    apply(before, recommendedAll);
    expect(before).toEqual(copy);
  });

  /** The card's three recommended answers with one of them replaced. */
  const withReplaced = (
    replacement: Parameters<typeof apply>[1][number],
  ): Parameters<typeof apply>[1] =>
    recommendedAll.map((answer) =>
      answer.itemKey === replacement.itemKey ? replacement : answer,
    );

  it("refuses an item the card does not ask", () => {
    expect(
      apply(waiting(), [
        ...recommendedAll,
        { itemKey: "location", mode: "skip" },
      ]),
    ).toEqual({ ok: false, reason: "answer_not_on_card" });
  });

  it("refuses a company the question did not offer", () => {
    expect(
      apply(
        waiting(),
        withReplaced({
          itemKey: "target_companies",
          mode: "companies",
          providerCompanyIds: ["ramp-com"],
          quantifier: "any",
        }),
      ),
    ).toEqual({ ok: false, reason: "company_not_on_card" });
  });

  it("refuses an option of a companies question and an option past the end", () => {
    expect(
      apply(
        waiting(),
        withReplaced({
          itemKey: "target_companies",
          mode: "option",
          optionIndex: 0,
        }),
      ),
    ).toEqual({ ok: false, reason: "option_not_supported" });
    expect(
      apply(
        waiting(),
        withReplaced({ itemKey: "seniority", mode: "option", optionIndex: 5 }),
      ),
    ).toEqual({ ok: false, reason: "no_such_option" });
  });

  it("refuses any, which the card never offers", () => {
    expect(
      apply(waiting(), withReplaced({ itemKey: "seniority", mode: "any" })),
    ).toEqual({ ok: false, reason: "any_not_offered" });
  });

  it("refuses answers that leave a question of the card unanswered, and leaves the brief as it was", () => {
    const brief = waiting();
    expect(apply(brief, recommendedAll.slice(0, 2))).toEqual({
      ok: false,
      reason: "answers_incomplete",
    });
    expect(brief.pendingQuestion).not.toBeNull();
  });

  it("refuses the card of another call as one the brief is not waiting on", () => {
    expect(apply(waiting(), recommendedAll, otherCallId)).toEqual({
      ok: false,
      reason: "card_not_pending",
    });
  });
});

describe("applyMemberCardAnswers once the card is no longer pending (an edit)", () => {
  const answeredBrief = (): SourcingBrief => ({
    ...emptySourcingBrief(null),
    items: {
      ...emptySourcingBrief(null).items,
      seniority: {
        answer: seniority(5, 8),
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
    },
  });

  it("takes a skip, a not sure and companies by id", () => {
    const brief = briefOf(
      apply(answeredBrief(), [
        { itemKey: "seniority", mode: "unknown" },
        {
          itemKey: "target_companies",
          mode: "companies",
          providerCompanyIds: ["mercury-com"],
          quantifier: "any",
        },
        { itemKey: "compensation", mode: "skip" },
      ]),
    );
    expect(brief.items.seniority).toMatchObject({
      skipReason: "unknown",
      status: "skipped",
    });
    expect(brief.items.target_companies.answer?.companies).toEqual([
      { name: "Company", providerCompanyId: "mercury-com" },
    ]);
    expect(brief.items.compensation.status).toBe("skipped");
    expect(brief.pendingQuestion).toBeNull();
  });

  it("refuses a recommended answer and an option, which need the card", () => {
    expect(
      apply(answeredBrief(), [{ itemKey: "seniority", mode: "recommended" }]),
    ).toEqual({ ok: false, reason: "card_not_pending" });
    expect(
      apply(answeredBrief(), [
        { itemKey: "seniority", mode: "option", optionIndex: 0 },
      ]),
    ).toEqual({ ok: false, reason: "card_not_pending" });
  });

  it("clears a different card the brief now waits on once the edit has resolved every item it waits on", () => {
    const brief = briefOf(
      apply(
        waiting(card(otherCallId)),
        [
          { itemKey: "target_companies", mode: "skip" },
          { itemKey: "seniority", mode: "skip" },
          { itemKey: "compensation", mode: "skip" },
        ],
        cardCallId,
      ),
    );
    expect(brief.pendingQuestion).toBeNull();
    expect(brief.items.seniority.status).toBe("skipped");
  });

  it("keeps a different card the brief waits on while an item it asks is still open", () => {
    const other = card(otherCallId);
    const brief = briefOf(
      apply(
        waiting(other),
        [{ itemKey: "seniority", mode: "skip" }],
        cardCallId,
      ),
    );
    expect(brief.pendingQuestion).toEqual(other);
    expect(brief.items.seniority.status).toBe("skipped");
  });
});
