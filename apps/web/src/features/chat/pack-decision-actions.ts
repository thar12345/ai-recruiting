"use server";

import "server-only";

import {
  loadAgentConversationHead,
  loadSourcingDuplicateDecisionRows,
  verifyAgentPackProvenance,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import { duplicatePackDecisionFields } from "@/features/roles/candidate-decision-context";
import {
  submitCandidateApproval,
  submitCandidateRejection,
  type CandidateDecisionSubmissionOptions,
} from "@/features/roles/candidate-decision-submission";
import {
  submitCandidateSwitchToApproved,
  submitCandidateSwitchToRejected,
} from "@/features/roles/candidate-decision-switch-submission";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * PRO-587. Approve and Reject from a row in the chat's pack side panel. They
 * write exactly what the Sourcing tab's actions write, through the same doors,
 * fences, reasons and corrections; what is theirs is where the decision came
 * from. The form must name a version 5 context, the Member must be in the chat
 * pilot, and the conversation it names must be the Member's own and not
 * archived: a panel click is the Member's own action, so no proposal is
 * involved, and an archived chat is read, not decided in. The context's turn
 * and tool call are the form's word, and the panel's place is a URL the Member
 * can edit, so before anything is written the chat's own record must show that
 * pack at that call, in that turn (`verifyAgentPackProvenance`); a form that
 * claims otherwise is refused as `forbidden`. A repeat also has to resolve to
 * the earlier review row it submits. The panel reloads itself after a save.
 *
 * PRO-527. Changing a decided candidate to approved or rejected goes through
 * the same checks, and then through the switch doors instead of the decide
 * doors. A switch is never an agent proposal and is not a keyboard shortcut.
 */
const idSchema = z.uuid();
const duplicateDecisionSchema = z.strictObject({
  packId: idSchema,
  packResultId: idSchema,
  targetResultId: idSchema,
  targetRunId: idSchema,
});
type DuplicateDecision = z.infer<typeof duplicateDecisionSchema>;

const packOptions: CandidateDecisionSubmissionOptions = Object.freeze({
  allowedVersions: Object.freeze(["5"]),
});

type Submit = (
  formData: FormData,
  options: CandidateDecisionSubmissionOptions,
) => Promise<CandidateDecisionActionState>;

type Decidable = "decidable" | "refused" | "unavailable";

/** Where the decision claims to come from: the chat, the pack and the card. */
type Claim = Readonly<{
  conversationId: string;
  packId: string;
  roleId: string;
  toolCallId: string;
  turnId: string;
}>;

async function readDecidable(
  actor: Readonly<{ authUserId: string; id: string }>,
  claim: Claim,
  duplicate: DuplicateDecision | null,
): Promise<Decidable> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const identity = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await loadAgentConversationHead(database, {
      ...identity,
      conversationId: claim.conversationId,
    });
    // The head door answers the owner alone, so anyone else's chat is not found.
    if (result.outcome !== "loaded")
      return result.outcome === "invalid_request" ? "unavailable" : "refused";
    if (result.head.archivedAt !== null) return "refused";
    const provenance = await verifyAgentPackProvenance(database, {
      ...identity,
      ...claim,
    });
    if (provenance.outcome !== "bound")
      return provenance.outcome === "invalid_request"
        ? "unavailable"
        : "refused";
    if (duplicate === null) return "decidable";
    const target = await loadSourcingDuplicateDecisionRows(database, {
      ...identity,
      resultIds: [duplicate.packResultId],
      roleId: claim.roleId,
      runId: claim.packId,
    });
    if (target.outcome !== "loaded")
      return target.outcome === "invalid_request" ? "unavailable" : "refused";
    return target.rows.some(
      (row) =>
        row.resultId === duplicate.packResultId.toLowerCase() &&
        row.decisionResultId === duplicate.targetResultId.toLowerCase() &&
        row.decisionRunId === duplicate.targetRunId.toLowerCase(),
    )
      ? "decidable"
      : "refused";
  } catch {
    return "unavailable";
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** The one value a form field holds, or undefined when it is missing or repeated. */
function single(formData: FormData, name: string): string | undefined {
  const values = formData.getAll(name);
  return values.length === 1 && typeof values[0] === "string"
    ? values[0]
    : undefined;
}

async function decideFromPack(
  formData: FormData,
  submit: Submit,
): Promise<CandidateDecisionActionState> {
  const usesDuplicate =
    formData.has(duplicatePackDecisionFields.packId) ||
    formData.has(duplicatePackDecisionFields.resultId);
  let duplicate: DuplicateDecision | null = null;
  if (usesDuplicate) {
    const parsed = duplicateDecisionSchema.safeParse({
      packId: single(formData, duplicatePackDecisionFields.packId),
      packResultId: single(formData, duplicatePackDecisionFields.resultId),
      targetResultId: single(formData, "resultId"),
      targetRunId: single(formData, "runId"),
    });
    if (!parsed.success) return { status: "error", code: "invalid" };
    duplicate = parsed.data;
  }
  const claim = {
    conversationId: idSchema.safeParse(
      single(formData, "contextConversationId"),
    ),
    packId: idSchema.safeParse(duplicate?.packId ?? single(formData, "runId")),
    roleId: idSchema.safeParse(single(formData, "roleId")),
    toolCallId: idSchema.safeParse(single(formData, "contextToolCallId")),
    turnId: idSchema.safeParse(single(formData, "contextTurnId")),
  };
  // A form of another surface's shape is refused before anything is read.
  if (
    !claim.conversationId.success ||
    !claim.packId.success ||
    !claim.roleId.success ||
    !claim.toolCallId.success ||
    !claim.turnId.success ||
    !packOptions.allowedVersions.includes(
      String(formData.get("contextSchemaVersion")),
    )
  )
    return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  const decidable = await readDecidable(
    actor,
    {
      conversationId: claim.conversationId.data,
      packId: claim.packId.data,
      roleId: claim.roleId.data,
      toolCallId: claim.toolCallId.data,
      turnId: claim.turnId.data,
    },
    duplicate,
  );
  if (decidable === "refused") return { status: "error", code: "forbidden" };
  if (decidable === "unavailable")
    return { status: "error", code: "unavailable" };
  formData.delete(duplicatePackDecisionFields.packId);
  formData.delete(duplicatePackDecisionFields.resultId);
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

export async function switchCandidateToApprovedFromPackAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return decideFromPack(formData, submitCandidateSwitchToApproved);
}

export async function switchCandidateToRejectedFromPackAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return decideFromPack(formData, submitCandidateSwitchToRejected);
}
