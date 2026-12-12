import type {
  SourcingBrief,
  SourcingBriefCardAnswer,
} from "@provena/contracts";
import type { SourcingBriefItemKey } from "@provena/domain";

import type {
  SourcingQuestionCardOptionModel,
  SourcingQuestionCardQuestionModel,
} from "@/features/chat/tool-result-view-model";

/**
 * What the Member has picked on one question of a card. `picks` holds a company
 * question's provider ids (offered or extra) or a choice question's option
 * indexes as text, and `flag` is Skip or Not sure, which clear every pick.
 * `extras` are companies the brief holds that the card did not offer. They are
 * listed for the whole edit, pressed or not, so one can be unpressed and pressed
 * again; whether one is pressed is in `picks`.
 */
export type QuestionState = Readonly<{
  extras: readonly Readonly<{ name: string; providerCompanyId: string }>[];
  flag: "skip" | "unknown" | null;
  picks: readonly string[];
}>;

/** The value one summary row shows. */
export type AnswerValue =
  | Readonly<{ kind: "answered" }>
  | Readonly<{ kind: "line"; text: string }>
  | Readonly<{ kind: "list"; values: readonly string[] }>
  | Readonly<{ kind: "noAnswer" }>
  | Readonly<{ kind: "notSure" }>
  | Readonly<{ kind: "skipped" }>;

export type SummaryRow = Readonly<{
  itemKey: SourcingBriefItemKey;
  text: string;
  value: AnswerValue;
}>;

export function pickKey(
  question: SourcingQuestionCardQuestionModel,
  index: number,
): string {
  const option = question.options[index];
  return question.kind === "companies" && option?.providerCompanyId != null
    ? option.providerCompanyId
    : String(index);
}

/** Every recommended option preselected; nothing flagged. */
export function recommendedState(
  question: SourcingQuestionCardQuestionModel,
): QuestionState {
  const picks = question.options.flatMap((option, index) =>
    option.recommended ? [pickKey(question, index)] : [],
  );
  return { extras: [], flag: null, picks };
}

export function recommendedStates(
  questions: readonly SourcingQuestionCardQuestionModel[],
): readonly QuestionState[] {
  return questions.map(recommendedState);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

export function sameState(a: QuestionState, b: QuestionState): boolean {
  return a.flag === b.flag && sameSet(a.picks, b.picks);
}

/** How many answers a question holds: picked options and companies; none once flagged. */
export function pickedCount(state: QuestionState): number {
  return state.flag === null ? state.picks.length : 0;
}

/** How many questions hold a pick; Skip and Not sure do not count. */
export function answeredCount(states: readonly QuestionState[]): number {
  return states.filter((state) => pickedCount(state) > 0).length;
}

/** The companies an item holds, with the name the brief stores them under. */
function heldCompanies(
  brief: SourcingBrief,
  itemKey: SourcingBriefItemKey,
): readonly Readonly<{ name: string; providerCompanyId: string }>[] {
  return itemKey === "target_companies" || itemKey === "excluded_companies"
    ? (brief.items[itemKey].answer?.companies ?? [])
    : [];
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => deepEqual(entry, b[index]))
    );
  }
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return (
    left.length === right.size &&
    left.every(
      ([key, value]) => right.has(key) && deepEqual(value, right.get(key)),
    )
  );
}

/**
 * The state an edit opens with: what the brief holds for each item of the card.
 * A skipped item opens flagged, a companies answer opens with its companies
 * pressed (those the card did not offer as extra chips), and a choice answer
 * opens on the option it equals, or on none when it equals no option.
 */
export function editStates(
  questions: readonly SourcingQuestionCardQuestionModel[],
  brief: SourcingBrief,
): readonly QuestionState[] {
  return questions.map((question): QuestionState => {
    const item = brief.items[question.itemKey];
    if (item.status === "skipped") {
      return {
        extras: [],
        flag: item.skipReason === "unknown" ? "unknown" : "skip",
        picks: [],
      };
    }
    if (item.status !== "answered") {
      return { extras: [], flag: null, picks: [] };
    }
    if (question.kind === "companies") {
      const held = heldCompanies(brief, question.itemKey);
      const offered = new Set(
        question.options.flatMap((option) =>
          option.providerCompanyId === null ? [] : [option.providerCompanyId],
        ),
      );
      return {
        extras: held
          .filter((company) => !offered.has(company.providerCompanyId))
          .map((company) => ({
            name: company.name,
            providerCompanyId: company.providerCompanyId,
          })),
        flag: null,
        picks: held.map((company) => company.providerCompanyId),
      };
    }
    const index = question.options.findIndex((option) =>
      deepEqual(option.answer, item.answer),
    );
    return {
      extras: [],
      flag: null,
      picks: index < 0 ? [] : [String(index)],
    };
  });
}

/** Companies picked on a companies question, offered ones first, then the extras. */
function pickedCompanyIds(
  question: SourcingQuestionCardQuestionModel,
  state: QuestionState,
): readonly string[] {
  const offered = question.options.flatMap((option) =>
    option.providerCompanyId !== null &&
    state.picks.includes(option.providerCompanyId)
      ? [option.providerCompanyId]
      : [],
  );
  const extras = state.extras.flatMap((extra) =>
    state.picks.includes(extra.providerCompanyId)
      ? [extra.providerCompanyId]
      : [],
  );
  return [...offered, ...extras];
}

function recommendedIds(
  question: SourcingQuestionCardQuestionModel,
): readonly string[] {
  return question.options.flatMap((option) =>
    option.recommended && option.providerCompanyId !== null
      ? [option.providerCompanyId]
      : [],
  );
}

/** The option a choice question has picked, with its index. */
function pickedOption(
  question: SourcingQuestionCardQuestionModel,
  state: QuestionState,
): Readonly<{ index: number; option: SourcingQuestionCardOptionModel }> | null {
  const [key] = state.picks;
  if (key === undefined) return null;
  const index = Number(key);
  const option = question.options[index];
  return option === undefined ? null : { index, option };
}

/** What the state of a question saves as, by code or, for a changed choice, in words. */
export type QuestionPlan =
  | Readonly<{ answer: SourcingBriefCardAnswer; kind: "save" }>
  | Readonly<{ answer: string; kind: "words" }>;

/**
 * One question's state as the Member's answer. Skip and Not sure are saved as
 * such, and so is a question with nothing picked (a skip). On a card the brief
 * waits on, the recommended answer, or another choice option by index, is saved
 * by code; companies are saved as the recommended set or the picked ids. Once
 * the card is no longer pending (an edit) code can still save a skip, a Not sure
 * and companies, but a changed choice goes to the agent in words.
 */
export function planQuestion(
  question: SourcingQuestionCardQuestionModel,
  state: QuestionState,
  pending: boolean,
): QuestionPlan {
  const { itemKey } = question;
  if (state.flag === "skip") {
    return { answer: { itemKey, mode: "skip" }, kind: "save" };
  }
  if (state.flag === "unknown") {
    return { answer: { itemKey, mode: "unknown" }, kind: "save" };
  }
  if (question.kind === "companies") {
    const ids = pickedCompanyIds(question, state);
    if (ids.length === 0) {
      return { answer: { itemKey, mode: "skip" }, kind: "save" };
    }
    if (pending && sameSet(ids, recommendedIds(question))) {
      return { answer: { itemKey, mode: "recommended" }, kind: "save" };
    }
    if (itemKey !== "target_companies" && itemKey !== "excluded_companies") {
      return { answer: { itemKey, mode: "skip" }, kind: "save" };
    }
    return {
      answer: {
        itemKey,
        mode: "companies",
        providerCompanyIds: [...ids],
        quantifier: question.quantifier ?? "any",
      },
      kind: "save",
    };
  }
  const picked = pickedOption(question, state);
  if (picked === null) {
    return { answer: { itemKey, mode: "skip" }, kind: "save" };
  }
  if (!pending) return { answer: picked.option.label, kind: "words" };
  return {
    answer: picked.option.recommended
      ? { itemKey, mode: "recommended" }
      : { itemKey, mode: "option", optionIndex: picked.index },
    kind: "save",
  };
}

export type SendPlan = Readonly<{
  answers: readonly SourcingBriefCardAnswer[];
  /** Changed choices the agent is told in words, by question. */
  words: readonly Readonly<{ answer: string; question: string }>[];
}>;

/**
 * Everything one Send answers does. The first send answers every question of the
 * card. An edit answers only the questions that differ from what the edit
 * opened with.
 */
export function planSend(
  questions: readonly SourcingQuestionCardQuestionModel[],
  states: readonly QuestionState[],
  baseline: readonly QuestionState[] | null,
): SendPlan {
  const answers: SourcingBriefCardAnswer[] = [];
  const words: { answer: string; question: string }[] = [];
  questions.forEach((question, index) => {
    const state = states[index];
    if (state === undefined) return;
    const before = baseline?.[index];
    if (before !== undefined) {
      if (sameState(before, state)) return;
      // Nothing pressed in an edit is not a skip: Skip says that. Unpressing
      // the last chip, or taking Skip off again, leaves what is saved alone.
      if (pickedCount(state) === 0 && state.flag === null) return;
    }
    const plan = planQuestion(question, state, baseline === null);
    if (plan.kind === "save") answers.push(plan.answer);
    else words.push({ answer: plan.answer, question: question.text });
  });
  return { answers, words };
}

/** The value a question shows once sent, from what was picked. */
export function valueFromState(
  question: SourcingQuestionCardQuestionModel,
  state: QuestionState,
): AnswerValue {
  if (state.flag === "unknown") return { kind: "notSure" };
  if (state.flag === "skip") return { kind: "skipped" };
  if (question.kind === "companies") {
    const names = [
      ...question.options.flatMap((option) =>
        option.providerCompanyId !== null &&
        state.picks.includes(option.providerCompanyId)
          ? [option.label]
          : [],
      ),
      ...state.extras.flatMap((extra) =>
        state.picks.includes(extra.providerCompanyId) ? [extra.name] : [],
      ),
    ];
    return names.length === 0
      ? { kind: "skipped" }
      : { kind: "list", values: names };
  }
  const picked = pickedOption(question, state);
  return picked === null
    ? { kind: "skipped" }
    : { kind: "line", text: picked.option.label };
}

/**
 * The value a question shows from the saved brief: Not sure or Skipped by the
 * item's skip reason, companies by name, a choice answer by the label of the
 * option it equals, otherwise the brief's own one-line summary, otherwise just
 * "answered". An item still open has no answer.
 */
export function valueFromBrief(
  question: SourcingQuestionCardQuestionModel,
  brief: SourcingBrief,
  summarise: (itemKey: SourcingBriefItemKey) => string | null,
): AnswerValue {
  const item = brief.items[question.itemKey];
  if (item.status === "open") return { kind: "noAnswer" };
  if (item.status === "skipped") {
    return item.skipReason === "unknown"
      ? { kind: "notSure" }
      : { kind: "skipped" };
  }
  if (question.kind === "companies") {
    const names = heldCompanies(brief, question.itemKey).map(
      (company) => company.name,
    );
    if (names.length > 0) return { kind: "list", values: names };
  } else {
    const match = question.options.find((option) =>
      deepEqual(option.answer, item.answer),
    );
    if (match !== undefined) return { kind: "line", text: match.label };
  }
  const line = summarise(question.itemKey);
  return line === null ? { kind: "answered" } : { kind: "line", text: line };
}
