"use server";

import "server-only";

import { loadAgentConversationHead } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import {
  submitCandidateApproval,
  submitCandidateRejection,
  type CandidateDecisionSubmissionOptions,
} from "@/features/roles/candidate-decision-submission";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * PRO-587. Approve and Reject from a row in the chat's pack side panel. They
 * write exactly what the Sourcing tab's actions write, through the same doors,
 * fences, reasons and corrections; what is theirs is where the decision came
 * from. The form must name a version 5 context, the Member must be in the chat
 * pilot, and the conversation it names must be the Member's own and not
 * archived: a panel click is the Member's own action, so no proposal is
 * involved, and an archived chat is read, not decided in. Nothing here refreshes
 * a page: the chat is not the page that holds the counts, and the panel reads
 * its own.
 */
const conversationIdSchema = z.uuid();

const packOptions: CandidateDecisionSubmissionOptions = Object.freeze({
  allowedVersions: Object.freeze(["5"]),
  refresh: null,
});

type Submit = (
  formData: FormData,
  options: CandidateDecisionSubmissionOptions,
) => Promise<CandidateDecisionActionState>;

type ConversationRead = "decidable" | "refused" | "unavailable";

async function readOwnOpenConversation(
  actor: Readonly<{ authUserId: string; id: string }>,
  conversationId: string,
): Promise<ConversationRead> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadAgentConversationHead(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    });
    // The head door answers the owner alone, so anyone else's chat is not found.
    if (result.outcome === "loaded")
      return result.head.archivedAt === null ? "decidable" : "refused";
    return result.outcome === "invalid_request" ? "unavailable" : "refused";
  } catch {
    return "unavailable";
  } finally {
    await database?.close().catch(() => undefined);
  }
}

async function decideFromPack(
  formData: FormData,
  submit: Submit,
): Promise<CandidateDecisionActionState> {
  const named = formData.getAll("contextConversationId");
  const conversationId = conversationIdSchema.safeParse(named[0]);
  // A form of another surface's shape is refused before anything is read.
  if (
    named.length !== 1 ||
    !conversationId.success ||
    !packOptions.allowedVersions.includes(
      String(formData.get("contextSchemaVersion")),
    )
  )
    return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  await assertChatPilot(actor);
  const conversation = await readOwnOpenConversation(
    actor,
    conversationId.data,
  );
  if (conversation === "refused") return { status: "error", code: "forbidden" };
  if (conversation === "unavailable")
    return { status: "error", code: "unavailable" };
  return submit(formData, packOptions);
}

export async function approveCandidateFromPackAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return decideFromPack(formData, submitCandidateApproval);
}

export async function rejectCandidateFromPackAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return decideFromPack(formData, submitCandidateRejection);
}
