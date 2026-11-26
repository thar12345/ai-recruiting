import type { Route } from "next";

import type {
  RoleCandidateFoundBy,
  RoleCandidateRow,
  RoleCandidatesSummary,
} from "@provena/application";
import {
  candidatePipelineStates,
  type CandidacyOrigin,
  type CandidatePipelineState,
} from "@provena/domain";

export const candidatesPageSize = 50;

/**
 * The catalog key of each pipeline state under `Product.Role.candidates.states`.
 * The catalog keys states in camelCase, so the snake_case labels the database
 * stores map through here. A new pipeline state fails typecheck until it has a
 * key, rather than rendering a blank label.
 */
export const candidatePipelineStateCopyKey = Object.freeze({
  client_approved: "clientApproved",
  client_passed: "clientPassed",
  cpl_approved: "cplApproved",
  cpl_rejected: "cplRejected",
  hired: "hired",
  in_sequence: "inSequence",
  interviewing: "interviewing",
  introduced: "introduced",
  offer: "offer",
  offer_declined: "offerDeclined",
  published: "published",
  rejected_by_client: "rejectedByClient",
  replied: "replied",
  scheduled: "scheduled",
  submitted: "submitted",
  surfaced: "surfaced",
} as const satisfies Record<CandidatePipelineState, string>);

type CandidateStateBadgeVariant =
  "destructive" | "info" | "secondary" | "success" | "warning";

/** Colour never carries the state alone: the label always sits in the badge. */
export const candidatePipelineStateBadgeVariant = Object.freeze({
  client_approved: "success",
  client_passed: "destructive",
  cpl_approved: "secondary",
  cpl_rejected: "destructive",
  hired: "success",
  in_sequence: "info",
  interviewing: "success",
  introduced: "success",
  offer: "success",
  offer_declined: "secondary",
  published: "info",
  rejected_by_client: "destructive",
  replied: "warning",
  scheduled: "success",
  submitted: "info",
  surfaced: "secondary",
} as const satisfies Record<
  CandidatePipelineState,
  CandidateStateBadgeVariant
>);

/** The states that get a chip of their own, in pipeline order. */
export const primaryFilterStates = Object.freeze([
  "surfaced",
  "cpl_approved",
  "in_sequence",
  "replied",
  "submitted",
  "client_approved",
] as const satisfies readonly CandidatePipelineState[]);

/** The remaining states, offered in the "More states" menu. */
export const moreFilterStates = Object.freeze([
  "cpl_rejected",
  "published",
  "client_passed",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
  "hired",
  "offer_declined",
  "rejected_by_client",
] as const satisfies readonly CandidatePipelineState[]);

const stateSet: ReadonlySet<string> = new Set(candidatePipelineStates);

/** A closed set from the URL; anything else reads as no filter. */
export function parseCandidatesStateFilter(
  value: string | string[] | undefined,
): CandidatePipelineState | null {
  return typeof value === "string" && stateSet.has(value)
    ? (value as CandidatePipelineState)
    : null;
}

/** A bounded URL operand, never a client-selected SQL offset or page size. */
export function parseCandidatesPage(
  value: string | string[] | undefined,
): number {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,6}$/u.test(value)) return 1;
  return Number(value);
}

/** The Candidates tab address for one filter and page; page 1 and no filter are implied. */
export function candidatesHref(
  roleId: string,
  state: CandidatePipelineState | null,
  page: number,
): Route {
  const query = new URLSearchParams();
  if (state !== null) query.set("state", state);
  if (page > 1) query.set("candidatesPage", String(page));
  const search = query.toString();
  return `/roles/${roleId}/candidates${search === "" ? "" : `?${search}`}` as Route;
}

/**
 * Where a candidacy came from, as the screen words it: the autonomous engine
 * (tagged, and the stored origin wins over any search), a chat (by its title,
 * or by the untitled placeholder), an import with no chat title, or no search
 * at all.
 */
export type CandidateFoundByView =
  | Readonly<{ kind: "autonomous" }>
  | Readonly<{ kind: "chat"; threadId: string; title: string | null }>
  | Readonly<{ kind: "import" }>
  | Readonly<{ kind: "none" }>;

const noFoundBy: CandidateFoundByView = Object.freeze({ kind: "none" });
const importFoundBy: CandidateFoundByView = Object.freeze({ kind: "import" });
const autonomousFoundBy: CandidateFoundByView = Object.freeze({
  kind: "autonomous",
});

export function toCandidateFoundByView(
  foundBy: RoleCandidateFoundBy | null,
  origin: CandidacyOrigin,
): CandidateFoundByView {
  if (origin === "autonomous_sourcing") return autonomousFoundBy;
  if (foundBy === null) return noFoundBy;
  if (foundBy.source === "linkedin_url_import" && foundBy.title === null) {
    return importFoundBy;
  }
  return Object.freeze({
    kind: "chat" as const,
    threadId: foundBy.threadId,
    title: foundBy.title,
  });
}

export type CandidateRowView = Readonly<{
  candidacyId: string;
  currentCompanyName: string | null;
  currentTitle: string | null;
  foundBy: CandidateFoundByView;
  fullName: string;
  linkedinOnly: boolean;
  score: number | null;
  state: CandidatePipelineState;
  tier: 1 | 2 | 3 | null;
}>;

export type RoleCandidatesView = Readonly<{
  /** The state the rows are narrowed to; the counts are never narrowed. */
  activeState: CandidatePipelineState | null;
  /** Rows matching the filter. */
  filteredTotal: number;
  page: number;
  pageCount: number;
  roleId: string;
  rows: readonly CandidateRowView[];
  stateCounts: Readonly<Record<CandidatePipelineState, number>>;
  /** Every candidacy of the Role. */
  total: number;
}>;

/** Shape one page of the Role's pipeline for the screen. */
export function toRoleCandidatesView(
  summary: RoleCandidatesSummary,
  rows: readonly RoleCandidateRow[],
  activeState: CandidatePipelineState | null,
): RoleCandidatesView {
  return Object.freeze({
    activeState,
    filteredTotal: summary.filteredTotal,
    page: Math.floor(summary.offset / summary.limit) + 1,
    pageCount: summary.pageCount,
    roleId: summary.roleId,
    rows: Object.freeze(
      rows.map((row) =>
        Object.freeze({
          candidacyId: row.candidacyId,
          currentCompanyName: row.currentCompanyName,
          currentTitle: row.currentTitle,
          foundBy: toCandidateFoundByView(row.foundBy, row.origin),
          fullName: row.fullName,
          linkedinOnly: row.linkedinOnly,
          score: row.score === null ? null : Number(row.score),
          state: row.currentState,
          tier: row.tier,
        }),
      ),
    ),
    stateCounts: summary.stateCounts,
    total: summary.total,
  });
}
