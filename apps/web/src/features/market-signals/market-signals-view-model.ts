import type {
  LoadAutonomousSourcingTargetMarketSignalsPortResult,
  MarketCompanySignals,
  MarketLiveSignals,
  MarketScoreView,
  MarketSignalChangeView,
  MarketSignalsOverview,
  MarketSignalView,
} from "@provena/application";
import {
  marketSignalDataRuleKinds,
  type MarketOpennessForFunction,
  type MarketSignalDataRuleKind,
  type MarketSignalKind,
} from "@provena/domain";

import type {
  MarketCompanyView,
  MarketListingView,
  MarketSignalChangeItemView,
  MarketSignalItemView,
  MarketSignalSourceDataBasis,
  MarketSignalsOverviewView,
  MarketSignalSummaryView,
  MarketTeamOpennessView,
  TargetMarketCellView,
} from "./market-signals-state";

/** The UTC calendar day of a moment, as the database writes a day. */
export function utcDayOf(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/** A stored day as a moment, for a formatter that is given the UTC zone. */
export function utcMomentOf(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The history a data rule's signal was worked out from, by kind; a new data kind fails to compile until mapped. */
const dataBasis: Readonly<
  Record<MarketSignalDataRuleKind, MarketSignalSourceDataBasis>
> = {
  function_shrinking: "team_headcount_history",
  headcount_shrinking: "headcount_history",
  hiring_slowdown: "open_jobs_history",
  recent_raise: "funding_rounds",
  stalled_funding: "funding_history",
  vesting_cohort: "headcount_history",
};

function isDataRuleKind(
  kind: MarketSignalKind,
): kind is MarketSignalDataRuleKind {
  return (marketSignalDataRuleKinds as readonly string[]).includes(kind);
}

/** The basis of a signal that is not drawn as news. The database ties data origins to data kinds. */
function basisOf(kind: MarketSignalKind): MarketSignalSourceDataBasis {
  if (!isDataRuleKind(kind)) {
    throw new Error("A signal without a news source must be a data rule.");
  }
  return dataBasis[kind];
}

export function toMarketSignalItemView(
  signal: MarketSignalView,
): MarketSignalItemView {
  return Object.freeze({
    functionKey: signal.functionKey,
    kind: signal.kind,
    occurredOn: signal.occurredOn,
    signalId: signal.signalId,
    source:
      signal.origin === "news_research" &&
      signal.publisher !== null &&
      signal.sourceUrl !== null
        ? Object.freeze({
            publisher: signal.publisher,
            type: "news" as const,
            url: signal.sourceUrl,
          })
        : Object.freeze({
            basis: basisOf(signal.kind),
            type: "data" as const,
          }),
    strength: signal.strength,
  });
}

/**
 * The one rule that keeps a score next to what makes it up: the number is kept only while the
 * score counts, and only when every live signal that adds up to it is in the list and there is at
 * least one. A stale score, a company never scored, a list cut short and a company with nothing
 * live all leave it null, and the state and the true count say why.
 */
export function toMarketSignalSummaryView(
  live: MarketLiveSignals,
  score: MarketScoreView,
): MarketSignalSummaryView {
  const countsAndIsComplete =
    score.state === "current" &&
    score.opennessScore !== null &&
    !live.signalsTruncated &&
    live.signals.length > 0;
  return Object.freeze({
    liveSignalCount: live.liveSignalCount,
    score: countsAndIsComplete ? score.opennessScore : null,
    scoreState: score.state,
    scoredOn: score.scoredOn,
    signals: Object.freeze(live.signals.map(toMarketSignalItemView)),
    signalsTruncated: live.signalsTruncated,
  });
}

function toChangeItemView(
  change: MarketSignalChangeView,
): MarketSignalChangeItemView {
  return Object.freeze({
    change: change.change,
    changeId: change.changeId,
    changedOn: change.changedOn,
    companyName: change.companyName,
    marketCompanyId: change.marketCompanyId,
    reason: change.reason,
    signal: toMarketSignalItemView(change.signal),
  });
}

export function toMarketSignalsOverviewView(
  overview: MarketSignalsOverview,
): MarketSignalsOverviewView {
  return Object.freeze({
    asOf: overview.asOf,
    changes: Object.freeze(overview.changes.map(toChangeItemView)),
    changesTruncated: overview.changesTruncated,
    companies: Object.freeze(
      overview.companies.map((company) =>
        Object.freeze({
          domain: company.domain,
          marketCompanyId: company.marketCompanyId,
          name: company.name,
          summary: toMarketSignalSummaryView(company, company.score),
        }),
      ),
    ),
    companiesTruncated: overview.companiesTruncated,
    dormantCount: overview.dormantCount,
    latestScoredOn: overview.latestScoredOn,
    trackedCount: overview.trackedCount,
  });
}

/** The host a news page is on, which is how the page is named; null when the text is not a URL. */
export function publisherOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function toListingView(company: MarketCompanySignals): MarketListingView {
  const { listing } = company;
  return Object.freeze({
    listedOn: listing.listedOn,
    lockVersion: listing.lockVersion.toString(),
    origin: listing.origin,
    publisher: publisherOf(listing.sourceUrl),
    refreshPending: listing.refreshPending,
    setAt: listing.setAt === null ? null : listing.setAt.toISOString(),
    setByName: listing.setByName,
    sourceUrl: listing.sourceUrl,
  });
}

export function toMarketCompanyView(
  company: MarketCompanySignals,
  now: Date,
): MarketCompanyView {
  return Object.freeze({
    changes: Object.freeze(company.changes.map(toChangeItemView)),
    changesTruncated: company.changesTruncated,
    domain: company.domain,
    listing: toListingView(company),
    marketCompanyId: company.marketCompanyId,
    name: company.name,
    summary: toMarketSignalSummaryView(company, company.score),
    todayUtc: utcDayOf(now),
    trackingStatus: company.trackingStatus,
  });
}

/**
 * What each target of a Role shows of the market, by target id. A read that failed, or one that
 * does not name a target, leaves it unavailable, never untracked: a screen must not say a company
 * is not in the market when the read did not say so.
 */
export function toTargetMarketCells(
  read: LoadAutonomousSourcingTargetMarketSignalsPortResult | null,
): (targetCompanyId: string) => TargetMarketCellView {
  const unavailable: TargetMarketCellView = Object.freeze({
    status: "unavailable",
  });
  if (read === null || read.outcome !== "loaded") return () => unavailable;
  const cells = new Map<string, TargetMarketCellView>(
    read.companies.map((target) => [
      target.targetCompanyId,
      target.market === null
        ? Object.freeze({ status: "untracked" as const })
        : Object.freeze({
            marketCompanyId: target.market.marketCompanyId,
            status: "matched" as const,
            summary: toMarketSignalSummaryView(
              target.market,
              target.market.score,
            ),
          }),
    ]),
  );
  return (targetCompanyId) => cells.get(targetCompanyId) ?? unavailable;
}

/**
 * The answer for one company and team as the section shows it. A company that is not tracked cannot
 * be on a page that was found by its id, so it is no view: the section reads that as a failed read
 * and never as a score of zero.
 */
export function toMarketTeamOpennessView(
  openness: MarketOpennessForFunction,
): MarketTeamOpennessView | null {
  switch (openness.state) {
    case "untracked":
      return null;
    case "unscored":
      return Object.freeze({ state: "unscored" as const });
    case "stale":
      return Object.freeze({
        scoredOn: openness.scoredOn,
        state: "stale" as const,
      });
    case "current":
      return Object.freeze({
        companyScore: openness.companyScore,
        reasons: Object.freeze(
          openness.reasons.map((reason) =>
            Object.freeze({
              fadesOn: reason.fadesOn,
              kind: reason.kind,
              occurredOn: reason.occurredOn,
              scope: reason.scope,
              sentence: reason.sentence,
              signalId: reason.signalId,
              source: reason.source,
              strength: reason.strength,
              weight: reason.weight,
            }),
          ),
        ),
        score: openness.score,
        scoredOn: openness.scoredOn,
        state: "current" as const,
      });
  }
}
