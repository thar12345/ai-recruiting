/**
 * Proposed actions: the agent proposes, one Member confirms. The database owns
 * the rules (the hash the confirmation is bound to, the 30 minute life, the
 * single confirm click with its lease, the owner-only checks); these commands
 * only refuse malformed input before a port call. The SQL checks mirror the
 * vocabularies and limits exported here.
 *
 * The write side is split on purpose. A tool can only propose
 * (`AgentProposalCreationPort`). The card reads and dismisses through
 * `AgentProposalCardPort`. Confirming lives in its own module,
 * `agent-proposal-confirmation.ts`, exported as the
 * `@provena/application/agent-proposal-confirmation` subpath and not from the
 * package root: only the tool package's confirmation subpath and the database
 * adapter import it, so the model has no path to the confirm door.
 */

import {
  integerBetween,
  isActor,
  isLockVersion,
  isMember,
  isUuid,
  jsonWithin,
  type AgentConversationActor,
  type AgentJsonObject,
} from "./agent-conversation.ts";

export const proposalConfirmTiers = [
  "spend",
  "reach_people",
  "hard_to_undo",
  "candidate_decision",
] as const;
export type ProposalConfirmTier = (typeof proposalConfirmTiers)[number];

export const proposedActionStatuses = [
  "pending",
  "confirming",
  "executed",
  "partially_executed",
  "failed",
  "stale",
  "expired",
  "dismissed",
  "cancelled",
] as const;
export type ProposedActionStatus = (typeof proposedActionStatuses)[number];

/** What an executor can settle a confirming proposal as. */
export const proposalSettleStatuses = [
  "executed",
  "partially_executed",
  "failed",
  "stale",
] as const;
export type ProposalSettleStatus = (typeof proposalSettleStatuses)[number];

export const agentProposedActionLimits = Object.freeze({
  bindingsMaximum: 20,
  confirmLeaseSeconds: 60,
  displayJsonMaximumBytes: 16 * 1024,
  excludedItemsMaximum: 100,
  itemsMaximum: 100,
  lifetimeMinutes: 30,
  payloadJsonMaximumBytes: 64 * 1024,
  resultJsonMaximumBytes: 8 * 1024,
});

/** Keys of batch items and of the excluded ones: short lowercase tokens. */
export const proposalItemKeyPattern = /^[a-z0-9_-]{1,64}$/u;

type Refusal<Outcome extends string> = Readonly<{ outcome: Outcome }>;
type ActorRefusal = Refusal<
  "actor_forbidden" | "invalid_request" | "not_found"
>;

// ---------------------------------------------------------------------------
// Create (the tool host)
// ---------------------------------------------------------------------------

export type CreateAgentProposedActionCommand = AgentConversationActor &
  Readonly<{
    /** What the card shows about each resource the payload was drawn from. */
    bindingsJson: readonly AgentJsonObject[];
    /** What the card draws; never executed. */
    displayJson: AgentJsonObject;
    /** What a confirmation executes. A batch carries `items` with unique keys. */
    payloadJson: AgentJsonObject;
    runnerToken: string;
    tier: ProposalConfirmTier;
    toolCallId: string;
    turnId: string;
  }>;

export type CreateAgentProposedActionResult =
  | Readonly<{
      expiresAt: Date;
      outcome: "created" | "replayed";
      /** SHA-256 of the payload, computed by the database. */
      payloadSha256: string;
      proposalId: string;
    }>
  | Refusal<
      | "actor_forbidden"
      | "idempotency_conflict"
      | "invalid_request"
      | "not_found"
      | "stale"
    >;

export interface AgentProposalCreationPort {
  readonly createAgentProposedAction: (
    command: CreateAgentProposedActionCommand,
  ) => Promise<CreateAgentProposedActionResult>;
}

// ---------------------------------------------------------------------------
// Load and dismiss (the card)
// ---------------------------------------------------------------------------

export type LoadAgentProposedActionCommand = AgentConversationActor &
  Readonly<{ proposalId: string }>;

/** The card's live state. Never carries the payload or the display. */
export type AgentProposedActionState = Readonly<{
  canConfirm: boolean;
  conversationId: string;
  excludedItemKeys: readonly string[];
  expiresAt: Date;
  items: readonly Readonly<{ key: string }>[];
  /** A base-10 string; bigint does not survive JSON. */
  lockVersion: string;
  outcomeCode: string | null;
  payloadSha256: string;
  proposalId: string;
  result: AgentJsonObject | null;
  /** The database clock when it answered, so a countdown ignores the browser's. */
  serverNow: Date;
  status: ProposedActionStatus;
  tier: ProposalConfirmTier;
  /** The tool call whose result is the proposal, as the proposal row names it. */
  toolCallId: string;
  toolName: string;
  toolVersion: number;
  /** The agent turn the proposal was made in, as the proposal row names it. */
  turnId: string;
}>;

export type LoadAgentProposedActionResult =
  | Readonly<{ outcome: "loaded"; proposal: AgentProposedActionState }>
  | ActorRefusal;

export type DismissAgentProposedActionCommand = AgentConversationActor &
  Readonly<{
    correlationId: string;
    /** The version the card read, as a base-10 string. */
    expectedLockVersion: string;
    proposalId: string;
  }>;

export type DismissAgentProposedActionResult =
  | Readonly<{
      lockVersion: string;
      outcome:
        | "already_settled"
        | "conflict"
        | "dismissed"
        | "expired"
        | "in_progress";
      status: ProposedActionStatus;
    }>
  | ActorRefusal;

export interface AgentProposalCardPort {
  readonly loadAgentProposedAction: (
    command: LoadAgentProposedActionCommand,
  ) => Promise<LoadAgentProposedActionResult>;
  readonly dismissAgentProposedAction: (
    command: DismissAgentProposedActionCommand,
  ) => Promise<DismissAgentProposedActionResult>;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const invalid = Object.freeze({ outcome: "invalid_request" as const });

export function isObject(value: unknown): value is AgentJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Batch items need unique keys; a payload without `items` is a single action. */
function hasValidItems(payload: AgentJsonObject): boolean {
  const items = payload.items;
  if (items === undefined) return true;
  if (
    !Array.isArray(items) ||
    !integerBetween(items.length, 1, agentProposedActionLimits.itemsMaximum)
  )
    return false;
  const keys = new Set<string>();
  for (const item of items as readonly unknown[]) {
    if (!isObject(item) || typeof item.key !== "string") return false;
    if (!proposalItemKeyPattern.test(item.key)) return false;
    keys.add(item.key);
  }
  return keys.size === items.length;
}

export async function createAgentProposedAction(
  port: AgentProposalCreationPort,
  command: CreateAgentProposedActionCommand,
): Promise<CreateAgentProposedActionResult> {
  if (
    !isActor(command) ||
    !isUuid(command.turnId) ||
    !isUuid(command.runnerToken) ||
    !isUuid(command.toolCallId) ||
    !isMember(proposalConfirmTiers, command.tier) ||
    !isObject(command.payloadJson) ||
    !jsonWithin(
      command.payloadJson,
      agentProposedActionLimits.payloadJsonMaximumBytes,
    ) ||
    !hasValidItems(command.payloadJson) ||
    !isObject(command.displayJson) ||
    !jsonWithin(
      command.displayJson,
      agentProposedActionLimits.displayJsonMaximumBytes,
    ) ||
    !Array.isArray(command.bindingsJson) ||
    command.bindingsJson.length > agentProposedActionLimits.bindingsMaximum ||
    !command.bindingsJson.every(isObject) ||
    !jsonWithin(
      command.bindingsJson,
      agentProposedActionLimits.payloadJsonMaximumBytes,
    )
  )
    return invalid;
  return port.createAgentProposedAction(command);
}

export async function loadAgentProposedAction(
  port: Pick<AgentProposalCardPort, "loadAgentProposedAction">,
  command: LoadAgentProposedActionCommand,
): Promise<LoadAgentProposedActionResult> {
  if (!isActor(command) || !isUuid(command.proposalId)) return invalid;
  return port.loadAgentProposedAction(command);
}

export async function dismissAgentProposedAction(
  port: Pick<AgentProposalCardPort, "dismissAgentProposedAction">,
  command: DismissAgentProposedActionCommand,
): Promise<DismissAgentProposedActionResult> {
  if (
    !isActor(command) ||
    !isUuid(command.proposalId) ||
    !isUuid(command.correlationId) ||
    !isLockVersion(command.expectedLockVersion)
  )
    return invalid;
  return port.dismissAgentProposedAction(command);
}
