import type {
  CandidateStageState,
  RoleCandidateStage,
} from "@provena/application";
import {
  candidateStageTargetsFrom,
  type CandidateStageTarget,
} from "@provena/domain";

/**
 * The catalog key of each state the section shows. The catalog keys sibling
 * states in camelCase (`clientApproved`), so the snake_case labels the
 * database stores map through here instead of being used as keys.
 */
export const candidateStageCopyKey = Object.freeze({
  hired: "hired",
  interviewing: "interviewing",
  introduced: "introduced",
  offer: "offer",
  offer_declined: "offerDeclined",
  rejected_by_client: "rejectedByClient",
  scheduled: "scheduled",
} as const satisfies Record<CandidateStageState, string>);

/** The catalog key of the caption a candidacy at a final outcome shows. */
export type CandidateStageOutcomeKey =
  "hired" | "offerDeclined" | "rejectedByClient";

function outcomeKeyOf(
  state: CandidateStageState,
): CandidateStageOutcomeKey | null {
  switch (state) {
    case "hired":
      return "hired";
    case "offer_declined":
      return "offerDeclined";
    case "rejected_by_client":
      return "rejectedByClient";
    default:
      return null;
  }
}

export type CandidateStageRowView = Readonly<{
  candidacyId: string;
  currentState: CandidateStageState;
  fullName: string;
  lockVersion: string;
  /** ISO instant the current state began. */
  stateSince: string;
  /** What the Member can record next; empty once an outcome is recorded. */
  nextStates: readonly CandidateStageTarget[];
  /** Set once an outcome is recorded: the caption that replaces the controls. */
  outcomeKey: CandidateStageOutcomeKey | null;
}>;

export type CandidateStagesView = Readonly<{
  rows: readonly CandidateStageRowView[];
}>;

/** Shape the role's introduced-or-later candidacies for the screen. */
export function toCandidateStagesView(
  candidacies: readonly RoleCandidateStage[],
): CandidateStagesView {
  return Object.freeze({
    rows: Object.freeze(
      candidacies.map((candidacy) =>
        Object.freeze({
          candidacyId: candidacy.candidacyId,
          currentState: candidacy.currentState,
          fullName: candidacy.fullName,
          lockVersion: candidacy.lockVersion,
          nextStates: candidateStageTargetsFrom(candidacy.currentState),
          outcomeKey: outcomeKeyOf(candidacy.currentState),
          stateSince: candidacy.stateSince.toISOString(),
        }),
      ),
    ),
  });
}
