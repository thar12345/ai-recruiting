export type StopEnrollmentActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      enrollmentId: string;
      transitionId: string;
    }>
  | Readonly<{
      status: "error";
      code: "invalid_request" | "not_stoppable" | "not_found" | "unavailable";
    }>;

export type ResumeEnrollmentActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      enrollmentId: string;
      transitionId: string;
    }>
  | Readonly<{
      status: "error";
      code:
        | "invalid_request"
        | "mailbox_not_releasable"
        | "held"
        | "not_paused"
        | "not_found"
        | "unavailable";
    }>;

export const idleStopEnrollmentActionState: StopEnrollmentActionState =
  Object.freeze({ status: "idle" });
export const idleResumeEnrollmentActionState: ResumeEnrollmentActionState =
  Object.freeze({ status: "idle" });
