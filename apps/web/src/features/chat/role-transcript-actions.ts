"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadAgentConversationHead,
  submitRoleTranscriptForExtraction,
} from "@provena/application";
import { transcriptMaximumBytes } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import type {
  ChatRoleTranscriptActionState,
  ChatRoleTranscriptErrorCode,
} from "@/features/chat/role-transcript-action-state";
import {
  exactFormData,
  executeDatabase,
  mapTranscriptCommandFailure,
  prepareTranscriptPaste,
  prepareTranscriptUpload,
} from "@/features/roles/role-brain/transcript-submission";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedA2OutboxWake } from "@/server/a2-outbox-wake";
import { removeTranscriptObject } from "@/server/role-brain-transcript-storage";

const idFields = {
  conversationId: z.uuid(),
  extractionKey: z.uuid(),
  roleId: z.uuid(),
  transcriptKey: z.uuid(),
};
const pasteKeys = new Set([...Object.keys(idFields), "transcriptText"]);
const uploadKeys = new Set([...Object.keys(idFields), "transcriptFile"]);
const idSchema = z.object(idFields).strict();
const pasteSchema = z
  .object({
    ...idFields,
    transcriptText: z.string().max(transcriptMaximumBytes + 1),
  })
  .strict();

function failed(
  code: ChatRoleTranscriptErrorCode,
): ChatRoleTranscriptActionState {
  return Object.freeze({ code, status: "error" });
}

type Submission = Readonly<{
  conversationId: string;
  extractionKey: string;
  roleId: string;
  source:
    | Readonly<{ file: File; kind: "upload" }>
    | Readonly<{ kind: "paste"; text: string }>;
  transcriptKey: string;
}>;

/** The form of one paste or one upload, with exactly its keys, or null. */
function readSubmission(formData: FormData): Submission | null {
  if (formData.has("transcriptFile")) {
    const exact = exactFormData(formData, uploadKeys);
    if (exact === null) return null;
    const { transcriptFile: file, ...fields } = exact;
    const ids = idSchema.safeParse(fields);
    return ids.success && file instanceof File
      ? { ...ids.data, source: { file, kind: "upload" } }
      : null;
  }
  const form = pasteSchema.safeParse(exactFormData(formData, pasteKeys));
  if (!form.success) return null;
  const { transcriptText, ...ids } = form.data;
  return { ...ids, source: { kind: "paste", text: transcriptText } };
}

/**
 * The Member's own, live conversation. The head door answers its owner alone,
 * so a teammate's chat and an unknown one are both not found, and an archived
 * chat takes no more submissions.
 */
async function ownLiveConversation(
  actor: Readonly<{ authUserId: string; id: string }>,
  conversationId: string,
): Promise<"live" | "refused" | "unavailable"> {
  const head = await executeDatabase((database) =>
    loadAgentConversationHead(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    }),
  );
  if (head === null || head.outcome === "invalid_request") return "unavailable";
  if (head.outcome !== "loaded" || head.head.archivedAt !== null) {
    return "refused";
  }
  return "live";
}

/**
 * The Member's submit on a chat transcript card: record the transcript as a new
 * version of the Role, then queue the Role Brain extraction it calls for. The
 * transcript text goes from the form to the record door and, for a file, to
 * private Storage, and nowhere else: it is not a chat message, a tool input or
 * a result, and the agent is never told it. Submitting is the Member's own
 * confirmation, so there is no proposal. Every door rechecks the Member and the
 * Role; the checks here only refuse earlier.
 */
export async function submitChatRoleTranscriptAction(
  _previousState: ChatRoleTranscriptActionState,
  formData: FormData,
): Promise<ChatRoleTranscriptActionState> {
  const actor = await requireActiveMember();
  await assertChatPilot(actor);

  const submission = readSubmission(formData);
  if (submission === null) return failed("invalid_input");
  const { conversationId, extractionKey, roleId, source, transcriptKey } =
    submission;

  const conversation = await ownLiveConversation(actor, conversationId);
  if (conversation === "unavailable") return failed("unavailable");
  if (conversation === "refused") return failed("conversation_unavailable");

  const prepared =
    source.kind === "upload"
      ? await prepareTranscriptUpload({ actor, file: source.file, roleId })
      : await prepareTranscriptPaste(source.text);
  if (!prepared.ok) return failed(prepared.code);

  const correlationId = randomUUID();
  const result = await executeDatabase((database) =>
    submitRoleTranscriptForExtraction(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      artifact: prepared.transcript.artifact,
      callOccurredAt: null,
      capturedAt: new Date(),
      contentChecksum: prepared.transcript.contentChecksum,
      correlationId,
      extractionIdempotencyKey: extractionKey,
      idempotencyKey: transcriptKey,
      lines: prepared.transcript.lines,
      rawText: prepared.transcript.rawText,
      roleId,
      sourceKind: prepared.transcript.sourceKind,
    }),
  );
  if (
    prepared.storedObject !== null &&
    (result === null || !result.ok || result.transcript.wasReplayed)
  ) {
    await removeTranscriptObject(prepared.storedObject);
  }
  if (result === null) return failed("unavailable");
  if (!result.ok) return mapTranscriptCommandFailure(result.error);

  const { extraction, transcript } = result;
  if (extraction.kind !== "not_requested") {
    scheduleCommittedA2OutboxWake({
      correlationId,
      outboxEventId: extraction.outboxEventId,
    });
  }
  revalidatePath(`/roles/${roleId}`);
  return Object.freeze({
    extraction:
      extraction.kind === "not_requested"
        ? Object.freeze({
            code: extraction.code,
            kind: "not_requested" as const,
          })
        : Object.freeze({ kind: extraction.kind }),
    status: "success",
    transcript: Object.freeze({
      id: transcript.id,
      versionNumber: transcript.versionNumber,
      wasReplayed: transcript.wasReplayed,
    }),
  });
}
