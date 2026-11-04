import type { CandidateReviewActor } from "./candidate-review.ts";
import type { SourcingReviewFacetsProfile } from "./sourcing-review-facets.ts";

export const sourcingCardProfilesMaximumResultIds = 100;

export type SourcingCardProfilesCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultIds: readonly string[];
    /** Ask for each row's saved profile; the card face needs only its photo
     * and location. */
    includeProfile: boolean;
  }>;

/** What a Sourcing card face draws from the saved profile. */
export type SourcingCardFace = Readonly<{
  resultId: string;
  photoUrl: string | null;
  location: string | null;
}>;

export type SourcingCardProfilesRow = SourcingCardFace &
  Readonly<{
    /** Null when the command did not ask for the profile. */
    profile: SourcingReviewFacetsProfile | null;
  }>;

export type SourcingCardProfilesOutcome =
  | Readonly<{
      outcome: "loaded";
      /** A result id that is not on the run is absent. */
      rows: readonly SourcingCardProfilesRow[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export interface SourcingCardProfilesPort {
  loadSourcingCardProfiles(
    command: SourcingCardProfilesCommand,
  ): Promise<SourcingCardProfilesOutcome>;
}

export const loadSourcingCardProfiles = (
  port: SourcingCardProfilesPort,
  command: SourcingCardProfilesCommand,
) => port.loadSourcingCardProfiles(command);
