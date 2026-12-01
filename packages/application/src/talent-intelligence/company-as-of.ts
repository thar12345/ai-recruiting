/**
 * PRO-758. Questions about what a tracked company looked like on a past day, answered from what is stored.
 * A batch of questions of three kinds (a company as of a day, whether a start day was an early joiner, the
 * growth between two days) is checked here, turned into the fewest (company, day, team) pairs, read from the
 * database once, and answered by the domain's rules. Nothing is fetched from a provider and nothing is
 * written, a company that is not tracked answers `untracked`, and a bad question refuses the whole batch
 * before anything is read. The answers carry company figures, round types and days only, and nothing here
 * logs an id or an answer.
 */

import {
  companyAsOf,
  companyAsOfEarliestDay,
  companyAsOfFunctionKeys,
  companyAsOfQuestionMaximum,
  companyEarlyJoiner,
  companyGrowthWhileThere,
  type CompanyAsOf,
  type CompanyAsOfFunctionKey,
  type CompanyAsOfOutcome,
  type CompanyAsOfSettings,
  type CompanyEarlyJoiner,
  type CompanyGrowthWhileThere,
  type MarketCompanyAsOfHistory,
  type TalentFunctionKey,
} from "@provena/domain";

import {
  partialDateDayBounds,
  type CalendarDay,
  type PartialCalendarDate,
} from "@provena/domain";

export type MarketCompanyAsOfPair = Readonly<{
  marketCompanyId: string;
  on: string;
  functionKey: CompanyAsOfFunctionKey | null;
}>;

export type LoadMarketCompanyAsOfHistoriesCommand = Readonly<{
  pairs: readonly MarketCompanyAsOfPair[];
}>;

export type LoadMarketCompanyAsOfHistoriesPortResult =
  | Readonly<{
      outcome: Extract<CompanyAsOfOutcome, "loaded">;
      policyVersion: number;
      settings: CompanyAsOfSettings;
      histories: readonly MarketCompanyAsOfHistory[];
    }>
  | Readonly<{ outcome: Extract<CompanyAsOfOutcome, "invalid_request"> }>;

export interface MarketCompanyAsOfWorkerPort {
  readonly loadMarketCompanyAsOfHistories: (
    command: LoadMarketCompanyAsOfHistoriesCommand,
  ) => Promise<LoadMarketCompanyAsOfHistoriesPortResult>;
}

export type MarketCompanyAsOfQuestion =
  | Readonly<{
      kind: "as_of";
      marketCompanyId: string;
      on: string;
      functionKey: TalentFunctionKey | null;
    }>
  | Readonly<{
      kind: "early_joiner";
      marketCompanyId: string;
      start: PartialCalendarDate;
    }>
  | Readonly<{
      kind: "growth";
      marketCompanyId: string;
      startOn: string;
      endOn: string;
    }>;

export type MarketCompanyAsOfAnswer =
  | Readonly<{ kind: "as_of"; answer: CompanyAsOf }>
  | Readonly<{ kind: "early_joiner"; answer: CompanyEarlyJoiner }>
  | Readonly<{ kind: "growth"; answer: CompanyGrowthWhileThere }>;

export type AnswerMarketCompanyAsOfQuestionsResult =
  | Readonly<{
      outcome: "answered";
      policyVersion: number;
      settings: CompanyAsOfSettings;
      /** One answer for each question, in the order the questions came. */
      answers: readonly MarketCompanyAsOfAnswer[];
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type MarketCompanyAsOfDependencies = Readonly<{
  port: MarketCompanyAsOfWorkerPort;
  now: () => Date;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const invalid = Object.freeze({
  outcome: "invalid_request",
}) satisfies AnswerMarketCompanyAsOfQuestionsResult;

function formatDay(day: CalendarDay): string {
  const pad = (value: number, width: number) =>
    String(value).padStart(width, "0");
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
}

/** Whether a text is a calendar day from the earliest the door answers to the last one. */
function isAskableDay(day: string, today: string): boolean {
  return (
    partialDateDayBounds({ precision: "day", value: day }) !== null &&
    day >= companyAsOfEarliestDay &&
    day <= today
  );
}

function isAskableFunction(
  functionKey: TalentFunctionKey | null,
): functionKey is CompanyAsOfFunctionKey | null {
  return (
    functionKey === null ||
    (companyAsOfFunctionKeys as readonly string[]).includes(functionKey)
  );
}

/** The day a partial start begins, or null when it is not a date or is out of range. */
function startEarliestDay(
  start: PartialCalendarDate,
  today: string,
): string | null {
  const bounds = partialDateDayBounds(start);
  if (bounds === null) return null;
  const earliest = formatDay(bounds.earliest);
  return isAskableDay(earliest, today) ? earliest : null;
}

type PlannedQuestion =
  | Readonly<{
      kind: "as_of";
      id: string;
      on: string;
      functionKey: CompanyAsOfFunctionKey | null;
    }>
  | Readonly<{
      kind: "early_joiner";
      id: string;
      start: PartialCalendarDate;
      earliest: string;
    }>
  | Readonly<{ kind: "growth"; id: string; startOn: string; endOn: string }>;

function plan(
  questions: readonly MarketCompanyAsOfQuestion[],
  today: string,
): readonly PlannedQuestion[] | null {
  if (questions.length === 0 || questions.length > companyAsOfQuestionMaximum) {
    return null;
  }
  const planned: PlannedQuestion[] = [];
  for (const question of questions) {
    if (!uuidPattern.test(question.marketCompanyId)) return null;
    const id = question.marketCompanyId.toLowerCase();
    if (question.kind === "as_of") {
      if (
        !isAskableDay(question.on, today) ||
        !isAskableFunction(question.functionKey)
      ) {
        return null;
      }
      planned.push({
        kind: "as_of",
        id,
        on: question.on,
        functionKey: question.functionKey,
      });
    } else if (question.kind === "early_joiner") {
      const earliest = startEarliestDay(question.start, today);
      if (earliest === null) return null;
      planned.push({
        kind: "early_joiner",
        id,
        start: question.start,
        earliest,
      });
    } else if (question.kind === "growth") {
      if (
        !isAskableDay(question.startOn, today) ||
        !isAskableDay(question.endOn, today) ||
        question.endOn < question.startOn
      ) {
        return null;
      }
      planned.push({
        kind: "growth",
        id,
        startOn: question.startOn,
        endOn: question.endOn,
      });
    } else {
      return null;
    }
  }
  return planned;
}

/** The pairs the questions need, once each, in the order they are first needed. */
function pairsOf(
  planned: readonly PlannedQuestion[],
): readonly MarketCompanyAsOfPair[] {
  const pairs = new Map<string, MarketCompanyAsOfPair>();
  const add = (
    marketCompanyId: string,
    on: string,
    functionKey: CompanyAsOfFunctionKey | null,
  ) => {
    const key = `${marketCompanyId}|${on}|${functionKey ?? ""}`;
    if (!pairs.has(key)) {
      pairs.set(key, Object.freeze({ marketCompanyId, on, functionKey }));
    }
  };
  for (const question of planned) {
    if (question.kind === "as_of") {
      add(question.id, question.on, question.functionKey);
    } else if (question.kind === "early_joiner") {
      add(question.id, question.earliest, null);
    } else {
      add(question.id, question.startOn, null);
      add(question.id, question.endOn, null);
    }
  }
  return [...pairs.values()];
}

/**
 * Answers a batch of questions with one read. An invalid batch (none or more than 500 questions, a malformed
 * id, a day that is not a day or is before 1900 or after today in UTC, a team that is not one of the twelve,
 * a start that is not a date or an end before its start) is refused as
 * `invalid_request` without a read. A read that does not return exactly the companies asked about is a
 * defect and throws.
 */
export async function answerMarketCompanyAsOfQuestions(
  dependencies: MarketCompanyAsOfDependencies,
  questions: readonly MarketCompanyAsOfQuestion[],
): Promise<AnswerMarketCompanyAsOfQuestionsResult> {
  const today = dependencies.now().toISOString().slice(0, 10);
  const planned = plan(questions, today);
  if (planned === null) return invalid;
  // A question needs at most two pairs, so the question maximum keeps a batch within the door's pair maximum.
  const loaded = await dependencies.port.loadMarketCompanyAsOfHistories({
    pairs: pairsOf(planned),
  });
  if (loaded.outcome !== "loaded") return invalid;

  const histories = new Map<string, MarketCompanyAsOfHistory>();
  for (const history of loaded.histories) {
    const id = history.marketCompanyId.toLowerCase();
    if (histories.has(id)) {
      throw new Error("market_company_as_of_history_duplicated");
    }
    histories.set(id, history);
  }
  const requested = new Set(planned.map((question) => question.id));
  if (
    histories.size !== requested.size ||
    [...requested].some((id) => !histories.has(id))
  ) {
    throw new Error("market_company_as_of_history_missing");
  }

  const settings = loaded.settings;
  const answers = planned.map((question): MarketCompanyAsOfAnswer => {
    const history = histories.get(question.id) as MarketCompanyAsOfHistory;
    if (question.kind === "as_of") {
      return {
        kind: "as_of",
        answer: companyAsOf(
          history,
          question.on,
          question.functionKey,
          settings,
        ),
      };
    }
    if (question.kind === "early_joiner") {
      return {
        kind: "early_joiner",
        answer: companyEarlyJoiner(history, question.start, settings),
      };
    }
    return {
      kind: "growth",
      answer: companyGrowthWhileThere(
        history,
        question.startOn,
        question.endOn,
        settings,
      ),
    };
  });
  return Object.freeze({
    outcome: "answered",
    policyVersion: loaded.policyVersion,
    settings,
    answers: Object.freeze(answers),
  });
}
