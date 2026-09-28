import type {
  SourcingChatQuestion,
  SourcingChatResolvedAnswer,
} from "@provena/contracts";

/**
 * S7 (PRO-306). The deterministic policy a canary answers the agent's
 * clarifying questions with. It stands in for the recruiter the reference
 * requests (`docs/plans/smart-sourcing-search.md` section 10) assume: the
 * SDR and engineer searches are about candidates who are based there, SF
 * means the Bay Area, growth is measured while the person was there, "too
 * long" is four years and "promoted once" means at least once.
 *
 * Keyword rules, not a model: the same questions always get the same
 * answers, so a rerun differs only in what the agent asked. A question no
 * rule matches -- by its prompt and then by one of its option labels -- keeps
 * the agent's own default. Only the counts of questions and defaulted ones
 * are ever reported; the wording never leaves this module.
 */

interface AnswerRule {
  readonly label: RegExp;
  readonly prompt: RegExp;
}

// Ordered: the specific career-shape questions first, then place.
const answerRules: readonly AnswerRule[] = Object.freeze([
  Object.freeze({
    label:
      /while (they|there|he|she)|when they|during (their|the)|at the time/iu,
    prompt: /grow|high-growth/iu,
  }),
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
}

export function answerSourcingChatQuestions(
  questions: readonly SourcingChatQuestion[],
): CanaryAnswerResult {
  let defaultedCount = 0;
  const answers = questions.map((question) => {
    let chosen: SourcingChatQuestion["options"][number] | undefined;
    for (const rule of answerRules) {
      if (!rule.prompt.test(question.prompt)) continue;
      chosen = question.options.find((option) => rule.label.test(option.label));
      if (chosen !== undefined) break;
    }
    if (chosen === undefined) {
      defaultedCount += 1;
      chosen = question.options.find(
        (option) => option.id === question.defaultOptionId,
      );
    }
    if (chosen === undefined) {
      throw new Error("A sourcing question's default option is missing.");
    }
    return Object.freeze({
      label: chosen.label,
      optionId: chosen.id,
      prompt: question.prompt,
      questionId: question.id,
    });
  });
  return Object.freeze({
    answers: Object.freeze(answers),
    defaultedCount,
  });
}

/** The member message the SQL request door composes from a resolved bundle:
 * one `prompt: label` line per question, in bundle order. */
export function composeAnsweredMessage(
  answers: readonly SourcingChatResolvedAnswer[],
): string {
  return answers
    .map((answer) => `${answer.prompt}: ${answer.label}`)
    .join("\n");
}
