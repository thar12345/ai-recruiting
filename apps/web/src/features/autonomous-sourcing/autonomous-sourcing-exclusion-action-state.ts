/**
 * Why an exclusion was not stored or lifted: a request the form could not have
 * made, a name with nothing in it to match, a website that is not one, a company
 * or name that is already excluded, the list changing under the Member (another
 * Member lifted it, or the cycle moved on), the client company's own exclusion,
 * which cannot be lifted, a company that is not on the Role's list, or the
 * database being out of reach.
 */
export type AutonomousSourcingExclusionActionErrorCode =
  | "invalid"
  | "name_invalid"
  | "website_invalid"
  | "already_excluded"
  | "conflict"
  | "locked"
  | "not_found"
  | "unavailable";

/** What a successful change left the list as. */
export type AutonomousSourcingExclusionEdit = "excluded" | "lifted";

export type AutonomousSourcingExclusionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingExclusionActionErrorCode;
    }>
  /**
   * `matchedCount` is the listed companies a new exclusion covers and
   * `cancelledSearchCount` the planned searches it settled as not sent; both are 0
   * for a lift.
   */
  | Readonly<{
      status: "success";
      edit: AutonomousSourcingExclusionEdit;
      matchedCount: number;
      cancelledSearchCount: number;
    }>;

export const idleAutonomousSourcingExclusionActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingExclusionActionState);
