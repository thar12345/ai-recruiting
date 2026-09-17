/**
 * What removing a filter chip tells the Member who removed it.
 *
 * It exists apart from `sourcing-actions.ts` so the client component can
 * import the union without dragging that module's `server-only` imports into
 * the browser bundle, following `sequence-action-state.ts`.
 */

export type SourcingActionErrorCode =
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "unavailable";

export type SourcingActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingActionErrorCode; status: "error" }>
  | Readonly<{
      lockVersion: string;
      status: "success";
      versionId: string;
      versionNumber: number;
    }>;

export const idleSourcingActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingActionState);
