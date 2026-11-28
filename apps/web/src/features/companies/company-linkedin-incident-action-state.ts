/**
 * What an incident owner change tells the Member. Every refusal the database
 * answers by name has its own code; only a refusal nobody mapped, a thrown
 * command or a replayed key with different content reads as `unavailable`.
 * Success is reported only after the database confirmed the new owner.
 */

export type LinkedInIncidentOwnerErrorCode =
  | "invalid"
  | "forbidden"
  | "not_found"
  | "resolved"
  | "target_ineligible"
  | "conflict"
  | "unavailable";

export type LinkedInIncidentOwnerActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: Exclude<LinkedInIncidentOwnerErrorCode, "conflict">;
    }>
  | Readonly<{
      status: "error";
      code: "conflict";
      /** The owner the database holds now, so the dialog can show who won. */
      ownerMemberId: string | null;
      ownerLockVersion: number | null;
    }>
  | Readonly<{
      /** The chosen Member already owns it: nothing changed and nothing is announced as changed. */
      status: "unchanged";
      ownerMemberId: string;
      ownerLockVersion: number;
    }>
  | Readonly<{
      status: "success";
      outcome: "claimed" | "reassigned" | "replayed";
      ownerMemberId: string;
      ownerLockVersion: number;
    }>;

export const idleLinkedInIncidentOwnerActionState: LinkedInIncidentOwnerActionState =
  Object.freeze({ status: "idle" });
