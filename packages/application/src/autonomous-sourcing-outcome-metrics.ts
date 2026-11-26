/**
 * PRO-661. What an approved candidate cost, and what became of the approved candidates, for
 * one Role or every Role with a cycle in the window: the engine's cost per approved candidate
 * beside the cost of chat-driven sourcing on the same Roles, each with the number of costs
 * whose amount is unknown, and for each candidacy origin how many approved candidates were
 * contacted, replied and were interested.
 *
 * The read is computed in PostgreSQL from the stored rows as of a time and over a window, so a
 * figure always agrees with the rows behind it. It returns counts, micro-dollar amounts, Role
 * identifiers and closed codes only: never a person, a candidacy, a conversation, a reply, a
 * run, a turn, a result or a decision, and never a name, a note or a message. The domain
 * package holds the minimum sample a rate needs and how a cost per approved candidate is shown,
 * which the page applies; this module checks the question before the port is reached.
 */

import {
  autonomousSourcingReviewMetricsWindows,
  type AutonomousSourcingChatComparability,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingOutcomeCounts,
  type CandidacyOrigin,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

export type AutonomousSourcingOutcomeMetricsQuery = Readonly<{
  /** One Role, or null for every Role with a cycle in the window. */
  roleId: string | null;
  /** The time the figures are as of: an approval, a send or a reply after it is not counted. */
  asOf: Date;
  /** Cycles and runs made within this many days before the as-of time, or null for all of them. */
  windowDays: 30 | 90 | 365 | null;
}>;

/** A known amount and how many costs have no known amount. */
export type AutonomousSourcingOutcomeKnownCost = Readonly<{
  knownMicroUsd: number;
  unknownCount: number;
}>;

/** What the engine spent on a Role's cycles, and beside them. */
export type AutonomousSourcingOutcomeEngine = Readonly<{
  cycles: Readonly<{
    count: number;
    /** Current approvals as of the as-of time, the reject sample included. */
    approved: number;
    /** Paid calls whose cost is not recorded yet; each is an unknown cost. */
    callsInFlight: number;
    exa: AutonomousSourcingCostPart;
    ai: AutonomousSourcingCostPart;
  }>;
  outsideCycles: Readonly<{
    targetListBuilds: Readonly<{
      count: number;
      exa: AutonomousSourcingCostPart;
      ai: AutonomousSourcingCostPart;
    }>;
    companyChecks: Readonly<{ count: number; exa: AutonomousSourcingCostPart }>;
    learningRuns: Readonly<{ count: number; ai: AutonomousSourcingCostPart }>;
  }>;
  /** Replay spend, a line of its own that is part of no other figure. */
  replay: Readonly<{ count: number; ai: AutonomousSourcingCostPart }>;
}>;

/** What chat-driven sourcing cost and approved on the same Roles. */
export type AutonomousSourcingOutcomeChat = Readonly<{
  /** The one Role's comparability; null across Roles. */
  comparability: AutonomousSourcingChatComparability | null;
  /** How many Roles have each comparability: one in one for one Role. */
  roleCounts: Readonly<Record<AutonomousSourcingChatComparability, number>>;
  exaRuns: number;
  crustRuns: number;
  /** Distinct candidacies with a current approval on a result of an Exa run in the window. */
  approved: number;
  approvedOnCrustdataRuns: number;
  /** The stored cost of the Exa runs, which may include list-price estimates. */
  search: Readonly<{ storedMicroUsd: number }>;
  judge: AutonomousSourcingOutcomeKnownCost;
  /** What the conversations about Exa-only Roles cost, with those Roles' own approvals and search figures. */
  conversation: Readonly<{
    includedRoles: number;
    approved: number;
    search: Readonly<{ storedMicroUsd: number }>;
    judge: AutonomousSourcingOutcomeKnownCost;
    legacyTurns: number;
    agentTurns: number;
    /** Agent turns whose Role at turn start cannot be rebuilt; they are in no cost. */
    unattributedAgentTurns: number;
    ai: AutonomousSourcingOutcomeKnownCost;
    providerLookups: AutonomousSourcingOutcomeKnownCost;
  }>;
}>;

export type AutonomousSourcingOutcomeFigures = Readonly<{
  engine: AutonomousSourcingOutcomeEngine;
  chat: AutonomousSourcingOutcomeChat;
  outcomes: Readonly<Record<CandidacyOrigin, AutonomousSourcingOutcomeCounts>>;
}>;

export type AutonomousSourcingOutcomeRoleRow =
  AutonomousSourcingOutcomeFigures & Readonly<{ roleId: string }>;

export type AutonomousSourcingOutcomeMetricsView =
  AutonomousSourcingOutcomeFigures &
    Readonly<{
      scope: Readonly<{
        roleId: string | null;
        asOf: Date;
        /** The start of the window, or null when the window is all of time. */
        windowStartsAt: Date | null;
        rolesIncluded: number;
      }>;
      /** Across Roles: each Role with a cycle in the window, most approved first, at most 500. Null for one Role. */
      perRole: readonly AutonomousSourcingOutcomeRoleRow[] | null;
      perRoleTruncated: boolean | null;
    }>;

export type LoadAutonomousSourcingOutcomeMetricsPortResult =
  | Readonly<{
      outcome: "loaded";
      view: AutonomousSourcingOutcomeMetricsView;
    }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "invalid_request" }>
  | Readonly<{ outcome: "role_not_found" }>;

export interface AutonomousSourcingOutcomeMetricsPort {
  loadAutonomousSourcingOutcomeMetrics: (
    actor: AutonomousSourcingActor,
    query: AutonomousSourcingOutcomeMetricsQuery,
  ) => Promise<LoadAutonomousSourcingOutcomeMetricsPortResult>;
}

/** The windows in days: the domain's list ends with all of time, which the query writes as null. */
const dayWindows: readonly number[] =
  autonomousSourcingReviewMetricsWindows.filter(
    (window): window is Exclude<typeof window, "all"> => window !== "all",
  );

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * A question the read can answer: a Role by identifier or every Role, a real time and a window
 * of 30, 90 or 365 days or all of them. Anything else is refused here and never reaches the
 * database.
 */
export function isValidAutonomousSourcingOutcomeMetricsQuery(
  query: AutonomousSourcingOutcomeMetricsQuery,
): boolean {
  return (
    (query.roleId === null || uuidPattern.test(query.roleId)) &&
    query.asOf instanceof Date &&
    !Number.isNaN(query.asOf.getTime()) &&
    (query.windowDays === null ||
      dayWindows.includes(query.windowDays as number))
  );
}

export async function loadAutonomousSourcingOutcomeMetrics(
  port: AutonomousSourcingOutcomeMetricsPort,
  actor: AutonomousSourcingActor,
  query: AutonomousSourcingOutcomeMetricsQuery,
): Promise<LoadAutonomousSourcingOutcomeMetricsPortResult> {
  if (!isValidAutonomousSourcingOutcomeMetricsQuery(query)) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.loadAutonomousSourcingOutcomeMetrics(actor, query);
}
