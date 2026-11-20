import type {
  AutonomousSourcingStartBlocker,
  AutonomousSourcingStopReason,
  AutonomousSourcingTargetStatusReason,
} from "@provena/application";

/** How the Role's latest cycle reads; a stop reason qualifies a finished one. */
export type AutonomousSourcingCycleStateKey =
  | "queued"
  | "planning"
  | "searching"
  | "judging"
  | "working"
  | "completed"
  | "failed";

export type AutonomousSourcingCycleView = Readonly<{
  cycleNumber: number;
  stateKey: AutonomousSourcingCycleStateKey;
  /** True while the worker still has work to do, so the page keeps refreshing. */
  active: boolean;
  stopReason: AutonomousSourcingStopReason | null;
  costUsd: number;
}>;

export type AutonomousSourcingCompanyView = Readonly<{
  targetCompanyId: string;
  /** The Role Brain text the company came from. */
  sourceText: string;
}>;

export type AutonomousSourcingIdentifiedCompanyView =
  AutonomousSourcingCompanyView &
    Readonly<{ name: string; domain: string | null }>;

export type AutonomousSourcingUnidentifiedCompanyView =
  AutonomousSourcingCompanyView &
    Readonly<{ reason: AutonomousSourcingTargetStatusReason | null }>;

export type AutonomousSourcingCompaniesView = Readonly<{
  identified: readonly AutonomousSourcingIdentifiedCompanyView[];
  unidentified: readonly AutonomousSourcingUnidentifiedCompanyView[];
  pending: readonly AutonomousSourcingCompanyView[];
  /** True when more companies qualified than the page lists. */
  truncated: boolean;
}>;

/** What the Role page shows. Serialisable, for client components. */
export type AutonomousSourcingRoleView = Readonly<{
  roleId: string;
  roleTitle: string;
  companyName: string;
  enabled: boolean;
  /** Why Start cycle is disabled; null when a cycle can start. */
  startBlocker: AutonomousSourcingStartBlocker | null;
  cycle: AutonomousSourcingCycleView | null;
  spend: Readonly<{ monthUsd: number; monthlyCapUsd: number }>;
  companies: AutonomousSourcingCompaniesView;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with no companies. */
export type AutonomousSourcingRoleState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingRoleView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
