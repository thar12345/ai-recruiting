/**
 * PRO-655. The daily evaluation of a market company's signals and its openness score.
 *
 * The database reads the inputs (headcount points, the latest funding, the stored signals and
 * the current rules) and stores the result, and this module is the only place that works out
 * which signals are live and what the score is, by calling the domain. One read gives the
 * day, the rules and a fingerprint of everything the evaluation looked at; the apply door
 * writes the evaluation only when the fingerprint, the day and the rules are still current.
 * An evaluation refused because a refresh job or another evaluation got there first is read
 * once more and applied again, and one that is refused again is counted and left for the next
 * pass, which cannot lose it: a company is picked up again until it is scored for the day.
 *
 * Nothing here calls a provider or spends anything. A result carries identifiers and counts
 * only: no company name, domain, headcount or figure.
 */

import {
  deriveMarketCompanySignals,
  marketSignalRulesVersion,
  type MarketCompanyEnrichmentFacts,
  type MarketCompanySignalDerivation,
  type MarketFundingFact,
  type MarketHeadcountPoint,
  type MarketSignalApplyOutcome,
  type MarketSignalRecord,
  type MarketSignalRules,
} from "@provena/domain";

export const marketSignalRecomputeMaximumPageSize = 50;

/** One company's inputs, as the database read them at one instant. */
export type MarketSignalCompanyInputs = Readonly<{
  marketCompanyId: string;
  trackingStatus: "tracked" | "dormant";
  /** The day the company was listed, as `YYYY-MM-DD`, when known. */
  listedOn: string | null;
  /** Names everything the evaluation looked at, so a stale apply is refused. */
  inputFingerprint: string;
  points: readonly MarketHeadcountPoint[];
  funding: MarketFundingFact | null;
  /** What the monthly company enrichment stored, which the recent raise, team and hiring rules read. */
  enrichment: MarketCompanyEnrichmentFacts;
  signals: readonly MarketSignalRecord[];
}>;

export type MarketSignalReadQuery = Readonly<{
  /** One company, whatever its status and whether it was scored today. */
  marketCompanyId: string | null;
  /** The cursor of a page: companies after this id. Null for the first page and for one company. */
  afterId: string | null;
  /** 1 to 50 for a page. Null for one company. */
  limit: number | null;
}>;

export type MarketSignalReadResult =
  | Readonly<{
      outcome: "read";
      /** The UTC day the database fixed for the whole evaluation, as `YYYY-MM-DD`. */
      asOf: string;
      policyVersionId: string;
      rules: MarketSignalRules;
      /** Empty when a page has nothing left to score. */
      companies: readonly MarketSignalCompanyInputs[];
      hasMore: boolean;
      /** How many companies a page from the start would still hold. */
      remainingCount: number;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type ApplyMarketCompanySignalsCommand = Readonly<{
  marketCompanyId: string;
  inputFingerprint: string;
  asOf: string;
  policyVersionId: string;
  rules: MarketSignalRules;
  ruleVersion: string;
  derivation: MarketCompanySignalDerivation;
}>;

export type ApplyMarketCompanySignalsResult =
  | Readonly<{
      outcome: "applied";
      gainedCount: number;
      lostCount: number;
      opennessScore: number;
    }>
  | Readonly<{ outcome: Exclude<MarketSignalApplyOutcome, "applied"> }>;

export interface MarketSignalPort {
  readMarketSignalInputs: (
    query: MarketSignalReadQuery,
  ) => Promise<MarketSignalReadResult>;
  applyMarketCompanySignals: (
    command: ApplyMarketCompanySignalsCommand,
  ) => Promise<ApplyMarketCompanySignalsResult>;
}

type Day = Readonly<{
  asOf: string;
  policyVersionId: string;
  rules: MarketSignalRules;
}>;

type CompanyEvaluation = Readonly<{
  result: ApplyMarketCompanySignalsResult;
  /** The vesting rule could not be judged for lack of history that reaches back far enough. */
  vestingNoDepth: boolean;
}>;

async function evaluateCompany(
  port: MarketSignalPort,
  day: Day,
  company: MarketSignalCompanyInputs,
): Promise<CompanyEvaluation> {
  const evaluation = deriveMarketCompanySignals(
    {
      enrichment: company.enrichment,
      funding: company.funding,
      listedOn: company.listedOn,
      points: company.points,
      signals: company.signals,
      trackingStatus: company.trackingStatus,
    },
    day.rules,
    day.asOf,
  );
  const result = await port.applyMarketCompanySignals({
    asOf: day.asOf,
    derivation: evaluation.derivation,
    inputFingerprint: company.inputFingerprint,
    marketCompanyId: company.marketCompanyId,
    policyVersionId: day.policyVersionId,
    ruleVersion: marketSignalRulesVersion,
    rules: day.rules,
  });
  return {
    result,
    vestingNoDepth:
      evaluation.unknownReasons.vesting_cohort === "no_start_anchor",
  };
}

/** Reads one company and applies its evaluation. */
async function evaluateOne(
  port: MarketSignalPort,
  marketCompanyId: string,
): Promise<CompanyEvaluation> {
  const reread = await port.readMarketSignalInputs({
    afterId: null,
    limit: null,
    marketCompanyId,
  });
  if (reread.outcome !== "read") {
    return { result: reread, vestingNoDepth: false };
  }
  const company = reread.companies[0];
  if (company === undefined) {
    return { result: { outcome: "not_found" }, vestingNoDepth: false };
  }
  return evaluateCompany(port, reread, company);
}

const needsAnotherRead = (outcome: string): boolean =>
  outcome === "stale" || outcome === "policy_changed";

export type MarketSignalBatchCommand = Readonly<{
  /** 1 to 50 companies. */
  limit: number;
  /** The id the previous page ended at, or null for the first page. */
  after: string | null;
}>;

export type MarketSignalBatchResult = Readonly<{
  /** Companies whose evaluation was applied. */
  scored: number;
  gained: number;
  lost: number;
  /** Companies whose evaluation was refused twice because the inputs or rules kept moving. */
  stale: number;
  /** Companies whose evaluation was refused because the UTC day ended meanwhile. */
  expired: number;
  /** Companies the database refused as not found or inconsistent: a defect, never expected. */
  refused: number;
  /** Companies whose vesting rule had no history reaching far enough back to judge. */
  vestingNoDepth: number;
  /** The page was full and more are left after `nextAfter`. */
  hasMore: boolean;
  /** The last company id of the page, to continue after, or null for an empty page. */
  nextAfter: string | null;
  /** How many companies a page from the start would still hold, when this page was read. */
  remainingCount: number;
}>;

/**
 * Evaluates the next page of companies to score today: reads it, derives each company's
 * signals and score in the domain and applies them one company at a time. A page that cannot
 * be read is refused, and a company whose apply is refused because something changed is read
 * again once.
 */
export async function recomputeMarketSignalBatch(
  port: MarketSignalPort,
  command: MarketSignalBatchCommand,
): Promise<MarketSignalBatchResult> {
  if (
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > marketSignalRecomputeMaximumPageSize
  ) {
    throw new Error("market_signal_recompute_invalid_limit");
  }
  const page = await port.readMarketSignalInputs({
    afterId: command.after,
    limit: command.limit,
    marketCompanyId: null,
  });
  if (page.outcome !== "read") {
    throw new Error("market_signal_recompute_read_refused");
  }

  let scored = 0;
  let gained = 0;
  let lost = 0;
  let stale = 0;
  let expired = 0;
  let refused = 0;
  let vestingNoDepth = 0;
  for (const company of page.companies) {
    let evaluation = await evaluateCompany(port, page, company);
    if (needsAnotherRead(evaluation.result.outcome)) {
      evaluation = await evaluateOne(port, company.marketCompanyId);
    }
    const { result } = evaluation;
    if (result.outcome === "applied") {
      scored += 1;
      gained += result.gainedCount;
      lost += result.lostCount;
      if (evaluation.vestingNoDepth) vestingNoDepth += 1;
    } else if (needsAnotherRead(result.outcome)) {
      stale += 1;
    } else if (result.outcome === "expired") {
      expired += 1;
    } else {
      refused += 1;
    }
  }
  return Object.freeze({
    expired,
    gained,
    hasMore: page.hasMore,
    lost,
    nextAfter: page.companies.at(-1)?.marketCompanyId ?? null,
    refused,
    remainingCount: page.remainingCount,
    scored,
    stale,
    vestingNoDepth,
  });
}

export type MarketCompanySignalRecomputeResult =
  | Readonly<{
      outcome: "applied";
      gainedCount: number;
      lostCount: number;
    }>
  | Readonly<{
      outcome: "stale" | "expired" | "not_found" | "invalid_request";
    }>;

/**
 * Evaluates one company, as the refresh job does after it recorded an answer: whatever the
 * company's status and whether it was scored today. A refusal because the inputs or the rules
 * moved on is read again once, and a second one is `stale`: the daily pass picks the company up.
 */
export async function recomputeMarketCompanySignals(
  port: MarketSignalPort,
  command: Readonly<{ marketCompanyId: string }>,
): Promise<MarketCompanySignalRecomputeResult> {
  let evaluation = await evaluateOne(port, command.marketCompanyId);
  if (needsAnotherRead(evaluation.result.outcome)) {
    evaluation = await evaluateOne(port, command.marketCompanyId);
  }
  const { result } = evaluation;
  switch (result.outcome) {
    case "applied":
      return Object.freeze({
        gainedCount: result.gainedCount,
        lostCount: result.lostCount,
        outcome: "applied" as const,
      });
    case "stale":
    case "policy_changed":
      return Object.freeze({ outcome: "stale" as const });
    default:
      return Object.freeze({ outcome: result.outcome });
  }
}
