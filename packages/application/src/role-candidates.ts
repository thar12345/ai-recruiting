import type { CandidacyOrigin, CandidatePipelineState } from "@provena/domain";

import type { CandidateStageActor } from "./candidate-stage.ts";
import type { SourcingReviewFacetsProfile } from "./sourcing-review-facets.ts";

/** The largest page the read accepts; the Candidates tab asks for fewer. */
export const roleCandidatesMaximumPageSize = 100;

export type LoadRoleCandidatesCommand = CandidateStageActor &
  Readonly<{
    /** One page of rows, `limit` between 1 and 100. */
    limit: number;
    /** Zero-based row offset; the caller derives it from a page number. */
    offset: number;
    roleId: string;
    /** Narrows the rows to one pipeline state; the counts are never narrowed. */
    state: CandidatePipelineState | null;
  }>;

/** The sourcing runs that name a chat; a CSV import names none. */
export const roleCandidateFoundBySources = [
  "crust_search",
  "linkedin_url_import",
  "exa_search",
] as const;

export type RoleCandidateFoundBySource =
  (typeof roleCandidateFoundBySources)[number];

/**
 * The chat (thread) of the earliest kept sourcing run that holds the
 * candidacy. The chat is named, not the run, because a chat may run several
 * times. Null when no kept run names a chat, as for a CSV import.
 */
export type RoleCandidateFoundBy = Readonly<{
  source: RoleCandidateFoundBySource;
  threadId: string;
  threadNumber: number;
  /** Null while the chat is untitled. */
  title: string | null;
}>;

export type RoleCandidateRow = Readonly<{
  candidacyId: string;
  currentCompanyName: string | null;
  currentState: CandidatePipelineState;
  currentTitle: string | null;
  foundBy: RoleCandidateFoundBy | null;
  fullName: string;
  /** True when a campaign membership of the candidacy is LinkedIn only. */
  linkedinOnly: boolean;
  lockVersion: string;
  /** How the candidacy entered the pipeline; the Candidates tab tags a non-default one. */
  origin: CandidacyOrigin;
  personId: string;
  /** Four-decimal score text, for example "87.5000"; null when unscored. */
  score: string | null;
  /** When the candidacy entered its current state. */
  stateSince: Date;
  /** 1 to 3; null when unscored. */
  tier: 1 | 2 | 3 | null;
}>;

export type RoleCandidatesSummary = Readonly<{
  /** Rows matching the state filter, or the whole Role without one. */
  filteredTotal: number;
  limit: number;
  offset: number;
  pageCount: number;
  roleId: string;
  /** A count for every pipeline state, from the same read as the rows. */
  stateCounts: Readonly<Record<CandidatePipelineState, number>>;
  total: number;
}>;

export type LoadRoleCandidatesOutcome =
  | Readonly<{
      outcome: "loaded";
      rows: readonly RoleCandidateRow[];
      summary: RoleCandidatesSummary;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "role_not_found";
    }>;

export type LoadRoleCandidateDetailCommand = CandidateStageActor &
  Readonly<{
    candidacyId: string;
    /** The Role the candidacy must belong to; any other Role reads as not found. */
    roleId: string;
  }>;

/** Who recorded a state change, as the event stores it. */
export const roleCandidateHistoryActorKinds = [
  "member",
  "person",
  "external_user",
  "system",
  "provider",
] as const;

export type RoleCandidateHistoryActorKind =
  (typeof roleCandidateHistoryActorKinds)[number];

/**
 * One state change. The reason a Member gave for it is a note and is never
 * part of this read.
 */
export type RoleCandidateHistoryEvent = Readonly<{
  /** The Member's display name; null for any other actor, or no name saved. */
  actorDisplayName: string | null;
  actorKind: RoleCandidateHistoryActorKind;
  /** Null only for the opening event. */
  fromState: CandidatePipelineState | null;
  occurredAt: Date;
  /** 1 for the opening event, then one more for each change. */
  sequenceNumber: number;
  toState: CandidatePipelineState;
}>;

export type RoleCandidateDetail = Readonly<{
  candidacyId: string;
  currentCompanyName: string | null;
  currentState: CandidatePipelineState;
  currentTitle: string | null;
  foundBy: RoleCandidateFoundBy | null;
  fullName: string;
  headline: string | null;
  /** Oldest first; the last event is the current state. */
  history: readonly RoleCandidateHistoryEvent[];
  /** True when a campaign membership of the candidacy is LinkedIn only. */
  linkedinOnly: boolean;
  /** How the candidacy entered the pipeline. */
  origin: CandidacyOrigin;
  /** The saved profile; null when there is none or it has been redacted. */
  profile: SourcingReviewFacetsProfile | null;
  /** Four-decimal score text, for example "87.5000"; null when unscored. */
  score: string | null;
  /** When the candidacy entered its current state. */
  stateSince: Date;
  /** 1 to 3; null when unscored. */
  tier: 1 | 2 | 3 | null;
}>;

export type LoadRoleCandidateDetailOutcome =
  | Readonly<{ outcome: "loaded"; detail: RoleCandidateDetail }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "invalid_request" | "not_found" | "role_not_found";
    }>;

export interface RoleCandidatesPort {
  loadRoleCandidates(
    command: LoadRoleCandidatesCommand,
  ): Promise<LoadRoleCandidatesOutcome>;
  loadRoleCandidateDetail(
    command: LoadRoleCandidateDetailCommand,
  ): Promise<LoadRoleCandidateDetailOutcome>;
}

export const loadRoleCandidates = (
  port: RoleCandidatesPort,
  command: LoadRoleCandidatesCommand,
) => port.loadRoleCandidates(command);

export const loadRoleCandidateDetail = (
  port: RoleCandidatesPort,
  command: LoadRoleCandidateDetailCommand,
) => port.loadRoleCandidateDetail(command);
