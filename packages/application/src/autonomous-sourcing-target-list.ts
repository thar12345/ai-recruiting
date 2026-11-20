/**
 * PRO-639. A Role's target companies as the Member sees them: every company the
 * engine plans to search, in the order the cycle planner takes them, with the
 * group or groups that listed it, the reason it is there and how its last search
 * went. The order comes from the database, from the one helper the planner also
 * reads, so this read never sorts and the screen cannot disagree with the plan.
 */

import type { AutonomousSourcingTargetSourceGroup } from "@provena/domain";

import type {
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
} from "./autonomous-sourcing.ts";
import type {
  AutonomousSourcingTargetStatus,
  AutonomousSourcingTargetStatusReason,
} from "./autonomous-sourcing-cycle.ts";

export type AutonomousSourcingTargetListSearchStatus =
  "planned" | "dispatched" | "persisted" | "failed" | "ambiguous" | "not_sent";

/** One group that listed the company, and the words that say why. */
export type AutonomousSourcingTargetListSource = Readonly<{
  group: AutonomousSourcingTargetSourceGroup;
  reason: string;
  lastSeenAt: Date;
}>;

/** The company's newest search, from the newest cycle that searched it. */
export type AutonomousSourcingTargetListLastSearch = Readonly<{
  status: AutonomousSourcingTargetListSearchStatus;
  profilesFound: number;
  /** Null while the search is planned or dispatched. */
  settledAt: Date | null;
  cycleNumber: number;
}>;

export type AutonomousSourcingTargetListCompany = Readonly<{
  targetCompanyId: string;
  /** From 1, without a gap. */
  position: number;
  name: string;
  domain: string | null;
  /** True once the provider has confirmed the company. */
  identified: boolean;
  status: AutonomousSourcingTargetStatus;
  statusReason: AutonomousSourcingTargetStatusReason | null;
  excluded: boolean;
  pinned: boolean;
  /** The version a later edit of this company compares and sets. */
  lockVersion: number;
  /** Best group first; empty only for a company no group has recorded. */
  sources: readonly AutonomousSourcingTargetListSource[];
  lastSearch: AutonomousSourcingTargetListLastSearch | null;
}>;

export type AutonomousSourcingTargetListView = Readonly<{
  enabled: boolean;
  pauseReason: AutonomousSourcingPauseReason | null;
  /** The Role's latest cycle, or null when it has never run one. */
  cycleNumber: number | null;
  companies: readonly AutonomousSourcingTargetListCompany[];
  /** True when more companies qualified than the list holds. */
  truncated: boolean;
}>;

export type LoadAutonomousSourcingTargetListPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingTargetListView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export interface AutonomousSourcingTargetListPort {
  loadAutonomousSourcingTargetList: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingTargetListPortResult>;
}

export async function loadAutonomousSourcingTargetList(
  port: Pick<
    AutonomousSourcingTargetListPort,
    "loadAutonomousSourcingTargetList"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingTargetList(actor, roleId);
}
