/**
 * Why an edit of a company was not stored: a request the menu could not have
 * made, the list changing under the Member (another Member edited the company,
 * or the engine did, or it was removed before it was pinned), a company that is
 * not on the Role's list, or the database being out of reach.
 */
export type AutonomousSourcingCompanyActionErrorCode =
  "invalid" | "conflict" | "not_found" | "unavailable";

/** What a successful edit left the company as. */
export type AutonomousSourcingCompanyEdit =
  "pinned" | "unpinned" | "removed" | "restored";

export type AutonomousSourcingCompanyActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: AutonomousSourcingCompanyActionErrorCode;
    }>
  /** `cancelledSearchCount` is the planned searches a removal settled as not sent. */
  | Readonly<{
      status: "success";
      edit: AutonomousSourcingCompanyEdit;
      cancelledSearchCount: number;
    }>;

export const idleAutonomousSourcingCompanyActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingCompanyActionState);
