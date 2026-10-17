import type { TranscriptParseErrorCode } from "@provena/domain";

export type TranscriptActionErrorCode =
  | TranscriptParseErrorCode
  | "conflict"
  | "invalid_input"
  | "not_found"
  | "role_archived"
  | "storage_unavailable"
  | "unavailable";

export type TranscriptActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: TranscriptActionErrorCode; status: "error" }>
  | Readonly<{
      status: "success";
      versionNumber: number;
    }>;

export const idleTranscriptActionState: TranscriptActionState = Object.freeze({
  status: "idle",
});
