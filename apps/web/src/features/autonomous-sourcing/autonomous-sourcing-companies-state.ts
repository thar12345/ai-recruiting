import type {
  AutonomousSourcingTargetListRefreshBlocker,
  AutonomousSourcingTargetStatusReason,
} from "@provena/application";
import type {
  AutonomousSourcingTargetListBuildCycleStartOutcome,
  AutonomousSourcingTargetListBuildErrorCode,
  AutonomousSourcingTargetSourceGroup,
} from "@provena/domain";

import type { TargetMarketCellView } from "@/features/market-signals/market-signals-state";

import type {
  AutonomousSourcingCompanyExclusionView,
  AutonomousSourcingExclusionSectionView,
} from "./autonomous-sourcing-exclusions-state";

/**
 * How a company reads in the list. The first that applies wins: a company a
 * Member removed, then one an exclusion covers, then one the engine dropped (the
 * Members approved too few of its people, rejected them as too strong, or the
 * company is stronger than the client), then one held until its size is known,
 * then one the provider could not identify, then one still waiting for its lookup,
 * then what its newest search did.
 */
export type AutonomousSourcingCompanyStatusKey =
  | "removed"
  | "excludedByRule"
  | "droppedLowApproval"
  | "droppedTooStrong"
  | "droppedAboveClient"
  | "droppedStageUnknown"
  | "notIdentified"
  | "awaitingLookup"
  | "notSearched"
  | "searching"
  | "searched"
  | "searchFailed";

/** The reasons a company is not identified: the ones the lookup and the merge write. */
export type AutonomousSourcingCompanyNotIdentifiedReason = Exclude<
  AutonomousSourcingTargetStatusReason,
  | "low_approval"
  | "too_strong_rejects"
  | "above_client"
  | "above_client_growth_unknown"
  | "above_client_by_funding"
  | "stage_unknown"
>;

/** How a company is stronger than the client, which decides the sentence that says why. */
export type AutonomousSourcingCompanyAboveReason = Extract<
  AutonomousSourcingTargetStatusReason,
  "above_client" | "above_client_growth_unknown" | "above_client_by_funding"
>;

export type AutonomousSourcingCompanyStatusView = Readonly<{
  key: AutonomousSourcingCompanyStatusKey;
  /** Why the provider could not identify the company; set for `notIdentified` only. */
  reason: AutonomousSourcingCompanyNotIdentifiedReason | null;
  /** How the company is stronger than the client; set for `droppedAboveClient` only. */
  aboveReason: AutonomousSourcingCompanyAboveReason | null;
  /** The cycle of the newest search; set for `searching`, `searched` and `searchFailed`. */
  cycleNumber: number | null;
  /** Set for `searched` only. */
  profilesFound: number | null;
}>;

/**
 * What is known of a company's size and funding, as the sentences word it. Every
 * figure may be missing.
 */
export type AutonomousSourcingStageFiguresView = Readonly<{
  headcount: number | null;
  /** Twelve-month headcount growth as a ratio: 180% is 1.8. */
  growthRatio: number | null;
  /** A round token such as `series_b`. */
  round: string | null;
  fundingUsd: number | null;
}>;

/** The client the Role hires for, and what is known of its size and funding. */
export type AutonomousSourcingCompaniesClientView = Readonly<{
  name: string;
  /** Null while the client's stage is unknown, which also stops every cycle. */
  stage: AutonomousSourcingStageFiguresView | null;
}>;

/**
 * What the Members' decisions say about a company: how many of the results its
 * searches found they decided, and how many they approved. The reject sample is
 * not counted.
 */
export type AutonomousSourcingCompanyApprovalView = Readonly<{
  decidedCount: number;
  approvedCount: number;
  /**
   * A Member pinned the company, so it is searched although its approval is below
   * the bar that drops a company that is not pinned.
   */
  pinnedBelowBar: boolean;
}>;

/** The bar below which the engine drops a company that is not pinned. */
export type AutonomousSourcingCompaniesApprovalRuleView = Readonly<{
  /** The fewest decisions before a company can be dropped. */
  minDecisions: number;
  /** A company is dropped when under this share of its decisions are approvals. */
  maxApprovalPercent: number;
}>;

/** One group that listed the company, and the words that say why. */
export type AutonomousSourcingCompanySourceView = Readonly<{
  group: AutonomousSourcingTargetSourceGroup;
  reason: string;
}>;

export type AutonomousSourcingListedCompanyView = Readonly<{
  targetCompanyId: string;
  /** The version a later edit of the company compares and sets. */
  lockVersion: number;
  /** From 1, in the order the cycle planner takes the companies. */
  position: number;
  name: string;
  domain: string | null;
  pinned: boolean;
  approval: AutonomousSourcingCompanyApprovalView;
  /** What is known of its size and funding; null when nothing is. */
  stage: AutonomousSourcingStageFiguresView | null;
  /**
   * A Member pinned a company the stage rule finds stronger than the client, so it is
   * searched anyway, and the row says so.
   */
  pinnedAboveClient: boolean;
  /** A Member removed it: it stays listed, last, and can be restored. */
  removed: boolean;
  /**
   * An exclusion on the Role's list covers it: it stays listed, last, and is never
   * looked up, planned or searched. Separate from `removed`, which Restore undoes.
   */
  excludedBy: AutonomousSourcingCompanyExclusionView | null;
  /** Best group first; empty only for a company no group has recorded. */
  sources: readonly AutonomousSourcingCompanySourceView[];
  /**
   * A Member added it by name and website, so its status words the Exa check that
   * confirms it instead of the lookup a Role Brain item gets.
   */
  addedByMember: boolean;
  status: AutonomousSourcingCompanyStatusView;
  /**
   * What the market shows of the company: its live signals with the score beside them, that no
   * tracked market company matches it, or that the read failed. Read apart from the list.
   */
  market: TargetMarketCellView;
}>;

/**
 * What became of a company a Member added, in the words the dialog says, from the
 * row the refreshed list holds for it. `pending` is also the answer before the
 * list has the row.
 */
export type AutonomousSourcingAddedCompanyOutcomeKey =
  | "pending"
  | "confirmed"
  | "notFound"
  | "uncertain"
  | "ambiguous"
  | "couldntCheck"
  | "refused"
  | "duplicate"
  | "removed"
  | "excluded"
  | "aboveClient";

/**
 * How the Role's latest build of the list reads. A build that is queued,
 * researching or confirming is `running`; one that ended is `built` or `failed`.
 */
export type AutonomousSourcingTargetListBuildKey =
  "running" | "built" | "failed";

/** What the latest build did with the names the agent proposed, as counts. */
export type AutonomousSourcingTargetListBuildCountsView = Readonly<{
  added: number;
  /** Companies that were already listed, so only a reason was added. */
  merged: number;
  /** Names Exa did not confirm, or whose answer is unknown. */
  notConfirmed: number;
  /** Names the build ended before it could check. */
  notChecked: number;
  /** Companies the agent had excluded, which were not listed. */
  excluded: number;
}>;

export type AutonomousSourcingTargetListBuildSummaryView = Readonly<{
  key: AutonomousSourcingTargetListBuildKey;
  /** When the build was asked for, as an ISO 8601 time. */
  requestedAt: string;
  /** When it ended, as an ISO 8601 time; null while it runs. */
  completedAt: string | null;
  /** Set for `failed` only. */
  errorCode: AutonomousSourcingTargetListBuildErrorCode | null;
  /** What the first cycle did when the build ended; null when it was not asked to. */
  cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
  counts: AutonomousSourcingTargetListBuildCountsView;
}>;

/**
 * The build panel above the list. A failed read is `unavailable`, shown as an
 * alert beside the list, never as a missing build and never as a hidden list.
 */
export type AutonomousSourcingTargetListBuildPanelView =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "loaded";
      /** Null when the Role has never had a build. */
      build: AutonomousSourcingTargetListBuildSummaryView | null;
      refresh: Readonly<{
        allowed: boolean;
        blocker: AutonomousSourcingTargetListRefreshBlocker | null;
      }>;
    }>;

/**
 * Why the page has no companies to list. Autonomous sourcing being off wins, then
 * a build in progress, then a failed one.
 */
export type AutonomousSourcingCompaniesEmptyKey =
  "off" | "building" | "buildFailed" | "none" | "noCompanies";

/** What the Companies page shows. Serialisable, for client components. */
export type AutonomousSourcingCompaniesView = Readonly<{
  enabled: boolean;
  /** Null when the Role has never run a cycle. */
  cycleNumber: number | null;
  /** The client the Role hires for: every company is judged against it. */
  client: AutonomousSourcingCompaniesClientView;
  /** Null when there are companies to list. */
  emptyKey: AutonomousSourcingCompaniesEmptyKey | null;
  companies: readonly AutonomousSourcingListedCompanyView[];
  /** What drops a company the Members keep rejecting, as the policy sets it. */
  approvalRule: AutonomousSourcingCompaniesApprovalRuleView;
  /** True when more companies qualified than the page lists. */
  truncated: boolean;
  /** The Role's exclusion list, shown whether or not any company is listed. */
  exclusions: AutonomousSourcingExclusionSectionView;
  /** The latest build of the list and the Refresh button's state. */
  buildPanel: AutonomousSourcingTargetListBuildPanelView;
  /**
   * False when the market read failed, so the page says once that signals could not be loaded
   * and each company draws none. The list is shown whole either way.
   */
  marketAvailable: boolean;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with an empty key. */
export type AutonomousSourcingCompaniesState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingCompaniesView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
