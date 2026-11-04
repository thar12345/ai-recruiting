import type { LinkedInImportRejectionReason } from "@provena/domain";

/**
 * What the "Import LinkedIn profiles" dialog shows after a submit. This file
 * holds no server-only imports so the client component can read it.
 */
export type LinkedInImportActionErrorCode =
  | "checklist-required"
  | "conflict"
  | "import-active"
  | "invalid"
  | "locked"
  | "not-approved"
  | "not-found"
  | "role-brain-not-approved"
  | "role-inactive"
  | "role-locked"
  | "unavailable";

export type LinkedInImportLineRejection = Readonly<{
  /** One-based line of the pasted text. */
  line: number;
  reason: LinkedInImportRejectionReason;
}>;

export type LinkedInImportActionState =
  | Readonly<{ status: "idle" }>
  /** The pasted text was refused before anything was stored: nothing was
   * requested, and each refused line is named. `empty` is a paste with no
   * URL in it at all. */
  | Readonly<{
      empty: boolean;
      rejections: readonly LinkedInImportLineRejection[];
      status: "rejected";
    }>
  | Readonly<{ code: LinkedInImportActionErrorCode; status: "error" }>
  | Readonly<{
      duplicateCount: number;
      importId: string;
      status: "queued";
      urlCount: number;
    }>;

export const idleLinkedInImportActionState = Object.freeze({
  status: "idle",
} as const satisfies LinkedInImportActionState);
