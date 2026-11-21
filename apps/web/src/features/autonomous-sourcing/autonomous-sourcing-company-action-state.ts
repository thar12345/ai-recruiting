import type { AutonomousSourcingTargetListRefreshBlocker } from "@provena/application";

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

/**
 * Why a company was not added: a request the form could not have made, a name with
 * nothing in it to confirm or one that mentions a protected characteristic, a
 * website that is not a company's own, a company that is already listed, was
 * removed or is excluded, a Role that cannot take another lookup (it is not active
 * or has reached its monthly cap), a Role that no longer exists, a key the Member
 * already used for another company, or the database being out of reach.
 */
export type AutonomousSourcingAddCompanyErrorCode =
  | "invalid"
  | "name_invalid"
  | "name_refused"
  | "website_invalid"
  | "already_listed"
  | "target_removed"
  | "company_excluded"
  | "monthly_cap_reached"
  | "role_inactive"
  | "not_found"
  | "conflict"
  | "unavailable";

/**
 * `targetCompanyId` is the company the request wrote, pending, which the dialog
 * follows in the refreshed list until its check settles.
 */
export type AutonomousSourcingAddCompanyActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingAddCompanyErrorCode }>
  | Readonly<{
      status: "success";
      targetCompanyId: string;
      wasReplayed: boolean;
    }>;

export const idleAutonomousSourcingAddCompanyActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingAddCompanyActionState);

/**
 * Why a Refresh was not accepted: a request the button could not have made, a Role
 * that no longer exists, a key the Member already used for another request, the
 * database being out of reach, or the reason the Role cannot build its list now.
 */
export type AutonomousSourcingRefreshErrorCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "unavailable"
  | AutonomousSourcingTargetListRefreshBlocker;

/**
 * `running` is a build that was already in flight: the Member's press found it
 * instead of starting a second one.
 */
export type AutonomousSourcingRefreshActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingRefreshErrorCode }>
  | Readonly<{ status: "success"; running: boolean }>;

export const idleAutonomousSourcingRefreshActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingRefreshActionState);
