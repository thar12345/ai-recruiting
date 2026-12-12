import type {
  AutonomousSourcingAdvanceState,
  AutonomousSourcingPauseReason,
  AutonomousSourcingRunNowBlocker,
  AutonomousSourcingStopReason,
} from "@provena/application";
import type { AutonomousSourcingPersonaMode } from "@provena/domain";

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

/**
 * What the engine is doing for the Role: why it paused, what it waits for, and why
 * Run next cycle now is refused. Serialisable, for client components.
 */
export type AutonomousSourcingAdvanceView = Readonly<{
  /** The Role's lock version, which Resume compares against. */
  lockVersion: number;
  pauseReason: AutonomousSourcingPauseReason | null;
  /** True for a queue_full or low_approval pause, which Resume can lift. */
  overridable: boolean;
  state: AutonomousSourcingAdvanceState;
  undecidedTotal: number;
  queueLimit: number;
  /** The newest ended cycle since the switch, with the results a Member can still decide. */
  latestCycle: Readonly<{
    cycleNumber: number;
    decided: number;
    requiredPercent: number;
    /** Decided plus still waiting. */
    shown: number;
  }> | null;
  /** Null before the first cycle since the switch, which needs no decisions. */
  decisionsSinceCycle: number | null;
  decisionBatchMin: number;
  /** Why Run next cycle now is disabled; null when it can run. */
  runNowBlocker: AutonomousSourcingRunNowBlocker | null;
  /** The first instant of the next UTC month, as an ISO timestamp. */
  monthResetsAt: string;
  /** The instant the next approval week begins, as an ISO timestamp: when the weekly target hold lifts. */
  weekResetsAt: string;
  /** The IANA time zone the approval week runs on, so the page says the Monday in the zone it is counted in. */
  weekTimeZone: string;
}>;

/** What the Role page shows. Serialisable, for client components. */
export type AutonomousSourcingRoleView = Readonly<{
  roleId: string;
  roleTitle: string;
  companyName: string;
  enabled: boolean;
  /** A Role in `role_personas` runs on the new sourcing and shows a link to it in place of the cycle controls. */
  personaMode: AutonomousSourcingPersonaMode;
  advance: AutonomousSourcingAdvanceView;
  cycle: AutonomousSourcingCycleView | null;
  spend: Readonly<{ monthUsd: number; monthlyCapUsd: number }>;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with no companies. */
export type AutonomousSourcingRoleState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingRoleView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
