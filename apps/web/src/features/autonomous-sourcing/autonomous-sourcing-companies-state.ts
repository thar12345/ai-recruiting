import type { AutonomousSourcingTargetStatusReason } from "@provena/application";
import type { AutonomousSourcingTargetSourceGroup } from "@provena/domain";

/**
 * How a company reads in the list. The first that applies wins: a company a
 * Member removed, then one the provider could not identify, then one still
 * waiting for its lookup, then what its newest search did.
 */
export type AutonomousSourcingCompanyStatusKey =
  | "removed"
  | "notIdentified"
  | "awaitingLookup"
  | "notSearched"
  | "searching"
  | "searched"
  | "searchFailed";

export type AutonomousSourcingCompanyStatusView = Readonly<{
  key: AutonomousSourcingCompanyStatusKey;
  /** Why the provider could not identify the company; set for `notIdentified` only. */
  reason: AutonomousSourcingTargetStatusReason | null;
  /** The cycle of the newest search; set for `searching`, `searched` and `searchFailed`. */
  cycleNumber: number | null;
  /** Set for `searched` only. */
  profilesFound: number | null;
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
  /** A Member removed it: it stays listed, last, and can be restored. */
  removed: boolean;
  /** Best group first; empty only for a company no group has recorded. */
  sources: readonly AutonomousSourcingCompanySourceView[];
  status: AutonomousSourcingCompanyStatusView;
}>;

/** Why the page has no companies to list. Autonomous sourcing being off wins. */
export type AutonomousSourcingCompaniesEmptyKey =
  "off" | "none" | "noCompanies";

/** What the Companies page shows. Serialisable, for client components. */
export type AutonomousSourcingCompaniesView = Readonly<{
  enabled: boolean;
  /** Null when the Role has never run a cycle. */
  cycleNumber: number | null;
  /** Null when there are companies to list. */
  emptyKey: AutonomousSourcingCompaniesEmptyKey | null;
  companies: readonly AutonomousSourcingListedCompanyView[];
  /** True when more companies qualified than the page lists. */
  truncated: boolean;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with an empty key. */
export type AutonomousSourcingCompaniesState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingCompaniesView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
