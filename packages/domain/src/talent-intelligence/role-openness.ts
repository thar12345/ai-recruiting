/**
 * Openness for a role: how open one tracked company is for a role on one team, and why.
 *
 * It is a read and is never stored. The score is the sum of the weights of the company's live
 * company-wide signals and its live signals for the team, worked out by the function that scores
 * the company (`marketOpennessScoreForFunction`), with the weights and fades of the policy version
 * that scored the company on its own day. A company with no signal for the team therefore scores
 * exactly its stored score. SQL only selects the stored live rows and the state of the score; it
 * never evaluates a weight or a fade.
 *
 * Each reason names one live signal. Its sentence is a closed template key with values, never
 * prose: the web renders it from `Product.MarketSignals.reasons.*` in `apps/web/messages/en.json`,
 * and no model writes it. scripts/database/talent-intelligence-role-openness-catalogue.test.ts
 * holds the literals of the migration equal to the lists here.
 */
import { wholeMonthsBetweenDays } from "../partial-date-months.ts";
import {
  marketOpennessScoreForFunction,
  marketSignalCountsForFunction,
  marketSignalWeight,
} from "../market-signals/openness-score.ts";
import { marketNewsDetailStrengths } from "../market-signals/news-grounding.ts";
import {
  floorDivide,
  parseCalendarDay,
} from "../market-signals/signal-days.ts";
import {
  marketSignalFadesOn,
  marketSignalFunctionKeys,
  marketSignalKinds,
  marketSignalRoundTokenPattern,
  type MarketSignalFunctionKey,
  type MarketSignalKind,
  type MarketSignalOrigin,
  type MarketSignalRules,
  type MarketSignalStrength,
} from "../market-signals/signal-kinds.ts";
import type { TalentFunctionKey } from "./role-function.ts";

export const marketOpennessStates = [
  "current",
  "stale",
  "unscored",
  "untracked",
] as const;
export type MarketOpennessState = (typeof marketOpennessStates)[number];

export const marketOpennessPersonEmployments = [
  "no_facts",
  "no_current_employer",
  "untracked",
  "tracked",
] as const;
export type MarketOpennessPersonEmployment =
  (typeof marketOpennessPersonEmployments)[number];

export const marketOpennessReasonScopes = ["company", "team"] as const;
export type MarketOpennessReasonScope =
  (typeof marketOpennessReasonScopes)[number];

/** Companies, or people, one read answers. */
export const marketOpennessBatchMaximum = 500;

/** The sentences of a data signal. */
const dataSentenceTemplates = [
  "headcount_fell",
  "headcount_fell_percent",
  "funding_stalled",
  "cohort_vesting",
  "raised_amount",
  "raised",
  "team_fell",
  "open_jobs_fell",
] as const;

/** The sentences of a news signal, one per closed detail in the order of `marketNewsDetailStrengths`. */
const newsSentenceTemplates = [
  "news_scale_major",
  "news_scale_notable",
  "news_scale_small",
  "news_freeze_company_wide",
  "news_freeze_partial",
  "news_share_price_fall",
  "news_valuation_cut",
  "news_exit_ceo",
  "news_exit_founder",
  "news_exit_function_head",
  "news_deal_announced",
  "news_deal_completed",
  "news_mandate_full_office",
  "news_mandate_hybrid_increase",
  "news_mandate_relocation",
  "news_strategy_pivot",
  "news_strategy_restructuring",
  "news_strategy_scandal",
  "news_arrival_ceo",
  "news_arrival_function_head",
  "news_tender_announced",
  "news_tender_completed",
] as const;

export const marketOpennessSentenceTemplates = [
  ...dataSentenceTemplates,
  ...newsSentenceTemplates,
] as const;
export type MarketOpennessSentenceTemplate =
  (typeof marketOpennessSentenceTemplates)[number];

export type MarketOpennessFigures = Readonly<
  Record<string, number | string | null>
>;

/** One live signal as a door returns it. */
export type MarketOpennessSignalInput = Readonly<{
  signalId: string;
  kind: MarketSignalKind;
  functionKey: MarketSignalFunctionKey | null;
  strength: MarketSignalStrength;
  origin: MarketSignalOrigin;
  occurredOn: string;
  /** A data rule: the stored figures as scalars. News: null. */
  evidence: MarketOpennessFigures | null;
  /** News: the closed detail, the https page and its host. A data rule: all null. */
  detail: string | null;
  sourceUrl: string | null;
  publisher: string | null;
}>;

export type MarketOpennessCompanyInput =
  | Readonly<{
      marketCompanyId: string;
      state: "current";
      scoredOn: string;
      companyScore: number;
      policyVersionId: string;
      signals: readonly MarketOpennessSignalInput[];
    }>
  | Readonly<{ marketCompanyId: string; state: "stale"; scoredOn: string }>
  | Readonly<{ marketCompanyId: string; state: "unscored" | "untracked" }>;

export type MarketOpennessSentence = Readonly<{
  template: MarketOpennessSentenceTemplate;
  values: Readonly<Record<string, number | string>>;
}>;

export type MarketOpennessReason = Readonly<{
  signalId: string;
  kind: MarketSignalKind;
  strength: MarketSignalStrength;
  weight: number;
  occurredOn: string;
  /** The first day the signal stops counting, null for a data signal, which counts while it is true. */
  fadesOn: string | null;
  scope: MarketOpennessReasonScope;
  functionKey: MarketSignalFunctionKey | null;
  origin: MarketSignalOrigin;
  /** The stored figures of a data signal, null for news and for figures that cannot be read. */
  figures: MarketOpennessFigures | null;
  /** The page and publisher of a news signal. */
  source: Readonly<{ url: string; publisher: string }> | null;
  sentence: MarketOpennessSentence | null;
}>;

export type MarketOpennessForFunction =
  | Readonly<{
      marketCompanyId: string;
      state: "current";
      /** The team the role is on, null when the role has none or it is `other`. */
      functionKey: MarketSignalFunctionKey | null;
      score: number;
      companyScore: number;
      scoredOn: string;
      reasons: readonly MarketOpennessReason[];
    }>
  | Readonly<{ marketCompanyId: string; state: "stale"; scoredOn: string }>
  | Readonly<{ marketCompanyId: string; state: "unscored" | "untracked" }>;

export type MarketOpennessPersonInput =
  | Readonly<{
      personId: string;
      employment: "no_facts" | "no_current_employer" | "untracked";
    }>
  | Readonly<{
      personId: string;
      employment: "tracked";
      marketCompanyId: string;
      functionKey: TalentFunctionKey;
      company: MarketOpennessCompanyInput;
    }>;

export type MarketOpennessForPerson =
  | Readonly<{
      personId: string;
      employment: "no_facts" | "no_current_employer" | "untracked";
    }>
  | Readonly<{
      personId: string;
      employment: "tracked";
      marketCompanyId: string;
      functionKey: TalentFunctionKey;
      openness: MarketOpennessForFunction;
    }>;

type FigureKind =
  | "count"
  | "basis_points"
  | "basis_points_or_null"
  | "day"
  | "provider"
  | "round_type"
  | "amount_or_null";

const figureShapes: Readonly<
  Partial<Record<MarketSignalKind, Readonly<Record<string, FigureKind>>>>
> = Object.freeze({
  function_shrinking: Object.freeze({
    anchorMonth: "day",
    companyBase: "count",
    companyDeclineBp: "basis_points",
    companyNow: "count",
    declineBp: "basis_points",
    periodMonth: "day",
    teamBase: "count",
    teamNow: "count",
  }),
  headcount_shrinking: Object.freeze({
    anchorHeadcount: "count",
    anchorMonths: "count",
    anchorProvider: "provider",
    declineBp: "basis_points",
    nowHeadcount: "count",
    nowProvider: "provider",
    pairCount: "count",
    scaleBp: "basis_points_or_null",
  }),
  hiring_slowdown: Object.freeze({
    averageMonths: "count",
    averageOpenJobs: "count",
    dropBp: "basis_points",
    openJobs: "count",
    periodMonth: "day",
  }),
  recent_raise: Object.freeze({
    amountUsd: "amount_or_null",
    roundMonths: "count",
    roundOn: "day",
    roundType: "round_type",
  }),
  stalled_funding: Object.freeze({
    anchorHeadcount: "count",
    growthBp: "basis_points",
    peakHeadcount: "count",
    provider: "provider",
    roundMonths: "count",
    roundOn: "day",
  }),
  vesting_cohort: Object.freeze({
    endHeadcount: "count",
    growthBp: "basis_points",
    pairCount: "count",
    scaleBp: "basis_points_or_null",
    startHeadcount: "count",
  }),
});

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isBasisPoints(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function figureIsReadable(
  shape: FigureKind,
  value: number | string | null,
): boolean {
  switch (shape) {
    case "count":
      return isCount(value);
    case "basis_points":
      return isBasisPoints(value);
    case "basis_points_or_null":
      return value === null || isBasisPoints(value);
    case "day":
      return typeof value === "string" && parseCalendarDay(value) !== null;
    case "provider":
      return value === "crust" || value === "exa";
    case "round_type":
      return (
        typeof value === "string" && marketSignalRoundTokenPattern.test(value)
      );
    case "amount_or_null":
      return value === null || isCount(value);
  }
}

/**
 * The stored figures of a data signal, only when they are exactly the keys the kind's rule writes
 * with values of the right kind. A row written under an older shape reads as null, never as an
 * error, so one old row cannot break a batch.
 */
export function readMarketSignalFigures(
  kind: MarketSignalKind,
  evidence: MarketOpennessFigures | null,
): MarketOpennessFigures | null {
  const shape = figureShapes[kind];
  if (shape === undefined || evidence === null) return null;
  const names = Object.keys(shape);
  const keys = Object.keys(evidence);
  if (keys.length !== names.length) return null;
  for (const name of names) {
    if (!Object.hasOwn(evidence, name)) return null;
    if (!figureIsReadable(shape[name]!, evidence[name]!)) return null;
  }
  return Object.freeze(Object.fromEntries(names.map((n) => [n, evidence[n]!])));
}

function sentence(
  template: MarketOpennessSentenceTemplate,
  values: Readonly<Record<string, number | string>>,
): MarketOpennessSentence {
  return Object.freeze({ template, values: Object.freeze({ ...values }) });
}

function percent(basisPoints: number): number {
  return floorDivide(basisPoints, 100);
}

function figureNumber(figures: MarketOpennessFigures, key: string): number {
  return figures[key] as number;
}

function dataSentence(
  kind: MarketSignalKind,
  figures: MarketOpennessFigures,
  functionKey: MarketSignalFunctionKey | null,
  rules: MarketSignalRules,
): MarketOpennessSentence | null {
  switch (kind) {
    case "headcount_shrinking":
      return figures.anchorProvider === figures.nowProvider
        ? sentence("headcount_fell", {
            from: figureNumber(figures, "anchorHeadcount"),
            months: figureNumber(figures, "anchorMonths"),
            to: figureNumber(figures, "nowHeadcount"),
          })
        : sentence("headcount_fell_percent", {
            months: figureNumber(figures, "anchorMonths"),
            percent: percent(figureNumber(figures, "declineBp")),
          });
    case "stalled_funding":
      return sentence("funding_stalled", {
        months: figureNumber(figures, "roundMonths"),
        percent: percent(figureNumber(figures, "growthBp")),
      });
    case "vesting_cohort":
      return sentence("cohort_vesting", {
        fromMonths: rules.vestingCohort.surgeStartMonthsAgo,
        percent: percent(figureNumber(figures, "growthBp")),
        toMonths: rules.vestingCohort.surgeEndMonthsAgo,
      });
    case "recent_raise":
      return figures.amountUsd === null
        ? sentence("raised", { months: figureNumber(figures, "roundMonths") })
        : sentence("raised_amount", {
            amountUsd: figureNumber(figures, "amountUsd"),
            months: figureNumber(figures, "roundMonths"),
          });
    case "function_shrinking": {
      if (functionKey === null) return null;
      const anchor = parseCalendarDay(figures.anchorMonth as string);
      const period = parseCalendarDay(figures.periodMonth as string);
      if (anchor === null || period === null) return null;
      return sentence("team_fell", {
        from: figureNumber(figures, "teamBase"),
        months: wholeMonthsBetweenDays(anchor, period),
        teamKey: functionKey,
        to: figureNumber(figures, "teamNow"),
      });
    }
    case "hiring_slowdown":
      return sentence("open_jobs_fell", {
        average: figureNumber(figures, "averageOpenJobs"),
        months: figureNumber(figures, "averageMonths"),
        to: figureNumber(figures, "openJobs"),
      });
    default:
      return null;
  }
}

function newsSentence(
  kind: MarketSignalKind,
  detail: string | null,
  functionKey: MarketSignalFunctionKey | null,
): MarketOpennessSentence | null {
  if (detail === null || !Object.hasOwn(marketNewsDetailStrengths, kind)) {
    return null;
  }
  const details = marketNewsDetailStrengths[
    kind as keyof typeof marketNewsDetailStrengths
  ] as Readonly<Record<string, MarketSignalStrength>>;
  if (!Object.hasOwn(details, detail)) return null;
  const template = `news_${detail}` as MarketOpennessSentenceTemplate;
  if (template === "news_arrival_function_head") {
    return functionKey === null
      ? null
      : sentence(template, { teamKey: functionKey });
  }
  return sentence(template, {});
}

/**
 * The sentence of one reason as a template key and values, or null when the stored figures or
 * the detail do not support one. A data signal needs readable figures; a news signal needs one
 * of the closed details of its kind. The provider's round type is never in a sentence.
 */
export function marketOpennessSentenceFor(
  kind: MarketSignalKind,
  figures: MarketOpennessFigures | null,
  detail: string | null,
  functionKey: MarketSignalFunctionKey | null,
  rules: MarketSignalRules,
): MarketOpennessSentence | null {
  if (figureShapes[kind] !== undefined) {
    return figures === null
      ? null
      : dataSentence(kind, figures, functionKey, rules);
  }
  return newsSentence(kind, detail, functionKey);
}

const kindOrder = new Map(
  marketSignalKinds.map((kind, index) => [kind, index]),
);

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareReasons(
  left: MarketOpennessReason,
  right: MarketOpennessReason,
): number {
  return (
    right.weight - left.weight ||
    compareText(right.occurredOn, left.occurredOn) ||
    kindOrder.get(left.kind)! - kindOrder.get(right.kind)! ||
    (left.functionKey === right.functionKey
      ? 0
      : left.functionKey === null
        ? -1
        : right.functionKey === null
          ? 1
          : compareText(left.functionKey, right.functionKey)) ||
    compareText(left.signalId, right.signalId)
  );
}

function reasonOf(
  signal: MarketOpennessSignalInput,
  rules: MarketSignalRules,
  asOf: string,
): MarketOpennessReason {
  const isData = signal.origin === "data_rule";
  const figures = isData
    ? readMarketSignalFigures(signal.kind, signal.evidence)
    : null;
  return Object.freeze({
    fadesOn: marketSignalFadesOn(signal, rules),
    figures,
    functionKey: signal.functionKey,
    kind: signal.kind,
    occurredOn: signal.occurredOn,
    origin: signal.origin,
    scope: signal.functionKey === null ? "company" : "team",
    sentence: marketOpennessSentenceFor(
      signal.kind,
      figures,
      isData ? null : signal.detail,
      signal.functionKey,
      rules,
    ),
    signalId: signal.signalId,
    source:
      !isData && signal.sourceUrl !== null && signal.publisher !== null
        ? Object.freeze({ publisher: signal.publisher, url: signal.sourceUrl })
        : null,
    strength: signal.strength,
    weight: marketSignalWeight(signal, rules, asOf),
  });
}

/**
 * How open one company is for a role on `functionKey`. A company that is not `current` has no
 * score and no reasons: a stale score argues from signals that may no longer count. `other` and no
 * team count the company-wide signals only. The signals given must be exactly the ones that count
 * for the team, as the doors select them; a stray one is a broken invariant and throws. `rules` are
 * those of the policy version that scored the company, and are required for a current company.
 */
export function marketOpennessForFunction(
  company: MarketOpennessCompanyInput,
  rules: MarketSignalRules | null,
  functionKey: TalentFunctionKey | null,
): MarketOpennessForFunction {
  if (company.state !== "current") return company;
  if (rules === null) {
    throw new Error("A current company needs the rules of its policy version.");
  }
  const team = functionKey === "other" ? null : functionKey;
  for (const signal of company.signals) {
    if (!marketSignalCountsForFunction(signal, team)) {
      throw new Error("A signal for another team cannot count for this role.");
    }
  }
  const reasons = company.signals
    .map((signal) => reasonOf(signal, rules, company.scoredOn))
    .sort(compareReasons);
  return Object.freeze({
    companyScore: company.companyScore,
    functionKey: team === null ? null : toSignalFunctionKey(team),
    marketCompanyId: company.marketCompanyId,
    reasons: Object.freeze(reasons),
    score: marketOpennessScoreForFunction(
      company.signals,
      rules,
      company.scoredOn,
      team,
    ),
    scoredOn: company.scoredOn,
    state: "current",
  });
}

function toSignalFunctionKey(key: TalentFunctionKey): MarketSignalFunctionKey {
  const found = marketSignalFunctionKeys.find((candidate) => candidate === key);
  if (found === undefined)
    throw new Error("The team is not a signal function.");
  return found;
}

/**
 * Openness for a person: the answer for the company of their current job, for the function of that
 * job. A person without a tracked current employer carries only why there is none. The answer
 * names a person's employer, so it is personal data and never goes into an event or a log.
 */
export function marketOpennessForPerson(
  person: MarketOpennessPersonInput,
  rules: MarketSignalRules | null,
): MarketOpennessForPerson {
  if (person.employment !== "tracked") return person;
  return Object.freeze({
    employment: "tracked",
    functionKey: person.functionKey,
    marketCompanyId: person.marketCompanyId,
    openness: marketOpennessForFunction(
      person.company,
      rules,
      person.functionKey,
    ),
    personId: person.personId,
  });
}
