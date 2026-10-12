import type { RoleCandidateStage } from "@provena/application";
import { nextCandidateStage, type CandidateStageTarget } from "@provena/domain";

export type CandidateStageRowView = Readonly<{
  candidacyId: string;
  currentState: "introduced" | CandidateStageTarget;
  fullName: string;
  lockVersion: string;
  /** ISO instant the current state began. */
  stateSince: string;
  /** The one stage the Member can record next, or null at the end. */
  nextState: CandidateStageTarget | null;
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
          nextState: nextCandidateStage(candidacy.currentState),
          stateSince: candidacy.stateSince.toISOString(),
        }),
      ),
    ),
  });
}
