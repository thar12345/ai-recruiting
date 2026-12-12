import type {
  MarketCompanyListingOrigin,
  MarketCompanyTrackingStatus,
  MarketScoreState,
} from "@provena/application";
import type {
  MarketOpennessSentence,
  MarketSignalChangeKind,
  MarketSignalChangeReason,
  MarketSignalFunctionKey,
  MarketSignalKind,
  MarketSignalStrength,
} from "@provena/domain";

/** A calendar day in UTC as `YYYY-MM-DD`; formatted with the UTC zone, never the viewer's. */
export type MarketDayView = string;

/**
 * Where a signal came from, in the words the screen uses: the page and publisher of a news item, or
 * a rule over the company's own data, named by the history it reads.
 */
export type MarketSignalSourceDataBasis =
  | "funding_history"
  | "headcount_history"
  | "funding_rounds"
  | "team_headcount_history"
  | "open_jobs_history";

export type MarketSignalSourceView =
  | Readonly<{ type: "news"; publisher: string; url: string }>
  | Readonly<{ type: "data"; basis: MarketSignalSourceDataBasis }>;

export type MarketSignalItemView = Readonly<{
  signalId: string;
  kind: MarketSignalKind;
  /** The team the signal is about, null for a company-wide signal. A team signal is not in the score. */
  functionKey: MarketSignalFunctionKey | null;
  strength: MarketSignalStrength;
  occurredOn: MarketDayView;
  source: MarketSignalSourceView;
}>;

/**
 * A company's live signals with the score they add up to. `score` is a number only while it
 * counts (its state is current) and every live signal that makes it up is listed, so a number
 * never appears without its signals; every other case leaves it null and the state says why.
 */
export type MarketSignalSummaryView = Readonly<{
  score: number | null;
  scoreState: MarketScoreState;
  /** The day the score was worked out, null for a company never scored. */
  scoredOn: MarketDayView | null;
  liveSignalCount: number;
  signals: readonly MarketSignalItemView[];
  /** True when more live signals exist than the list shows. */
  signalsTruncated: boolean;
}>;

export type MarketSignalChangeItemView = Readonly<{
  changeId: string;
  marketCompanyId: string;
  companyName: string;
  change: MarketSignalChangeKind;
  reason: MarketSignalChangeReason;
  changedOn: MarketDayView;
  signal: MarketSignalItemView;
}>;

export type MarketOverviewCompanyView = Readonly<{
  marketCompanyId: string;
  name: string;
  domain: string | null;
  summary: MarketSignalSummaryView;
}>;

export type MarketSignalsOverviewView = Readonly<{
  asOf: MarketDayView;
  trackedCount: number;
  dormantCount: number;
  latestScoredOn: MarketDayView | null;
  companiesTruncated: boolean;
  changesTruncated: boolean;
  companies: readonly MarketOverviewCompanyView[];
  changes: readonly MarketSignalChangeItemView[];
}>;

/** Who decided the listing day, in the three ways a company reads: nobody, a news source, a Member. */
export type MarketListingView = Readonly<{
  listedOn: MarketDayView | null;
  origin: MarketCompanyListingOrigin | null;
  /** The host of the news page, shown as the link text. */
  publisher: string | null;
  sourceUrl: string | null;
  /** The Member's display name; null when that Member has none, and never an email. */
  setByName: string | null;
  /** When the Member decided, as an ISO 8601 time. */
  setAt: string | null;
  /** Decimal text of the lock version the next change names; a client cannot hold a bigint. */
  lockVersion: string;
  /**
   * True while a Member's decision is not yet in the score, as the database reports it: no
   * evaluation has stored a score since the decision, and the daily evaluation would still pick
   * the company up. The next daily evaluation clears it.
   */
  refreshPending: boolean;
}>;

export type MarketCompanyView = Readonly<{
  marketCompanyId: string;
  name: string;
  domain: string | null;
  trackingStatus: MarketCompanyTrackingStatus;
  summary: MarketSignalSummaryView;
  listing: MarketListingView;
  changes: readonly MarketSignalChangeItemView[];
  changesTruncated: boolean;
  /** Today's UTC day, the latest a listing day can be. */
  todayUtc: MarketDayView;
}>;

/**
 * What a Role's target company shows of the market: the read failed, no market company matches
 * it, or a market company with its summary. A dormant company is matched like any other, and its
 * summary is what the read answered for it.
 */
export type TargetMarketCellView =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "untracked" }>
  | Readonly<{
      status: "matched";
      marketCompanyId: string;
      summary: MarketSignalSummaryView;
    }>;

export type MarketSignalsOverviewState =
  | Readonly<{ status: "ready"; view: MarketSignalsOverviewView }>
  | Readonly<{ status: "unavailable" }>;

export type MarketCompanyState =
  | Readonly<{ status: "ready"; view: MarketCompanyView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/** One live signal that counts for a role on the chosen team, with what it adds and until when. */
export type MarketTeamOpennessReasonView = Readonly<{
  signalId: string;
  kind: MarketSignalKind;
  strength: MarketSignalStrength;
  /** What the signal adds to the role's score. */
  weight: number;
  occurredOn: MarketDayView;
  /** The first day the signal stops counting, null for a data signal, which counts while it is true. */
  fadesOn: MarketDayView | null;
  scope: "company" | "team";
  /** The sentence as a template key and values, null when the stored figures give none. */
  sentence: MarketOpennessSentence | null;
  /** The page and publisher of a news signal. */
  source: Readonly<{ publisher: string; url: string }> | null;
}>;

/**
 * How open the company is for a role on the chosen team. A number exists only for a current score,
 * beside the reasons that make it up; a stale or unscored company has none, only the state.
 */
export type MarketTeamOpennessView =
  | Readonly<{
      state: "current";
      score: number;
      companyScore: number;
      scoredOn: MarketDayView;
      reasons: readonly MarketTeamOpennessReasonView[];
    }>
  | Readonly<{ state: "stale"; scoredOn: MarketDayView }>
  | Readonly<{ state: "unscored" }>;

/** What the section under the signals shows: no team chosen yet, the read failed, or the answer. */
export type MarketTeamOpennessState =
  | Readonly<{ status: "not_chosen" }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "ready"; view: MarketTeamOpennessView }>;
