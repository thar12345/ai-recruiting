/**
 * PRO-586. Saves the search an agent chat compiled from a ready brief as one
 * unapproved version of the Role's search, in the one thread this chat keeps for
 * that Role. The command checks everything it can before the database sees it;
 * the database checks the caller, the focus, the brief, the grounding and the
 * Role again under its locks. Nothing here approves a version or starts a run.
 */

import {
  sourcingChecklistSpecV2Schema,
  type SourcingChecklistSpecV2,
} from "@provena/contracts";

import { isUuid } from "./agent-conversation.ts";
import { renderSourcingChecklistV2Text } from "./sourcing-workspace.ts";

export const agentSourcingSearchMaximumPromptTextLength = 1_500;

export type AgentSourcingSearchActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/** What the database is asked to write: the spec and its two stored texts. */
export type SaveAgentSourcingSearchPortCommand = AgentSourcingSearchActor &
  Readonly<{
    briefId: string;
    briefVersionNumber: number;
    conversationId: string;
    correlationId: string;
    criteriaDisplayText: string;
    filtersDisplayText: string;
    promptText: string;
    roleId: string;
    spec: SourcingChecklistSpecV2;
    /** The running `sourcing_propose_search` call that saves the version. */
    toolCallId: string;
  }>;

export const agentSourcingSearchRefusals = Object.freeze([
  "actor_forbidden",
  "brief_changed",
  "company_ungrounded",
  "conversation_archived",
  "invalid_request",
  "not_found",
  "role_brain_not_approved",
  "role_locked",
  "role_not_active",
  "role_not_in_focus",
  "run_active",
  "stale",
  "thread_limit",
] as const);
export type AgentSourcingSearchRefusal =
  (typeof agentSourcingSearchRefusals)[number];

export type SaveAgentSourcingSearchPortOutcome =
  | Readonly<{
      lockVersion: bigint;
      outcome: "replayed" | "saved";
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ outcome: AgentSourcingSearchRefusal }>;

export interface AgentSourcingSearchPort {
  saveAgentSourcingSearch(
    command: SaveAgentSourcingSearchPortCommand,
  ): Promise<SaveAgentSourcingSearchPortOutcome>;
}

export type SaveAgentSourcingSearchCommand = Omit<
  SaveAgentSourcingSearchPortCommand,
  "criteriaDisplayText" | "filtersDisplayText"
>;

export type SaveAgentSourcingSearchResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      replayed: boolean;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ error: AgentSourcingSearchRefusal; ok: false }>;

function refusal(error: AgentSourcingSearchRefusal) {
  return Object.freeze({ error, ok: false as const });
}

export async function saveAgentSourcingSearch(
  port: AgentSourcingSearchPort,
  command: SaveAgentSourcingSearchCommand,
): Promise<SaveAgentSourcingSearchResult> {
  if (
    !isUuid(command.actorMemberId) ||
    !isUuid(command.actorAuthUserId) ||
    !isUuid(command.conversationId) ||
    !isUuid(command.roleId) ||
    !isUuid(command.briefId) ||
    !isUuid(command.toolCallId) ||
    !isUuid(command.correlationId) ||
    !Number.isSafeInteger(command.briefVersionNumber) ||
    command.briefVersionNumber < 1 ||
    command.promptText.trim() === "" ||
    command.promptText.length > agentSourcingSearchMaximumPromptTextLength
  ) {
    return refusal("invalid_request");
  }
  const spec = sourcingChecklistSpecV2Schema.safeParse(command.spec);
  if (!spec.success) return refusal("invalid_request");

  const saved = await port.saveAgentSourcingSearch({
    ...command,
    ...renderSourcingChecklistV2Text(spec.data),
    spec: spec.data,
  });
  if (saved.outcome === "saved" || saved.outcome === "replayed") {
    return Object.freeze({
      lockVersion: saved.lockVersion,
      ok: true as const,
      replayed: saved.outcome === "replayed",
      strategyId: saved.strategyId,
      versionId: saved.versionId,
      versionNumber: saved.versionNumber,
    });
  }
  return refusal(saved.outcome);
}
