import type { CandidateReviewActor } from "./candidate-review.ts";

export const sourcingVersionRequirementLabelsMaximumVersionIds = 25;

export type SourcingVersionRequirementLabelsCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    versionIds: readonly string[];
  }>;

/** One checklist version's requirements, by id and label. */
export type SourcingVersionRequirementLabels = Readonly<{
  requirements: readonly Readonly<{ id: string; label: string }>[];
  versionId: string;
}>;

/**
 * `loaded` holds only the checklist versions of the Role among those asked for;
 * a version of another Role, one that is not a checklist and an unknown id are
 * absent, and the caller treats an absent version as unreadable.
 */
export type SourcingVersionRequirementLabelsOutcome =
  | Readonly<{
      outcome: "loaded";
      versions: readonly SourcingVersionRequirementLabels[];
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "role_not_found";
    }>;

export interface SourcingVersionRequirementLabelsPort {
  loadSourcingVersionRequirementLabels(
    command: SourcingVersionRequirementLabelsCommand,
  ): Promise<SourcingVersionRequirementLabelsOutcome>;
}

export const loadSourcingVersionRequirementLabels = (
  port: SourcingVersionRequirementLabelsPort,
  command: SourcingVersionRequirementLabelsCommand,
) => port.loadSourcingVersionRequirementLabels(command);
