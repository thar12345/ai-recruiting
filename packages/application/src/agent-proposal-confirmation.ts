/**
 * Confirming a proposed action: the door the model must never reach. It is
 * exported as the `@provena/application/agent-proposal-confirmation` subpath
 * and not from the package root, so a lint rule can name the one import path
 * that leads here. Only the tool package's `src/confirmation/` and the database
 * adapter import it; no tool, route or runtime does.
 *
 * The database owns the rules (the hash the confirmation is bound to, the
 * single confirm click with its 60 second lease, the owner-only checks); these
 * commands only refuse malformed input before a port call.
 */

import {
  isActor,
  isMember,
  isUuid,
  jsonWithin,
  type AgentConversationActor,
  type AgentJsonObject,
} from "./agent-conversation.ts";
import {
  agentProposedActionLimits,
  isObject,
  proposalItemKeyPattern,
  proposalSettleStatuses,
  type ProposalSettleStatus,
  type ProposedActionStatus,
} from "./agent-proposed-action.ts";

const outcomeCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;

type Refusal<Outcome extends string> = Readonly<{ outcome: Outcome }>;
type ActorRefusal = Refusal<
  "actor_forbidden" | "invalid_request" | "not_found"
>;

const invalid = Object.freeze({ outcome: "invalid_request" as const });

export type BeginAgentProposedActionCommand = AgentConversationActor &
  Readonly<{
    /** Minted by the card, once per mount; the same key is the same click. */
    confirmKey: string;
    /** Batch items the Member left out; empty for a single action. */
    excludedItemKeys: readonly string[];
    /** The hash the card showed. Another one is stale, whatever the payload. */
    expectedPayloadSha256: string;
    proposalId: string;
  }>;

export type BeginAgentProposedActionResult =
  | Readonly<{
      /** When the first confirm began; every attempt shares it. */
      confirmedAt: Date;
      outcome: "begun";
      /** The payload without the excluded items: what to execute. */
      payload: AgentJsonObject;
      toolName: string;
      toolVersion: number;
    }>
  /** A proposal that already ended answers with how: replayed for the same click. */
  | Readonly<{
      confirmedAt: Date | null;
      outcome: "already_settled" | "replayed";
      outcomeCode: string | null;
      result: AgentJsonObject | null;
      status: ProposedActionStatus;
    }>
  | Readonly<{
      outcome: "conversation_archived" | "expired" | "in_progress" | "stale";
      status: ProposedActionStatus | null;
    }>
  | ActorRefusal;

export type SettleAgentProposedActionCommand = AgentConversationActor &
  Readonly<{
    confirmKey: string;
    correlationId: string;
    /** A lowercase token for how it ended. */
    outcomeCode: string;
    proposalId: string;
    /** Identifiers and counts only; at most 8 KiB. */
    result: AgentJsonObject | null;
    status: ProposalSettleStatus;
  }>;

export type SettleAgentProposedActionResult =
  | Readonly<{ outcome: "settled"; status: ProposalSettleStatus }>
  /** The click lost the proposal to a takeover, or it already ended. */
  | Readonly<{ outcome: "stale"; status: ProposedActionStatus | null }>
  | ActorRefusal;

export type LoadAgentProposedActionOriginCommand = AgentConversationActor &
  Readonly<{ proposalId: string }>;

/** What the proposal row itself names; never the payload or the display. */
export type AgentProposedActionOrigin = Readonly<{
  conversationId: string;
  /** The tool call whose result is the proposal. */
  toolCallId: string;
  /** The agent turn the proposal was made in. */
  turnId: string;
}>;

export type LoadAgentProposedActionOriginResult =
  | Readonly<{ origin: AgentProposedActionOrigin; outcome: "loaded" }>
  | ActorRefusal;

export interface AgentProposalConfirmationPort {
  /**
   * Where the proposal row was written, for the owner only. Read before a
   * confirmation begins, so an executor can hold a payload to the chat, turn
   * and tool call the row belongs to without trusting the payload's own claim.
   */
  readonly loadAgentProposedActionOrigin: (
    command: LoadAgentProposedActionOriginCommand,
  ) => Promise<LoadAgentProposedActionOriginResult>;
  readonly beginAgentProposedAction: (
    command: BeginAgentProposedActionCommand,
  ) => Promise<BeginAgentProposedActionResult>;
  readonly settleAgentProposedAction: (
    command: SettleAgentProposedActionCommand,
  ) => Promise<SettleAgentProposedActionResult>;
}

function areItemKeys(keys: readonly string[]): boolean {
  return (
    Array.isArray(keys) &&
    keys.length <= agentProposedActionLimits.excludedItemsMaximum &&
    keys.every(
      (key) => typeof key === "string" && proposalItemKeyPattern.test(key),
    ) &&
    new Set(keys).size === keys.length
  );
}

export async function beginAgentProposedAction(
  port: Pick<AgentProposalConfirmationPort, "beginAgentProposedAction">,
  command: BeginAgentProposedActionCommand,
): Promise<BeginAgentProposedActionResult> {
  if (
    !isActor(command) ||
    !isUuid(command.proposalId) ||
    !isUuid(command.confirmKey) ||
    typeof command.expectedPayloadSha256 !== "string" ||
    !sha256Pattern.test(command.expectedPayloadSha256) ||
    !areItemKeys(command.excludedItemKeys)
  )
    return invalid;
  return port.beginAgentProposedAction(command);
}

export async function loadAgentProposedActionOrigin(
  port: Pick<AgentProposalConfirmationPort, "loadAgentProposedActionOrigin">,
  command: LoadAgentProposedActionOriginCommand,
): Promise<LoadAgentProposedActionOriginResult> {
  if (!isActor(command) || !isUuid(command.proposalId)) return invalid;
  return port.loadAgentProposedActionOrigin(command);
}

export async function settleAgentProposedAction(
  port: Pick<AgentProposalConfirmationPort, "settleAgentProposedAction">,
  command: SettleAgentProposedActionCommand,
): Promise<SettleAgentProposedActionResult> {
  if (
    !isActor(command) ||
    !isUuid(command.proposalId) ||
    !isUuid(command.confirmKey) ||
    !isUuid(command.correlationId) ||
    !isMember(proposalSettleStatuses, command.status) ||
    typeof command.outcomeCode !== "string" ||
    !outcomeCodePattern.test(command.outcomeCode) ||
    (command.result !== null &&
      (!isObject(command.result) ||
        !jsonWithin(
          command.result,
          agentProposedActionLimits.resultJsonMaximumBytes,
        )))
  )
    return invalid;
  return port.settleAgentProposedAction(command);
}
