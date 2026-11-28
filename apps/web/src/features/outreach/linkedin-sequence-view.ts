export type LinkedInVersionView = Readonly<{
  id: string;
  versionNumber: number;
  connectionNote: string;
  recruitingMessage: string;
  authorName: string | null;
  createdAt: string;
  origin: "cpl_edited" | "restored";
}>;

export type LinkedInSequenceData =
  | Readonly<{ status: "unavailable" | "not_found" }>
  | Readonly<{
      status: "ready";
      view: Readonly<{
        currentVersionId: string | null;
        reviewedVersionId: string | null;
        lockVersion: string | null;
        reviewedVersion: LinkedInVersionView | null;
        versions: readonly LinkedInVersionView[];
        hasMore: boolean;
        sender: Readonly<{
          id: string;
          firstName: string;
          title: string | null;
        }> | null;
      }>;
    }>;

export type LinkedInSequenceActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      versionId: string;
      lockVersion: string;
      idempotencyKey: string;
    }>
  | Readonly<{
      status: "error";
      code: "invalid" | "conflict" | "forbidden" | "locked" | "unavailable";
    }>;

export const idleLinkedInSequenceState: LinkedInSequenceActionState =
  Object.freeze({ status: "idle" });

export type LinkedInReviewState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{
      status: "error";
      code:
        | "invalid"
        | "conflict"
        | "forbidden"
        | "locked"
        | "unavailable"
        | "sender_unavailable";
    }>;
export const idleLinkedInReviewState: LinkedInReviewState = Object.freeze({
  status: "idle",
});
