import type { CandidatePipelineState } from "@provena/domain";

import type { CandidateStageActor } from "./candidate-stage.ts";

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

export type RoleCandidateRow = Readonly<{
  candidacyId: string;
  currentCompanyName: string | null;
  currentState: CandidatePipelineState;
  currentTitle: string | null;
  fullName: string;
  /** True when a campaign membership of the candidacy is LinkedIn only. */
  linkedinOnly: boolean;
  lockVersion: string;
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

export interface RoleCandidatesPort {
  loadRoleCandidates(
    command: LoadRoleCandidatesCommand,
  ): Promise<LoadRoleCandidatesOutcome>;
}

export const loadRoleCandidates = (
  port: RoleCandidatesPort,
  command: LoadRoleCandidatesCommand,
) => port.loadRoleCandidates(command);
