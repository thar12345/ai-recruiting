/**
 * PRO-641. The companies a Role's engine never searches: the client's own, written
 * when the engine is switched on, and any company a Member excludes, from a listed
 * row or by typing a name and an optional website. The database reads the list at
 * every point money is first spent, so a company that matches an active exclusion is
 * never looked up, planned, searched or judged, and its undecided candidates leave
 * the review queue. Excluding is not removing: the Member's removal of a listed
 * company (`removeAutonomousSourcingTarget`) is a separate flag this list never
 * writes. Lifting an exclusion lets the company back in at the next cycle.
 */

import type {
  AutonomousSourcingExclusionKind,
  AutonomousSourcingExclusionOrigin,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

export type AutonomousSourcingExclusion = Readonly<{
  exclusionId: string;
  kind: AutonomousSourcingExclusionKind;
  origin: AutonomousSourcingExclusionOrigin;
  displayName: string;
  /** The excluded host, which covers its subdomains; null when none was given. */
  domain: string | null;
  /** The Member's reason; null when none was given. */
  note: string | null;
  createdAt: Date;
  /** Who added it. Null for the client company's own exclusion. */
  createdByName: string | null;
  /** The version a later lift of this exclusion compares and sets. */
  lockVersion: number;
  /** False only for the client company's own exclusion. */
  liftable: boolean;
  /** How many companies on the Companies screen it covers. */
  matchedCount: number;
}>;

/** The first active exclusion that covers one listed company. */
export type AutonomousSourcingExclusionMatch = Readonly<{
  targetCompanyId: string;
  exclusionId: string;
}>;

export type AutonomousSourcingExclusionsView = Readonly<{
  /** The client company's own first, then the newest. */
  exclusions: readonly AutonomousSourcingExclusion[];
  matches: readonly AutonomousSourcingExclusionMatch[];
  /** True when more exclusions are active than the list holds. */
  truncated: boolean;
}>;

export type LoadAutonomousSourcingExclusionsPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingExclusionsView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

/** What a Member excludes: a company the screen lists, or a typed name. */
export type AutonomousSourcingExclusionSubject =
  | Readonly<{ source: "listed"; targetCompanyId: string }>
  | Readonly<{
      source: "typed";
      displayName: string;
      /** A bare host as `companyDomainKey` writes it, or null. */
      domain: string | null;
    }>;

export type AddAutonomousSourcingExclusionCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    subject: AutonomousSourcingExclusionSubject;
    /** The Member's reason, or null. */
    note: string | null;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type AddAutonomousSourcingExclusionOutcome =
  | "excluded"
  | "replayed"
  | "already_excluded"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "not_found"
  | "name_invalid"
  | "idempotency_conflict";

/**
 * The exclusion and its effect. The ids and counts are null when the outcome was
 * decided before the exclusion existed. `matchedCount` is the listed companies the
 * new exclusion covers; `cancelledSearchCount` the planned searches it settled as
 * not sent (paid work is left alone).
 */
export type AddAutonomousSourcingExclusionResult = Readonly<{
  outcome: AddAutonomousSourcingExclusionOutcome;
  exclusionId: string | null;
  lockVersion: bigint | null;
  matchedCount: number | null;
  cancelledSearchCount: number | null;
  wasReplayed: boolean;
}>;

export type LiftAutonomousSourcingExclusionCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    exclusionId: string;
    /** The lock version the Member's page showed for the exclusion. */
    expectedLockVersion: bigint;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type LiftAutonomousSourcingExclusionOutcome =
  | "lifted"
  | "unchanged"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "not_found"
  | "exclusion_locked"
  | "state_conflict"
  | "idempotency_conflict";

export type LiftAutonomousSourcingExclusionResult = Readonly<{
  outcome: LiftAutonomousSourcingExclusionOutcome;
  /** Null when the outcome was decided before the exclusion was read. */
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingExclusionPort {
  loadAutonomousSourcingExclusions: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingExclusionsPortResult>;
  /**
   * Excludes a company. In the Role's open cycle it settles the company's pending
   * personas as not reached and its planned searches as not sent; a search already
   * dispatched has been paid for and is left alone. A company or a name that is
   * already excluded answers `already_excluded`.
   */
  addAutonomousSourcingExclusion: (
    command: AddAutonomousSourcingExclusionCommand,
  ) => Promise<AddAutonomousSourcingExclusionResult>;
  /**
   * Stops excluding a company; the next cycle can plan it. The client company's own
   * exclusion cannot be lifted and answers `exclusion_locked`.
   */
  liftAutonomousSourcingExclusion: (
    command: LiftAutonomousSourcingExclusionCommand,
  ) => Promise<LiftAutonomousSourcingExclusionResult>;
}

export async function loadAutonomousSourcingExclusions(
  port: Pick<
    AutonomousSourcingExclusionPort,
    "loadAutonomousSourcingExclusions"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingExclusions(actor, roleId);
}

export async function addAutonomousSourcingExclusion(
  port: Pick<AutonomousSourcingExclusionPort, "addAutonomousSourcingExclusion">,
  command: AddAutonomousSourcingExclusionCommand,
) {
  return port.addAutonomousSourcingExclusion(command);
}

export async function liftAutonomousSourcingExclusion(
  port: Pick<
    AutonomousSourcingExclusionPort,
    "liftAutonomousSourcingExclusion"
  >,
  command: LiftAutonomousSourcingExclusionCommand,
) {
  return port.liftAutonomousSourcingExclusion(command);
}
