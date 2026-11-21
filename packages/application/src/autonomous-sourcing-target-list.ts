/**
 * PRO-639, PRO-640. A Role's target companies as the Member sees them: every
 * company the engine plans to search, in the order the cycle planner takes them,
 * with the group or groups that listed it, the reason it is there and how its last
 * search went. The order comes from the database, from the one helper the planner
 * also reads, so this read never sorts and the screen cannot disagree with the
 * plan. A Member can pin a company to the top, unpin it, remove it and restore it;
 * each edit compares the lock version the page showed, so a second Member who
 * edited the same company is told the list changed. A Member can also add a company
 * by name and website; the engine confirms it in the background before it is ever
 * searched.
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

type AutonomousSourcingTargetEditCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    targetCompanyId: string;
    /** The lock version the Member's page showed for the company. */
    expectedLockVersion: bigint;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type SetAutonomousSourcingTargetPinCommand =
  AutonomousSourcingTargetEditCommand & Readonly<{ pinned: boolean }>;
export type RemoveAutonomousSourcingTargetCommand =
  AutonomousSourcingTargetEditCommand;
export type RestoreAutonomousSourcingTargetCommand =
  AutonomousSourcingTargetEditCommand;

/** What every edit can answer besides the change it made. */
type AutonomousSourcingTargetEditRefusal =
  | "unchanged"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "not_found"
  | "state_conflict"
  | "idempotency_conflict";

export type SetAutonomousSourcingTargetPinOutcome =
  | "pinned"
  | "unpinned"
  | "target_removed"
  | AutonomousSourcingTargetEditRefusal;
export type RemoveAutonomousSourcingTargetOutcome =
  "removed" | AutonomousSourcingTargetEditRefusal;
export type RestoreAutonomousSourcingTargetOutcome =
  "restored" | AutonomousSourcingTargetEditRefusal;

/**
 * The company as the database holds it after the edit, or as it already was for a
 * refusal that read it. Every field is null when the outcome was decided before
 * the company was read: `actor_forbidden`, `invalid_request` and `not_found`.
 */
type AutonomousSourcingTargetEditState = Readonly<{
  pinned: boolean | null;
  removed: boolean | null;
  lockVersion: bigint | null;
  /** The planned searches a removal settled as not sent; 0 for any other edit. */
  cancelledSearchCount: number | null;
  wasReplayed: boolean;
}>;

export type SetAutonomousSourcingTargetPinResult =
  AutonomousSourcingTargetEditState &
    Readonly<{ outcome: SetAutonomousSourcingTargetPinOutcome }>;
export type RemoveAutonomousSourcingTargetResult =
  AutonomousSourcingTargetEditState &
    Readonly<{ outcome: RemoveAutonomousSourcingTargetOutcome }>;
export type RestoreAutonomousSourcingTargetResult =
  AutonomousSourcingTargetEditState &
    Readonly<{ outcome: RestoreAutonomousSourcingTargetOutcome }>;

export type AddAutonomousSourcingTargetCompanyCommand =
  AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      /** The company's name as the Member typed it, 2 to 300 characters of text. */
      name: string;
      /** The bare host of the company's website, or null when the Member gave none. */
      domain: string | null;
      idempotencyKey: string;
      correlationId: string;
    }>;

export type AddAutonomousSourcingTargetCompanyOutcome =
  | "requested"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "role_inactive"
  | "company_excluded"
  | "target_removed"
  | "already_listed"
  | "monthly_cap_reached"
  | "idempotency_conflict";

/**
 * `targetCompanyId`, `jobRunId` and `outboxEventId` are set for `requested` and
 * `replayed`; `existingTargetCompanyId` names the listed company that
 * `already_listed` and `target_removed` found. Every other field is null.
 */
export type AddAutonomousSourcingTargetCompanyResult = Readonly<{
  outcome: AddAutonomousSourcingTargetCompanyOutcome;
  targetCompanyId: string | null;
  jobRunId: string | null;
  outboxEventId: string | null;
  existingTargetCompanyId: string | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingTargetListPort {
  loadAutonomousSourcingTargetList: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingTargetListPortResult>;
  /**
   * Pins a company to the top of its Role's list, or unpins it. Pins are ordered
   * by when they were made, oldest first. A removed company cannot be pinned. A
   * request for the state the company already has answers `unchanged` and writes
   * nothing.
   */
  setAutonomousSourcingTargetPin: (
    command: SetAutonomousSourcingTargetPinCommand,
  ) => Promise<SetAutonomousSourcingTargetPinResult>;
  /**
   * Removes a company: the engine never looks it up, plans it or searches it, and
   * never adds it back. A search planned for it that has not been sent is settled
   * as not sent; one already paid for is left alone. The company stays listed, last.
   */
  removeAutonomousSourcingTarget: (
    command: RemoveAutonomousSourcingTargetCommand,
  ) => Promise<RemoveAutonomousSourcingTargetResult>;
  /** Brings a removed company back, unpinned. The next cycle can plan it. */
  restoreAutonomousSourcingTarget: (
    command: RestoreAutonomousSourcingTargetCommand,
  ) => Promise<RestoreAutonomousSourcingTargetResult>;
  /**
   * Adds a company by name and an optional website. It is written as pending, with
   * the background check that confirms it with Exa, in one transaction, and it is
   * not searched until the check confirms it. Refused, with nothing written, when
   * the Role or its Company is inactive, an exclusion covers the company, it is
   * already listed or a Member removed it, or one more lookup would pass the
   * Role's monthly cap.
   */
  addAutonomousSourcingTargetCompany: (
    command: AddAutonomousSourcingTargetCompanyCommand,
  ) => Promise<AddAutonomousSourcingTargetCompanyResult>;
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

export async function setAutonomousSourcingTargetPin(
  port: Pick<
    AutonomousSourcingTargetListPort,
    "setAutonomousSourcingTargetPin"
  >,
  command: SetAutonomousSourcingTargetPinCommand,
) {
  return port.setAutonomousSourcingTargetPin(command);
}

export async function removeAutonomousSourcingTarget(
  port: Pick<
    AutonomousSourcingTargetListPort,
    "removeAutonomousSourcingTarget"
  >,
  command: RemoveAutonomousSourcingTargetCommand,
) {
  return port.removeAutonomousSourcingTarget(command);
}

export async function restoreAutonomousSourcingTarget(
  port: Pick<
    AutonomousSourcingTargetListPort,
    "restoreAutonomousSourcingTarget"
  >,
  command: RestoreAutonomousSourcingTargetCommand,
) {
  return port.restoreAutonomousSourcingTarget(command);
}

export async function addAutonomousSourcingTargetCompany(
  port: Pick<
    AutonomousSourcingTargetListPort,
    "addAutonomousSourcingTargetCompany"
  >,
  command: AddAutonomousSourcingTargetCompanyCommand,
) {
  return port.addAutonomousSourcingTargetCompany(command);
}
