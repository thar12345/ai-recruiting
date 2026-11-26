import type { CandidateReviewProfile } from "@provena/application";
import {
  candidatePipelineStates,
  isLegalCandidateTransition,
  type CandidatePipelineState,
} from "@provena/domain";

import type { CandidateDetailResponse } from "@/features/roles/candidate-detail-contract";
import {
  toCandidateFoundByView,
  type CandidateFoundByView,
  type CandidateRowView,
} from "@/features/roles/role-candidates-view-model";
import { parseScopedId } from "@/features/roles/scoped-id";

/** The address key that names the open candidate on the Candidates tab. */
export const candidateSelectionKey = "candidate";

/** A candidacy id from the address; anything else reads as none selected. */
export function parseCandidateSelection(
  value: string | string[] | undefined,
): string | null {
  const parsed = parseScopedId(value);
  return parsed.kind === "valid" ? parsed.value : null;
}

/**
 * The current address with the open candidate set or cleared and every other
 * key (the state filter, the page) kept.
 */
export function candidateAddress(
  pathname: string,
  search: string,
  candidacyId: string | null,
): string {
  const query = new URLSearchParams(search);
  if (candidacyId === null) query.delete(candidateSelectionKey);
  else query.set(candidateSelectionKey, candidacyId);
  const text = query.toString();
  return text === "" ? pathname : `${pathname}?${text}`;
}

export function candidateDetailPath(
  roleId: string,
  candidacyId: string,
): string {
  return `/api/roles/${roleId}/candidates/detail?candidacy=${candidacyId}`;
}

/**
 * The main path a candidacy follows, in order. It is one list of the graph's
 * forward edges in `@provena/domain`; a test checks each step leads to the
 * next, so a changed graph fails there rather than drawing a wrong path.
 */
export const candidatePipelineMainPath = Object.freeze([
  "surfaced",
  "cpl_approved",
  "published",
  "in_sequence",
  "replied",
  "submitted",
  "client_approved",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
  "hired",
] as const satisfies readonly CandidatePipelineState[]);

/** The states that leave the main path: a rejection, a pass or a decline. */
export const candidatePipelineEndings: readonly CandidatePipelineState[] =
  Object.freeze(
    candidatePipelineStates.filter(
      (state) =>
        !(candidatePipelineMainPath as readonly string[]).includes(state),
    ),
  );

export type CandidatePipelineStepStatus =
  "current" | "done" | "ended" | "skipped" | "upcoming";

export type CandidatePipelineStep = Readonly<{
  state: CandidatePipelineState;
  status: CandidatePipelineStepStatus;
}>;

/** The main-path step an ending was reached from: the state the candidacy
 * came from when the graph allows it, else the first step that leads there. */
function endingAnchor(
  ending: CandidatePipelineState,
  cameFrom: CandidatePipelineState | null,
): number {
  const path: readonly CandidatePipelineState[] = candidatePipelineMainPath;
  if (cameFrom !== null && isLegalCandidateTransition(cameFrom, ending)) {
    const index = path.indexOf(cameFrom);
    if (index >= 0) return index;
  }
  return path.findIndex((step) => isLegalCandidateTransition(step, ending));
}

/**
 * The steps to draw for a candidacy in `state`. On the main path every earlier
 * step the candidacy entered (`visited`) is done and one it did not is skipped,
 * because the graph has legal shortcuts (`published` to `replied`, `submitted`
 * to `introduced`). The state is current and the rest are upcoming. An ending
 * replaces the rest of the path: the steps up to the one it was reached from
 * are done or skipped, then the ending, and no later step.
 */
export function candidatePipelineSteps(
  state: CandidatePipelineState,
  cameFrom: CandidatePipelineState | null,
  visited: ReadonlySet<CandidatePipelineState>,
): readonly CandidatePipelineStep[] {
  const path: readonly CandidatePipelineState[] = candidatePipelineMainPath;
  const passed = (step: CandidatePipelineState): CandidatePipelineStep =>
    Object.freeze({
      state: step,
      status: visited.has(step) ? ("done" as const) : ("skipped" as const),
    });
  const position = path.indexOf(state);
  if (position >= 0) {
    return Object.freeze(
      path.map((step, index) =>
        index < position
          ? passed(step)
          : Object.freeze({
              state: step,
              status:
                index === position
                  ? ("current" as const)
                  : ("upcoming" as const),
            }),
      ),
    );
  }
  const anchor = endingAnchor(state, cameFrom);
  return Object.freeze([
    ...path.slice(0, anchor + 1).map(passed),
    Object.freeze({ state, status: "ended" as const }),
  ]);
}

/** What the sheet's header draws; a table row is enough to draw it while the
 * detail loads. */
export type CandidateSheetHeader = Readonly<{
  currentCompanyName: string | null;
  currentTitle: string | null;
  foundBy: CandidateFoundByView;
  fullName: string;
  headline: string | null;
  linkedinOnly: boolean;
  score: number | null;
  state: CandidatePipelineState;
  tier: 1 | 2 | 3 | null;
}>;

export function candidateHeaderFromRow(
  row: CandidateRowView,
): CandidateSheetHeader {
  return Object.freeze({
    currentCompanyName: row.currentCompanyName,
    currentTitle: row.currentTitle,
    foundBy: row.foundBy,
    fullName: row.fullName,
    headline: null,
    linkedinOnly: row.linkedinOnly,
    score: row.score,
    state: row.state,
    tier: row.tier,
  });
}

export type CandidateHistoryActor =
  | Readonly<{ kind: "member"; name: string | null }>
  | Readonly<{
      kind: "external_user" | "person" | "provider" | "system";
    }>;

export type CandidateHistoryItem = Readonly<{
  actor: CandidateHistoryActor;
  occurredAt: Date;
  sequenceNumber: number;
  state: CandidatePipelineState;
}>;

export type CandidateDetailView = Readonly<{
  /** Today's UTC day, read once when the answer arrived. */
  asOfUtc: string;
  candidacyId: string;
  header: CandidateSheetHeader;
  /** Newest first. */
  history: readonly CandidateHistoryItem[];
  /** Null when no profile is saved, it was redacted, or this build cannot
   * read its schema version. */
  profile: CandidateReviewProfile | null;
  stateSince: Date;
  steps: readonly CandidatePipelineStep[];
}>;

/** Shape the route's answer for the sheet. */
export function toCandidateDetailView(
  response: CandidateDetailResponse,
  now: Date,
): CandidateDetailView {
  const events = response.history;
  const cameFrom = events[events.length - 1]?.fromState ?? null;
  return Object.freeze({
    asOfUtc: now.toISOString().slice(0, 10),
    candidacyId: response.candidacyId,
    header: Object.freeze({
      currentCompanyName: response.currentCompanyName,
      currentTitle: response.currentTitle,
      foundBy: toCandidateFoundByView(response.foundBy, response.origin),
      fullName: response.fullName,
      headline: response.headline,
      linkedinOnly: response.linkedinOnly,
      score: response.score === null ? null : Number(response.score),
      state: response.currentState,
      tier: response.tier,
    }),
    history: Object.freeze(
      events
        .map((event) =>
          Object.freeze({
            actor: Object.freeze(
              event.actorKind === "member"
                ? { kind: "member" as const, name: event.actorDisplayName }
                : { kind: event.actorKind },
            ),
            occurredAt: new Date(event.occurredAt),
            sequenceNumber: event.sequenceNumber,
            state: event.toState,
          }),
        )
        .reverse(),
    ),
    profile:
      response.profile?.status === "loaded" ? response.profile.profile : null,
    stateSince: new Date(response.stateSince),
    steps: candidatePipelineSteps(
      response.currentState,
      cameFrom,
      new Set(events.map((event) => event.toState)),
    ),
  });
}
