import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SourcingChatOptionQuestion } from "@provena/contracts";

import {
  answerSourcingChatQuestions,
  composeAnsweredMessage,
} from "./sourcing-canary-answers.js";

function question(
  id: string,
  prompt: string,
  labels: readonly string[],
  defaultIndex = 0,
  allowFreeText = false,
): SourcingChatOptionQuestion {
  const options = labels.map((label, index) => ({
    id: `${id}-option-${index}`,
    label,
  }));
  return {
    allowFreeText,
    defaultOptionId: options[defaultIndex]!.id,
    id,
    options,
    prompt,
  };
}

const growth = question(
  "growth-window",
  "Should high-growth be measured today or while they were there?",
  ["As of today", "While they worked there"],
);
const tenure = question(
  "tenure-cap",
  "How long at one company is too long?",
  ["3 years", "4 years", "5 years"],
  2,
);
const promoted = question("promotions", "What does promoted once mean?", [
  "Exactly once",
  "At least once",
]);
const bayArea = question(
  "sf-radius",
  "Should SF mean the city or the wider metro?",
  ["San Francisco city only", "Bay Area"],
);
const based = question(
  "based",
  "Should based there apply to the candidates or the employers?",
  ["The employers", "The candidates themselves"],
);

describe("canary answer policy", () => {
  it("answers each reference question by its keyword rule, not by its default", () => {
    const { answers, defaultedCount } = answerSourcingChatQuestions([
      growth,
      tenure,
      promoted,
      bayArea,
      based,
    ]);
    assert.deepEqual(
      answers.map((answer) => [answer.questionId, answer.label]),
      [
        ["growth-window", "While they worked there"],
        ["tenure-cap", "4 years"],
        ["promotions", "At least once"],
        ["sf-radius", "Bay Area"],
        ["based", "The candidates themselves"],
      ],
    );
    assert.equal(defaultedCount, 0);
  });

  it("keeps the agent's own default for a question no rule matches, and counts it", () => {
    const unknown = question(
      "company-size",
      "Should we prefer bigger teams?",
      ["Smaller", "Larger"],
      1,
    );
    const { answers, defaultedCount } = answerSourcingChatQuestions([
      growth,
      unknown,
    ]);
    assert.equal(answers[1]?.label, "Larger");
    assert.equal(defaultedCount, 1);
  });

  it("defaults a question whose prompt matches a rule but no option label does", () => {
    const odd = question(
      "growth-odd",
      "How should growth be measured?",
      ["A quarterly figure", "A yearly figure"],
      1,
    );
    const { answers, defaultedCount } = answerSourcingChatQuestions([odd]);
    assert.equal(answers[0]?.label, "A yearly figure");
    assert.equal(defaultedCount, 1);
  });

  it("is deterministic: the same bundle always gets the same answers", () => {
    const bundle = [growth, tenure, promoted, bayArea, based];
    assert.deepEqual(
      answerSourcingChatQuestions(bundle),
      answerSourcingChatQuestions(bundle),
    );
  });

  it("carries each question's own prompt and option id, as the request door resolves them", () => {
    const { answers } = answerSourcingChatQuestions([promoted]);
    assert.deepEqual(answers[0], {
      label: "At least once",
      optionId: "promotions-option-1",
      prompt: "What does promoted once mean?",
      questionId: "promotions",
      text: null,
    });
  });

  it("composes the member message the request door composes: one prompt: label line per question", () => {
    const { answers } = answerSourcingChatQuestions([growth, promoted]);
    assert.equal(
      composeAnsweredMessage(answers),
      "Should high-growth be measured today or while they were there?: While they worked there\nWhat does promoted once mean?: At least once",
    );
  });

  it('answers the growth window "today" for the NYC request, and only that answer changes', () => {
    const bundle = [growth, tenure, promoted, bayArea, based];
    const today = answerSourcingChatQuestions(bundle, "today");
    assert.deepEqual(
      today.answers.map((answer) => [answer.questionId, answer.label]),
      [
        ["growth-window", "As of today"],
        ["tenure-cap", "4 years"],
        ["promotions", "At least once"],
        ["sf-radius", "Bay Area"],
        ["based", "The candidates themselves"],
      ],
    );
    assert.equal(today.defaultedCount, 0);
    const whileThere = answerSourcingChatQuestions(bundle, "while_there");
    assert.deepEqual(
      whileThere.answers.map((answer) => answer.label).slice(1),
      today.answers.map((answer) => answer.label).slice(1),
    );
    assert.equal(whileThere.answers[0]?.label, "While they worked there");
  });

  it("defaults to while there when no window is named", () => {
    assert.deepEqual(
      answerSourcingChatQuestions([growth]),
      answerSourcingChatQuestions([growth], "while_there"),
    );
  });

  it("recognizes the other ways a growth-today option is worded", () => {
    for (const label of [
      "Today's growth figure",
      "Growth right now",
      "Currently growing",
      "As of today",
    ]) {
      const wording = question("growth", "How should growth be measured?", [
        "While they worked there",
        label,
      ]);
      assert.equal(
        answerSourcingChatQuestions([wording], "today").answers[0]?.label,
        label,
        label,
      );
    }
  });

  it("defaults a growth question with no today option when today is asked for", () => {
    const only = question(
      "growth-only",
      "How should growth be measured?",
      ["While they worked there", "During their tenure"],
      1,
    );
    const { answers, defaultedCount } = answerSourcingChatQuestions(
      [only],
      "today",
    );
    assert.equal(answers[0]?.label, "During their tenure");
    assert.equal(defaultedCount, 1);
  });

  it("answers the last question that allows free text in its own words, and only that one", () => {
    const open = question(
      "employer",
      "Which employers?",
      ["Any", "Startups"],
      0,
      true,
    );
    const lastOpen = question(
      "exclusions",
      "Anything to exclude?",
      ["None", "Agencies"],
      0,
      true,
    );
    const bundle = [growth, open, promoted, lastOpen];
    const result = answerSourcingChatQuestions(
      bundle,
      "today",
      "Keep it to people who carried a quota.",
    );
    assert.equal(result.freeTextCount, 1);
    assert.deepEqual(result.answers[3], {
      label: null,
      optionId: null,
      prompt: "Anything to exclude?",
      questionId: "exclusions",
      text: "Keep it to people who carried a quota.",
    });
    assert.equal(result.answers[1]?.optionId, "employer-option-0");
    assert.equal(
      result.answers.filter((answer) => answer.text !== null).length,
      1,
    );
    // The composed message reads the words where a label would be.
    assert.match(
      composeAnsweredMessage(result.answers),
      /Anything to exclude\?: Keep it to people who carried a quota\.$/u,
    );
  });

  it("answers no question in free text when none allows it or no sentence is given", () => {
    const closed = answerSourcingChatQuestions(
      [growth],
      "today",
      "Some words.",
    );
    assert.equal(closed.freeTextCount, 0);
    assert.equal(closed.answers[0]?.text, null);
    const open = question(
      "employer",
      "Which employers?",
      ["Any", "Startups"],
      0,
      true,
    );
    assert.equal(answerSourcingChatQuestions([open]).freeTextCount, 0);
  });
});
