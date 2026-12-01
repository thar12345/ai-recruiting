/**
 * PRO-658. What the Beta screens show of the market: a company's live signals, the score they
 * add up to and the day it was worked out, the signals that changed today, and the day a
 * company was listed. Every read comes from the projection the signals apply door wrote and
 * from the change log; nothing here, in the database doors or on a screen works out whether a
 * signal is live. A score that is not current is a state and never a number, so a screen cannot
 * draw a figure that no longer counts. Days are UTC calendar days kept as `YYYY-MM-DD` text, so
 * no time zone can move them.
 *
 * A Member can set, change or clear the day a company was listed. It is the only write of
 * these screens. The company's score follows at the next daily evaluation, not at once.
 */

import type {
  MarketSignalChangeKind,
  MarketSignalChangeReason,
  MarketSignalFunctionKey,
  MarketSignalKind,
  MarketSignalOrigin,
  MarketSignalStrength,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

/** A calendar day in UTC as `YYYY-MM-DD`. */
export type MarketSignalDay = string;

export type MarketScoreState = "current" | "stale" | "unscored";

/**
 * `current`: the score still counts and is a number from 0 up, with the day it was scored.
 * `stale`: it no longer counts, so there is no number, and the day says how old the signals
 * listed beside it are. `unscored`: the company was never scored.
 */
export type MarketScoreView = Readonly<{
  state: MarketScoreState;
  opennessScore: number | null;
  scoredOn: MarketSignalDay | null;
}>;

/**
 * One live signal as a screen draws it. A news signal has a page and a publisher; a data rule neither. A
 * signal that names a function is about that team and does not count in the company's score.
 */
export type MarketSignalView = Readonly<{
  signalId: string;
  kind: MarketSignalKind;
  functionKey: MarketSignalFunctionKey | null;
  strength: MarketSignalStrength;
  origin: MarketSignalOrigin;
  occurredOn: MarketSignalDay;
  sourceUrl: string | null;
  publisher: string | null;
}>;

/** Live signals, strongest first, cut at a limit with the true count beside them. */
export type MarketLiveSignals = Readonly<{
  liveSignalCount: number;
  signals: readonly MarketSignalView[];
  signalsTruncated: boolean;
}>;

/** A change in whether a signal is live: what happened, why, when and to which signal. */
export type MarketSignalChangeView = Readonly<{
  changeId: string;
  marketCompanyId: string;
  companyName: string;
  change: MarketSignalChangeKind;
  reason: MarketSignalChangeReason;
  changedOn: MarketSignalDay;
  signal: MarketSignalView;
}>;

export type MarketSignalsOverviewCompany = MarketLiveSignals &
  Readonly<{
    marketCompanyId: string;
    name: string;
    domain: string | null;
    score: MarketScoreView;
  }>;

export type MarketSignalsOverview = Readonly<{
  /** The UTC day the read was made on, from the database clock. */
  asOf: MarketSignalDay;
  trackedCount: number;
  dormantCount: number;
  latestScoredOn: MarketSignalDay | null;
  companiesTruncated: boolean;
  changesTruncated: boolean;
  /** Tracked companies: current scores first, best first, then the rest by name. */
  companies: readonly MarketSignalsOverviewCompany[];
  /** The changes of the UTC day, newest first. */
  changes: readonly MarketSignalChangeView[];
}>;

export type MarketCompanyListingOrigin = "news" | "member";

/** The listing day of a company, who decided it, and the lock version a change must name. */
export type MarketCompanyListing = Readonly<{
  listedOn: MarketSignalDay | null;
  origin: MarketCompanyListingOrigin | null;
  /** The page a news source reported the listing at. Only for the news origin. */
  sourceUrl: string | null;
  /**
   * The display name of the Member who set, changed or cleared it. Only for the Member origin, and
   * null there when that Member has no display name: the email is never given.
   */
  setByName: string | null;
  setAt: Date | null;
  /**
   * Whether a Member's edit is not yet in the score: no evaluation has stored a score since the
   * edit, and the daily evaluation would still pick the company up. False for a dormant company
   * scored zero, which it never reads.
   */
  refreshPending: boolean;
  lockVersion: bigint;
}>;

export type MarketCompanyTrackingStatus = "tracked" | "dormant";

export type MarketCompanySignals = MarketLiveSignals &
  Readonly<{
    marketCompanyId: string;
    name: string;
    domain: string | null;
    trackingStatus: MarketCompanyTrackingStatus;
    score: MarketScoreView;
    listing: MarketCompanyListing;
    /** The changes of the last 90 days, newest first. */
    changes: readonly MarketSignalChangeView[];
    changesTruncated: boolean;
  }>;

/** The market side of one target company of a Role. Null when no tracked market company matches it. */
export type TargetMarketView = MarketLiveSignals &
  Readonly<{
    marketCompanyId: string;
    trackingStatus: MarketCompanyTrackingStatus;
    score: MarketScoreView;
  }>;

export type TargetMarketSignals = Readonly<{
  targetCompanyId: string;
  market: TargetMarketView | null;
}>;

export type LoadMarketSignalsOverviewPortResult =
  | Readonly<{ outcome: "loaded"; overview: MarketSignalsOverview }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type LoadMarketCompanySignalsPortResult =
  | Readonly<{ outcome: "loaded"; company: MarketCompanySignals }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "not_found" }>;

export type LoadAutonomousSourcingTargetMarketSignalsPortResult =
  | Readonly<{
      outcome: "loaded";
      /** In the order the ids were asked in; an id of another Role is not answered. */
      companies: readonly TargetMarketSignals[];
    }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type SetMarketCompanyListedOnCommand = AutonomousSourcingActor &
  Readonly<{
    marketCompanyId: string;
    /** The day the company was listed, or null to say it is not listed. */
    listedOn: MarketSignalDay | null;
    expectedLockVersion: bigint;
    idempotencyKey: string;
    correlationId: string;
  }>;

/** The decision stored by `set`, `cleared` or `unchanged`, or its replay: always the Member origin. */
export type SetMarketCompanyListedOnDecided = Readonly<{
  outcome: "set" | "cleared" | "unchanged";
  listedOn: MarketSignalDay | null;
  listedOnOrigin: "member";
  lockVersion: bigint;
  wasReplayed: boolean;
}>;

/** A refusal that read the company: it names what the company holds now and nothing was written. */
export type SetMarketCompanyListedOnCurrent = Readonly<{
  outcome: "conflict" | "idempotency_conflict";
  listedOn: MarketSignalDay | null;
  listedOnOrigin: MarketCompanyListingOrigin | null;
  lockVersion: bigint;
  wasReplayed: false;
}>;

/** A refusal decided before the company was read. */
export type SetMarketCompanyListedOnBare = Readonly<{
  outcome: "not_found" | "invalid_request" | "actor_forbidden";
  wasReplayed: false;
}>;

export type SetMarketCompanyListedOnResult =
  | SetMarketCompanyListedOnDecided
  | SetMarketCompanyListedOnCurrent
  | SetMarketCompanyListedOnBare;

export type SetMarketCompanyListedOnOutcome =
  SetMarketCompanyListedOnResult["outcome"];

export interface MarketSignalScreensPort {
  /** Tracked companies with their live signals and score, and the changes of the UTC day. Writes nothing. */
  loadMarketSignalsOverview: (
    actor: AutonomousSourcingActor,
  ) => Promise<LoadMarketSignalsOverviewPortResult>;
  /** One company, tracked or dormant, with its signals, 90 days of changes and its listing day. Writes nothing. */
  loadMarketCompanySignals: (
    actor: AutonomousSourcingActor,
    marketCompanyId: string,
  ) => Promise<LoadMarketCompanySignalsPortResult>;
  /**
   * The market side of up to 200 distinct target companies of one Role, keyed by the ids the
   * page already holds. An empty list asks nothing. Writes nothing.
   */
  loadAutonomousSourcingTargetMarketSignals: (
    actor: AutonomousSourcingActor,
    roleId: string,
    targetCompanyIds: readonly string[],
  ) => Promise<LoadAutonomousSourcingTargetMarketSignalsPortResult>;
  /**
   * Sets, changes or clears a company's listing day, comparing the lock version the page
   * showed. Refused, with nothing written, for a day in the future or before 1900. The score
   * follows at the next daily evaluation.
   */
  setMarketCompanyListedOn: (
    command: SetMarketCompanyListedOnCommand,
  ) => Promise<SetMarketCompanyListedOnResult>;
}

export async function loadMarketSignalsOverview(
  port: Pick<MarketSignalScreensPort, "loadMarketSignalsOverview">,
  actor: AutonomousSourcingActor,
) {
  return port.loadMarketSignalsOverview(actor);
}

export async function loadMarketCompanySignals(
  port: Pick<MarketSignalScreensPort, "loadMarketCompanySignals">,
  actor: AutonomousSourcingActor,
  marketCompanyId: string,
) {
  return port.loadMarketCompanySignals(actor, marketCompanyId);
}

export async function loadAutonomousSourcingTargetMarketSignals(
  port: Pick<
    MarketSignalScreensPort,
    "loadAutonomousSourcingTargetMarketSignals"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
  targetCompanyIds: readonly string[],
) {
  return port.loadAutonomousSourcingTargetMarketSignals(
    actor,
    roleId,
    targetCompanyIds,
  );
}

export async function setMarketCompanyListedOn(
  port: Pick<MarketSignalScreensPort, "setMarketCompanyListedOn">,
  command: SetMarketCompanyListedOnCommand,
) {
  return port.setMarketCompanyListedOn(command);
}
