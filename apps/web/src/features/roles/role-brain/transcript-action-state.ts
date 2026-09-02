import type { TranscriptParseErrorCode } from "@provena/domain";

export type TranscriptActionErrorCode =
  | TranscriptParseErrorCode
  | "conflict"
  | "invalid_input"
  | "not_found"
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
