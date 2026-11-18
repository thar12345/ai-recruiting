import type { RoleTranscriptExtractionRefusal } from "@provena/application";

import type { TranscriptActionErrorCode } from "@/features/roles/role-brain/transcript-action-state";

export type ChatRoleTranscriptErrorCode =
  TranscriptActionErrorCode | "conversation_unavailable";

/**
 * How the Member's submit on the transcript card ended. A recorded transcript
 * whose extraction was not queued is a `success` that says so, never a plain
 * one, so the card cannot tell the Member the Role Brain is on its way.
 */
export type ChatRoleTranscriptActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: ChatRoleTranscriptErrorCode; status: "error" }>
  | Readonly<{
      extraction:
        | Readonly<{ kind: "generation" | "refinement" }>
        | Readonly<{
            code: RoleTranscriptExtractionRefusal;
            kind: "not_requested";
          }>;
      status: "success";
      transcript: Readonly<{
        id: string;
        versionNumber: number;
        wasReplayed: boolean;
      }>;
    }>;

export const idleChatRoleTranscriptActionState: ChatRoleTranscriptActionState =
  Object.freeze({ status: "idle" });
