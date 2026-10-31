import type {
  SourcingChatOptionQuestion,
  SourcingChatResolvedAnswer,
} from "@provena/contracts";

/**
 * S7 (PRO-306), extended for the v24 question bundle by PRO-490. The deterministic policy a canary answers the agent's
 * clarifying questions with. It stands in for the recruiter the reference
 * requests (the NYC SDR and SF engineer searches) assume: the
 * SDR and engineer searches are about candidates who are based there, SF
 * means the Bay Area, "too long" is four years and "promoted once" means at
 * least once. Growth timing is the one answer that differs per reference
 * request: the SF engineers request is answered "while there", the NYC SDR
 * request "today", because "today" reproduces the reference method of plan
 * section 5.3 (one snapshot per company, no history), which is what the NYC
 * acceptance criterion of at least twenty Matches was measured against.
 *
 * Keyword rules, not a model: the same questions always get the same
 * answers, so a rerun differs only in what the agent asked. A question no
 * rule matches -- by its prompt and then by one of its option labels -- keeps
 * the agent's own default. A v24 question may also be answered in the
 * Member's own words, so the last question that allows free text is answered
 * with the chain's fixed sentence instead, which exercises the free-text path
 * of the request door and of the next turn's message. Only the counts of
 * questions, defaulted and free-text answers are ever reported; the wording
 * never leaves this module.
 */

interface AnswerRule {
  readonly label: RegExp;
  readonly prompt: RegExp;
}

/** When a growth question is answered by the policy: measured across the
 * person's own time at the company, or as of today. */
export type SourcingCanaryGrowthWindow = "today" | "while_there";

const growthWindowLabels: Readonly<Record<SourcingCanaryGrowthWindow, RegExp>> =
  Object.freeze({
    today: /\btoday\b|\bnow\b|as of|current(ly)?\b|present/iu,
    while_there:
      /while (they|there|he|she)|when they|during (their|the)|at the time/iu,
  });

// Ordered: the specific career-shape questions first, then place.
function answerRulesFor(
  growthWindow: SourcingCanaryGrowthWindow,
): readonly AnswerRule[] {
  return Object.freeze([
    Object.freeze({
      label: growthWindowLabels[growthWindow],
      prompt: /grow|high-growth/iu,
    }),
    ...fixedAnswerRules,
  ]);
}

const fixedAnswerRules: readonly AnswerRule[] = Object.freeze([
  Object.freeze({
    label: /at least once|at least one|once or more|one or more/iu,
    prompt: /promot/iu,
  }),
  Object.freeze({
    label: /\b(?:4|four)\b/iu,
    prompt:
      /too long|stuck|same company|maximum|at most|cap\b|how long|tenure/iu,
  }),
  Object.freeze({
    label: /bay area/iu,
    prompt: /\bSF\b|san francisco|bay area|city|metro|region/iu,
  }),
  Object.freeze({
    label: /candidate|based there|themselves|the (person|engineer|sdr|rep)s?/iu,
    prompt: /based|located|location|where|live/iu,
  }),
]);

export interface CanaryAnswerResult {
  readonly answers: readonly SourcingChatResolvedAnswer[];
  /** Questions no rule matched, answered with the agent's own default. */
  readonly defaultedCount: number;
  /** Questions answered in the Member's own words: at most one. */
  readonly freeTextCount: number;
}

export function answerSourcingChatQuestions(
  questions: readonly SourcingChatOptionQuestion[],
  growthWindow: SourcingCanaryGrowthWindow = "while_there",
  freeText: string | null = null,
): CanaryAnswerResult {
  const answerRules = answerRulesFor(growthWindow);
  const freeTextQuestion =
    freeText === null
      ? undefined
      : questions.findLast((question) => question.allowFreeText);
  let defaultedCount = 0;
  let freeTextCount = 0;
  const answers = questions.map((question) => {
    if (freeText !== null && question === freeTextQuestion) {
      freeTextCount += 1;
      return Object.freeze({
        label: null,
        optionId: null,
        prompt: question.prompt,
        questionId: question.id,
        text: freeText,
      });
    }
    let chosen: SourcingChatOptionQuestion["options"][number] | undefined;
    for (const rule of answerRules) {
      if (!rule.prompt.test(question.prompt)) continue;
      chosen = question.options.find((option) => rule.label.test(option.label));
      if (chosen !== undefined) break;
    }
    if (chosen === undefined) {
      defaultedCount += 1;
      chosen =
        question.options.find(
          (option) => option.id === question.defaultOptionId,
        ) ?? question.options[0];
    }
    if (chosen === undefined) {
      throw new Error("A sourcing question's default option is missing.");
    }
    return Object.freeze({
      label: chosen.label,
      optionId: chosen.id,
      prompt: question.prompt,
      questionId: question.id,
      text: null,
    });
  });
  return Object.freeze({
    answers: Object.freeze(answers),
    defaultedCount,
    freeTextCount,
  });
}

/** The member message the SQL request door composes from a resolved bundle:
 * one `prompt: label` line per question, in bundle order. */
export function composeAnsweredMessage(
  answers: readonly SourcingChatResolvedAnswer[],
): string {
  return answers
    .map((answer) => `${answer.prompt}: ${answer.label ?? answer.text ?? ""}`)
    .join("\n");
}
