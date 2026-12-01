import {
  autonomousSourcingReviewQueuePageOffsetMaximum,
  autonomousSourcingReviewQueuePageSizeMaximum,
  autonomousSourcingReviewQueueSorts,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewQueueFoundByKind,
  type AutonomousSourcingReviewQueueGroup,
  type AutonomousSourcingReviewQueueOutcome,
  type AutonomousSourcingReviewQueueReadingBasis,
  type AutonomousSourcingReviewQueueSearchScope,
  type AutonomousSourcingReviewQueueSort,
  type AutonomousSourcingReviewReasonCode,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";
import type {
  AutonomousSourcingReviewReading,
  AutonomousSourcingReviewSeniority,
  AutonomousSourcingReviewSourceGroup,
  AutonomousSourcingReviewVerdict,
} from "../autonomous-sourcing-review.ts";
import type {
  CandidateReviewPosition,
  CandidateReviewSchool,
} from "../candidate-review.ts";
import type { TargetMarketView } from "../market-signals-read.ts";
import type { AutonomousSourcingMoveReadView } from "./move-read.ts";

/**
 * The review queue of a Role in the persona mode, for the Client Placement Lead: what to show and
 * in what order. Strong cards come first, then maybe cards, then the people the judge turned away
 * that the reviewer sample drew (second looks). Inside a group the fit rank orders the cards and
 * then the oldest judgement; the Member may order inside each group by willingness instead. A
 * card never changes group and none is hidden because of a score. The read is live: a person who
 * is on the do-not-contact list, in the pipeline, behind an exclusion or above the client's stage
 * now is not listed.
 *
 * The words are the engine's (`not_met`, `cant_tell`, `second_look`); the screen maps them to its
 * own. Nothing here is logged. This read carries the willingness score, so a client-facing,
 * outreach, submission, Slack or agent surface must never be handed it.
 */

export type AutonomousSourcingRoleReviewQueueRequest = Readonly<{
  roleId: string;
  /** `willingness` orders inside each group by score, and is applied only while the read is on. */
  sort: AutonomousSourcingReviewQueueSort;
  /** 1 to 50. */
  pageSize: number;
  /** 0 to 10,000. */
  pageOffset: number;
  /** The `readAt` of the caller's previous read, or null for the first. */
  droppedSince: Date | null;
}>;

export type AutonomousSourcingRoleReviewQueueSummary = Readonly<{
  /** Every listed card, not only the page. The group counts add up to it. */
  totalCount: number;
  strongCount: number;
  maybeCount: number;
  secondLookCount: number;
  /** Waiting people left out now because they are on the do-not-contact list. */
  suppressedCount: number;
  /** Waiting people left out now because they are in the pipeline. */
  inPipelineCount: number;
  /**
   * Of those left out, how many were put there after `since`. Null when the request gave no time.
   */
  droppedSince: Readonly<{
    since: Date;
    suppressedCount: number;
    inPipelineCount: number;
  }> | null;
  /** The time of this read: the next request's `droppedSince`. */
  readAt: Date;
  /**
   * The sort the queue was ordered by, which a decision records. It is `fit` when the willingness
   * read is switched off, whatever was asked.
   */
  appliedSort: AutonomousSourcingReviewQueueSort;
  willingnessEnabled: boolean;
  pageSize: number;
  pageOffset: number;
}>;

export type AutonomousSourcingRoleReviewQueueConfidence =
  "high" | "medium" | "low";

export type AutonomousSourcingRoleReviewQueueProfile = Readonly<{
  fullName: string;
  headline: string | null;
  location: string | null;
  /** The person's public profile, an https URL. */
  linkedinUrl: string | null;
  /** Null for a profile this build cannot decode. */
  history: Readonly<{
    currentEmployment: readonly CandidateReviewPosition[];
    pastEmployment: readonly CandidateReviewPosition[];
    schools: readonly CandidateReviewSchool[];
  }> | null;
}>;

export type AutonomousSourcingRoleReviewQueueMustHave = Readonly<{
  /** The brief item's key. */
  key: string;
  /** The brief's text of the must-have. */
  text: string;
  reading: AutonomousSourcingReviewReading;
  /** Whether the profile states it or the judge inferred it. Old judgements state. */
  basis: AutonomousSourcingReviewQueueReadingBasis;
  /** Up to three quotes of the profile. */
  quotes: readonly string[];
  /** What was inferred, for an inferred reading. */
  inference: string | null;
}>;

export type AutonomousSourcingRoleReviewQueueNiceToHave = Readonly<{
  key: string;
  text: string;
  reading: AutonomousSourcingReviewReading;
  quotes: readonly string[];
}>;

export type AutonomousSourcingRoleReviewQueueAntiPattern = Readonly<{
  key: string;
  text: string;
  quotes: readonly string[];
}>;

export type AutonomousSourcingRoleReviewQueueFoundBy =
  | Readonly<{
      kind: Extract<AutonomousSourcingReviewQueueFoundByKind, "role_persona">;
      personaId: string;
      personaVersionId: string;
      /** The persona's one-line label. */
      personaLabel: string;
      scope: AutonomousSourcingReviewQueueSearchScope;
      /** The company a company search looked at; null for a market search. */
      company: Readonly<{
        targetCompanyId: string;
        name: string;
        domain: string | null;
      }> | null;
    }>
  | Readonly<{
      kind: Extract<AutonomousSourcingReviewQueueFoundByKind, "company_search">;
      searchId: string;
      personaVersionId: string;
      company: Readonly<{
        targetCompanyId: string;
        name: string;
        domain: string | null;
        sourceGroup: AutonomousSourcingReviewSourceGroup;
      }>;
    }>;

/**
 * The willingness the card shows. A result with no settled read has `not_read`; the whole field is
 * null while the read is switched off.
 */
export type AutonomousSourcingRoleReviewQueueWillingness =
  | AutonomousSourcingMoveReadView
  | Readonly<{
      resultId: string;
      status: null;
      score: null;
      band: null;
      factors: readonly [];
      summary: null;
      signalsAsOf: null;
      notAvailableReason: "not_read";
    }>;

export type AutonomousSourcingRoleReviewQueueCard = Readonly<{
  resultId: string;
  /** The judgement the card shows, which a decision names. */
  judgementId: string;
  /** The settled willingness read of that judgement, which a decision names; null when none. */
  willingnessReadId: string | null;
  /** 1-based in the whole list, not in the page. */
  position: number;
  group: AutonomousSourcingReviewQueueGroup;
  verdict: AutonomousSourcingReviewVerdict;
  /** True for a second look, the only card whose verdict is `no`. */
  rejectSample: boolean;
  /** One sentence, as the judge wrote it. */
  reason: string;
  confidence: AutonomousSourcingRoleReviewQueueConfidence | null;
  cycleNumber: number;
  judgedAt: Date;
  /** Null until a Member first had the card in front of them. */
  shownAt: Date | null;
  /** True when the Role's newest persona round pinned a different brief than this judgement read. */
  earlierBrief: boolean;
  profile: AutonomousSourcingRoleReviewQueueProfile;
  mustHaves: readonly AutonomousSourcingRoleReviewQueueMustHave[];
  niceToHaves: readonly AutonomousSourcingRoleReviewQueueNiceToHave[];
  antiPatterns: readonly AutonomousSourcingRoleReviewQueueAntiPattern[];
  seniority: AutonomousSourcingReviewSeniority;
  /** What a recruiter should still confirm; null on a judgement made before this field. */
  stillToCheck: string | null;
  /** The nice-to-haves met; null on a judgement made before this field. */
  fitRank: number | null;
  foundBy: AutonomousSourcingRoleReviewQueueFoundBy;
  /** The person's current employer; null when the profile has none. */
  employer: Readonly<{
    name: string | null;
    /** Null when the market tracks no such company. */
    market: TargetMarketView | null;
  }> | null;
  willingness: AutonomousSourcingRoleReviewQueueWillingness | null;
}>;

/** One of this Member's current decisions on the Role, newest first. */
export type AutonomousSourcingRoleReviewDecision = Readonly<{
  decisionId: string;
  resultId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  note: string | null;
  decidedAt: Date;
  fullName: string;
  candidacyId: string | null;
  rejectSample: boolean;
  /** Whether the undo door would take it back now. */
  canUndo: boolean;
  /** When the window closes; set exactly when `canUndo` is true. */
  undoUntil: Date | null;
}>;

export type LoadAutonomousSourcingRoleReviewQueuePortResult =
  | Readonly<{
      outcome: Extract<AutonomousSourcingReviewQueueOutcome, "loaded">;
      summary: AutonomousSourcingRoleReviewQueueSummary;
      cards: readonly AutonomousSourcingRoleReviewQueueCard[];
      decided: readonly AutonomousSourcingRoleReviewDecision[];
    }>
  | Readonly<{
      outcome: Exclude<AutonomousSourcingReviewQueueOutcome, "loaded">;
    }>;

export interface AutonomousSourcingRoleReviewQueuePort {
  loadAutonomousSourcingRoleReviewQueue: (
    actor: AutonomousSourcingActor,
    request: AutonomousSourcingRoleReviewQueueRequest,
  ) => Promise<LoadAutonomousSourcingRoleReviewQueuePortResult>;
}

/**
 * Reads one page of the Role's queue. A request the database would refuse is refused here, before
 * the port is asked. The port's answer is passed through as it is.
 */
export async function loadAutonomousSourcingRoleReviewQueue(
  port: AutonomousSourcingRoleReviewQueuePort,
  actor: AutonomousSourcingActor,
  request: AutonomousSourcingRoleReviewQueueRequest,
  clock: () => Date = () => new Date(),
): Promise<LoadAutonomousSourcingRoleReviewQueuePortResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  const { droppedSince, pageOffset, pageSize, roleId, sort } = request;
  if (
    !isUuid(roleId) ||
    !(autonomousSourcingReviewQueueSorts as readonly string[]).includes(sort) ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > autonomousSourcingReviewQueuePageSizeMaximum ||
    !Number.isInteger(pageOffset) ||
    pageOffset < 0 ||
    pageOffset > autonomousSourcingReviewQueuePageOffsetMaximum ||
    (droppedSince !== null &&
      (!Number.isFinite(droppedSince.getTime()) ||
        droppedSince.getTime() > clock().getTime()))
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  return port.loadAutonomousSourcingRoleReviewQueue(actor, request);
}
