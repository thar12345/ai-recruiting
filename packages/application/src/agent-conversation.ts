/**
 * Chat conversations, turns, messages and tool calls. The database owns the
 * rules (one running turn per conversation, per-Member limits, the runner
 * fence); these commands only refuse malformed input before a port call, so a
 * bad request never reaches the protected doors. The SQL checks mirror the
 * vocabularies and limits exported here.
 */

import type { AiRunCost } from "@provena/domain";

export type AgentConversationActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export const agentTurnStatuses = [
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type AgentTurnStatus = (typeof agentTurnStatuses)[number];

/** Closed causes of a failed turn. An interrupted turn has none. */
export const agentTurnErrorCodes = [
  "provider_authentication_failed",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "model_output_invalid",
  "turn_deadline_exceeded",
  "configuration_unavailable",
  "context_too_large",
] as const;
export type AgentTurnErrorCode = (typeof agentTurnErrorCodes)[number];

export const agentMessageAuthors = ["member", "assistant", "system"] as const;
export type AgentMessageAuthor = (typeof agentMessageAuthors)[number];

export const agentMessageStatuses = [
  "streaming",
  "complete",
  "cancelled",
] as const;
export type AgentMessageStatus = (typeof agentMessageStatuses)[number];

export const agentToolTiers = [
  "read",
  "ai_work",
  "internal_edit",
  "stop",
  "spend",
  "reach_people",
  "hard_to_undo",
  "candidate_decision",
] as const;
export type AgentToolTier = (typeof agentToolTiers)[number];

export const agentToolCallStatuses = [
  "running",
  "ok",
  "proposed",
  "conflict",
  "refused",
  "unavailable",
  "cancelled",
] as const;
export type AgentToolCallStatus = (typeof agentToolCallStatuses)[number];

/** What a runner may settle a running call as. */
export type AgentToolCallSettledStatus = Exclude<
  AgentToolCallStatus,
  "running"
>;
const settledToolCallStatuses = agentToolCallStatuses.filter(
  (status): status is AgentToolCallSettledStatus => status !== "running",
);

export const agentToolPersonalData = ["none", "candidate", "contact"] as const;
export type AgentToolPersonalData = (typeof agentToolPersonalData)[number];

export const agentConversationVisibilities = ["private", "link"] as const;
export type AgentConversationVisibility =
  (typeof agentConversationVisibilities)[number];

export const agentTitleSources = ["agent", "member"] as const;
export type AgentTitleSource = (typeof agentTitleSources)[number];

export const agentFocusSources = ["member", "agent"] as const;
export type AgentFocusSource = (typeof agentFocusSources)[number];

export const agentConversationViews = ["recent", "archived"] as const;
export type AgentConversationView = (typeof agentConversationViews)[number];

export const agentConversationLimits = Object.freeze({
  displayJsonMaximumBytes: 32 * 1024,
  listPageMaximum: 50,
  loadPageMaximum: 200,
  memberMessageMaximumCharacters: 8_000,
  messageTextMaximumCharacters: 20_000,
  modelResultJsonMaximumBytes: 4 * 1024,
  providerStateJsonMaximumBytes: 64 * 1024,
  runningTurnsPerMember: 3,
  searchQueryMaximumCharacters: 200,
  stepsPerTurn: 8,
  subjectPeopleMaximum: 500,
  titleMaximumCharacters: 120,
  tokensPerStepMaximum: 100_000_000,
  toolCallsPerTurn: 16,
  toolInputJsonMaximumBytes: 16 * 1024,
  toolResultJsonMaximumBytes: 256 * 1024,
  turnLeaseSeconds: 330,
  turnRequestWindowMinutes: 10,
  turnRequestsPerWindow: 30,
  contextFullTurnsMaximum: 10,
  contextTurnsMaximum: 50,
  costMicroUsdPerStepMaximum: 1_000_000_000_000,
});

export type AgentJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly AgentJsonValue[]
  | { readonly [key: string]: AgentJsonValue };
export type AgentJsonObject = { readonly [key: string]: AgentJsonValue };

type Refusal<Outcome extends string> = Readonly<{ outcome: Outcome }>;
type ActorRefusal = Refusal<
  "actor_forbidden" | "invalid_request" | "not_found"
>;

/** The pair of runner-fenced writes' common refusals. */
type RunnerRefusal = Refusal<
  "actor_forbidden" | "invalid_request" | "not_found" | "stale"
>;

// ---------------------------------------------------------------------------
// Turn doors
// ---------------------------------------------------------------------------

export type RequestAgentTurnCommand = AgentConversationActor &
  Readonly<{
    correlationId: string;
    /** Existing conversation of the requester; null starts a new one. */
    conversationId: string | null;
    /** Only a new conversation sets a focus, or it must equal the current one. */
    focusCompanyId: string | null;
    focusRoleId: string | null;
    idempotencyKey: string;
    /** The Member's words, 1 to 8,000 characters; null when retrying. */
    messageText: string | null;
    /** The latest failed, interrupted or cancelled turn to answer again. */
    retryOfTurnId: string | null;
  }>;

export type AgentTurnPrompt = Readonly<{
  model: string;
  provider: string;
  reasoningEffort: string | null;
  template: string;
  versionId: string;
}>;

export type RequestAgentTurnResult =
  | Readonly<{
      conversationId: string;
      leaseExpiresAt: Date;
      outcome: "started";
      prompt: AgentTurnPrompt;
      runnerToken: string;
      turnId: string;
      turnSequence: number;
    }>
  /** The same key and request again: it names the turn but starts no runner. */
  | Readonly<{
      conversationId: string;
      outcome: "replayed";
      turnId: string;
      turnSequence: number;
      turnStatus: AgentTurnStatus;
    }>
  | Refusal<
      | "actor_forbidden"
      | "conversation_archived"
      | "focus_not_found"
      | "idempotency_conflict"
      | "invalid_request"
      | "member_rate_limited"
      | "member_turn_limit"
      | "not_found"
      | "prompt_unavailable"
      | "retry_not_allowed"
      | "turn_in_progress"
    >;

export type RunnerTurnCommand = AgentConversationActor &
  Readonly<{ runnerToken: string; turnId: string }>;

export type RecordAgentTurnStepCommand = RunnerTurnCommand &
  Readonly<{
    assistantText: string;
    /** The step's priced cost. A step that is not final records `unknown`. */
    cost: AiRunCost;
    displayJson: AgentJsonValue | null;
    /** True when the step is finished: usage and the step count land once. */
    final: boolean;
    inputTokens: number;
    outputTokens: number;
    providerStateJson: AgentJsonValue | null;
    stepIndex: number;
  }>;

export type RecordAgentTurnStepResult =
  | Readonly<{
      messageId: string;
      messageOrdinal: number;
      outcome: "recorded";
    }>
  | RunnerRefusal
  | Refusal<"limit_reached">;

export type BeginAgentToolCallCommand = RunnerTurnCommand &
  Readonly<{
    inputJson: AgentJsonObject;
    personalData: AgentToolPersonalData;
    providerCallId: string;
    tier: AgentToolTier;
    /** The runner's id for the call; it is also the call's idempotency key. */
    toolCallId: string;
    toolName: string;
    toolVersion: number;
  }>;

export type BeginAgentToolCallResult =
  | Readonly<{
      outcome: "begun" | "replayed";
      toolCallId: string;
      toolCallOrdinal: number;
      toolCallStatus: AgentToolCallStatus;
    }>
  | RunnerRefusal
  | Refusal<"idempotency_conflict" | "limit_reached">;

export type SettleAgentToolCallCommand = RunnerTurnCommand &
  Readonly<{
    modelResultJson: AgentJsonValue | null;
    outcomeReason: string | null;
    resultJson: AgentJsonValue | null;
    resultKind: string | null;
    status: AgentToolCallSettledStatus;
    subjectPersonIds: readonly string[];
    toolCallId: string;
  }>;

export type SettleAgentToolCallResult =
  | Readonly<{
      outcome: "settled" | "already_settled";
      toolCallId: string;
      toolCallStatus: AgentToolCallStatus;
    }>
  | RunnerRefusal;

export type CompleteAgentTurnCommand = RunnerTurnCommand;
export type CompleteAgentTurnResult =
  Refusal<"completed" | "tool_call_open"> | RunnerRefusal;

export type FailAgentTurnCommand = RunnerTurnCommand &
  Readonly<{ errorCode: AgentTurnErrorCode }>;
export type FailAgentTurnResult = Refusal<"failed"> | RunnerRefusal;

export type LoadAgentTurnControlCommand = RunnerTurnCommand;
export type LoadAgentTurnControlResult =
  | Readonly<{ leaseExpiresAt: Date; outcome: "running" }>
  | Refusal<"stopped">
  | RunnerRefusal;

export type LoadAgentTurnContextCommand = RunnerTurnCommand &
  Readonly<{
    /** Earlier turns that keep provider state and tool payloads, 1 to 10. */
    fullTurns: number;
    /** Earlier turns read in all, 1 to 50. */
    maxTurns: number;
  }>;

export type AgentTurnContextMessage = Readonly<{
  author: "assistant";
  kind: "message";
  ordinal: number;
  /** Null outside the full window. The context builder never replays it. */
  providerState: AgentJsonValue | null;
  status: AgentMessageStatus;
  stepIndex: number;
  /** Cut to 600 characters outside the full window. */
  text: string;
}>;

export type AgentTurnContextToolCall = Readonly<{
  /** Null outside the full window. */
  input: AgentJsonObject | null;
  kind: "tool_call";
  /** The trimmed projection the model saw; null outside the full window. */
  modelResult: AgentJsonValue | null;
  ordinal: number;
  outcomeReason: string | null;
  providerCallId: string;
  resultKind: string | null;
  status: AgentToolCallStatus;
  toolName: string;
}>;

export type AgentTurnContextHistoryTurn = Readonly<{
  /** True for the newest turns, which keep their payloads. */
  full: boolean;
  /** Assistant steps and tool calls in ordinal order. */
  items: readonly (AgentTurnContextMessage | AgentTurnContextToolCall)[];
  /** The Member's words; a retried turn's words come from its retry. */
  memberText: string;
  sequence: number;
  status: AgentTurnStatus;
  turnId: string;
}>;

/**
 * A token-only line the database wrote to the conversation when a proposal or a
 * background job settled: ids and state words, never a name or a message.
 */
export type AgentTurnContextSystemNote = Readonly<{
  ordinal: number;
  text: string;
}>;

/** Everything the runner replays; never a tool call's full result. */
export type AgentTurnContext = Readonly<{
  conversation: Readonly<{
    companyId: string | null;
    companyName: string | null;
    id: string;
    roleId: string | null;
    roleTitle: string | null;
  }>;
  /** Earlier turns, newest first. */
  history: readonly AgentTurnContextHistoryTurn[];
  member: Readonly<{ displayName: string | null }>;
  /** The newest settle notes of the conversation, oldest first. */
  systemNotes: readonly AgentTurnContextSystemNote[];
  turn: Readonly<{
    id: string;
    /** The words this turn answers; a retry returns its chain's first turn's. */
    memberText: string;
    retryOfTurnId: string | null;
    sequence: number;
  }>;
}>;

export type LoadAgentTurnContextResult =
  | Readonly<{ context: AgentTurnContext; outcome: "loaded" }>
  | Refusal<"stopped">
  | RunnerRefusal;

export interface AgentTurnRunnerPort {
  readonly requestAgentTurn: (
    command: RequestAgentTurnCommand,
  ) => Promise<RequestAgentTurnResult>;
  readonly recordAgentTurnStep: (
    command: RecordAgentTurnStepCommand,
  ) => Promise<RecordAgentTurnStepResult>;
  readonly beginAgentToolCall: (
    command: BeginAgentToolCallCommand,
  ) => Promise<BeginAgentToolCallResult>;
  readonly settleAgentToolCall: (
    command: SettleAgentToolCallCommand,
  ) => Promise<SettleAgentToolCallResult>;
  readonly completeAgentTurn: (
    command: CompleteAgentTurnCommand,
  ) => Promise<CompleteAgentTurnResult>;
  readonly failAgentTurn: (
    command: FailAgentTurnCommand,
  ) => Promise<FailAgentTurnResult>;
  readonly loadAgentTurnControl: (
    command: LoadAgentTurnControlCommand,
  ) => Promise<LoadAgentTurnControlResult>;
  readonly loadAgentTurnContext: (
    command: LoadAgentTurnContextCommand,
  ) => Promise<LoadAgentTurnContextResult>;
}

// ---------------------------------------------------------------------------
// Conversation doors
// ---------------------------------------------------------------------------

export type StopAgentTurnCommand = AgentConversationActor &
  Readonly<{ correlationId: string; turnId: string }>;
export type StopAgentTurnResult =
  | Readonly<{
      outcome: "stopped" | "already_stopped" | "already_settled";
      turnStatus: AgentTurnStatus;
    }>
  | ActorRefusal;

export type LoadAgentConversationCommand = AgentConversationActor &
  Readonly<{
    /** Items strictly before this ordinal; null reads the newest. */
    beforeOrdinal: number | null;
    conversationId: string;
    limit: number;
  }>;

export type AgentConversationDetail = Readonly<{
  archivedAt: Date | null;
  companyId: string | null;
  createdAt: Date;
  focusSource: AgentFocusSource | null;
  id: string;
  isOwner: boolean;
  lastActivityAt: Date;
  /** A base-10 string; bigint does not survive JSON. */
  lockVersion: string;
  roleId: string | null;
  title: string | null;
  titleSource: AgentTitleSource | null;
  visibility: AgentConversationVisibility;
}>;

export type AgentTurnSummary = Readonly<{
  completedAt: Date | null;
  errorCode: AgentTurnErrorCode | null;
  id: string;
  retryOfTurnId: string | null;
  sequence: number;
  startedAt: Date;
  status: AgentTurnStatus;
  stepCount: number;
  toolCallCount: number;
}>;

export type AgentConversationMessageItem = Readonly<{
  author: AgentMessageAuthor;
  createdAt: Date;
  display: AgentJsonValue | null;
  id: string;
  kind: "message";
  ordinal: number;
  status: AgentMessageStatus;
  stepIndex: number | null;
  text: string;
  turnId: string;
}>;

/**
 * `redactedAt` is set once retention replaced the call's payloads; a redacted
 * call never carries a `result`, a checked person or a suppression flag.
 * `checkedPersonIds` are the people the call concerns that this load looked up,
 * and `suppressedPersonIds` those of them suppressed right now for the
 * conversation's Company (any Company when it has no focus). A person who is
 * not in `checkedPersonIds` was never checked, which is not the same as not
 * suppressed: a screen offers a contact action only for a checked person who
 * is not suppressed.
 */
export type AgentConversationToolCallItem = Readonly<{
  checkedPersonIds: readonly string[];
  completedAt: Date | null;
  id: string;
  kind: "tool_call";
  ordinal: number;
  outcomeReason: string | null;
  personalData: AgentToolPersonalData;
  redactedAt: Date | null;
  result: AgentJsonValue | null;
  resultKind: string | null;
  startedAt: Date;
  status: AgentToolCallStatus;
  suppressedPersonIds: readonly string[];
  tier: AgentToolTier;
  toolName: string;
  toolVersion: number;
  turnId: string;
}>;

export type AgentConversationItem =
  AgentConversationMessageItem | AgentConversationToolCallItem;

/** Never carries provider state, a tool call's input or the trimmed model result. */
export type AgentConversationPage = Readonly<{
  conversation: AgentConversationDetail;
  hasMore: boolean;
  items: readonly AgentConversationItem[];
  turns: readonly AgentTurnSummary[];
}>;

export type LoadAgentConversationResult =
  Readonly<{ outcome: "loaded"; page: AgentConversationPage }> | ActorRefusal;

export type LoadAgentConversationHeadCommand = AgentConversationActor &
  Readonly<{ conversationId: string }>;

/**
 * The owner's own conversation fields with no turns or messages. Reading it
 * writes nothing, unlike the page read, which advances last_viewed_at.
 */
export type AgentConversationHead = Readonly<{
  archivedAt: Date | null;
  companyId: string | null;
  focusSource: AgentFocusSource | null;
  id: string;
  /** A base-10 string; bigint does not survive JSON. */
  lockVersion: string;
  roleId: string | null;
  title: string | null;
  titleSource: AgentTitleSource | null;
  visibility: AgentConversationVisibility;
}>;
export type LoadAgentConversationHeadResult =
  Readonly<{ head: AgentConversationHead; outcome: "loaded" }> | ActorRefusal;

export type FindAgentConversationForRoleCommand = AgentConversationActor &
  Readonly<{ roleId: string }>;

/**
 * The actor's own newest chat about a Role that is not archived, or null when
 * there is none. Another Member's chat is never returned.
 */
export type FindAgentConversationForRoleResult =
  | Readonly<{ conversationId: string | null; outcome: "loaded" }>
  | Refusal<"actor_forbidden" | "invalid_request" | "role_not_found">;

export type LoadAgentTurnAuditCommand = AgentConversationActor &
  Readonly<{ turnId: string }>;

/**
 * One audit action a turn caused: by a tool call it ran (`tool_call`), or by a
 * confirmation of a proposal it made (`proposal`). It names what happened and
 * to what, never the before or after content of the row.
 */
export type AgentTurnAuditAction = Readonly<{
  action: string;
  occurredAt: Date;
  proposedActionId: string | null;
  resourceId: string | null;
  resourceType: string;
  toolCallId: string | null;
  via: "proposal" | "tool_call";
}>;

export const agentTurnAuditVias = ["tool_call", "proposal"] as const;

export type LoadAgentTurnAuditResult =
  | Readonly<{
      /** Oldest first, at most 200. */
      actions: readonly AgentTurnAuditAction[];
      outcome: "loaded";
    }>
  | ActorRefusal;

/**
 * Keyset cursor handed back by the previous page. The timestamp stays text as
 * the database printed it, because a Date would drop its microseconds and skip
 * conversations at a page boundary.
 */
export type AgentConversationCursor = Readonly<{
  id: string;
  lastActivityAt: string;
}>;

export type ListAgentConversationsCommand = AgentConversationActor &
  Readonly<{
    before: AgentConversationCursor | null;
    limit: number;
    /** Matches titles and the Member's own words, never assistant text. */
    query: string | null;
    view: AgentConversationView;
  }>;

export type AgentConversationListItem = Readonly<{
  archivedAt: Date | null;
  companyId: string | null;
  createdAt: Date;
  hasRunningTurn: boolean;
  id: string;
  lastActivityAt: Date;
  lockVersion: string;
  roleId: string | null;
  title: string | null;
  titleSource: AgentTitleSource | null;
  unread: boolean;
  visibility: AgentConversationVisibility;
}>;

export type ListAgentConversationsResult =
  | Readonly<{
      hasMore: boolean;
      items: readonly AgentConversationListItem[];
      /** Set exactly when hasMore is true. */
      nextCursor: AgentConversationCursor | null;
      outcome: "loaded";
    }>
  | Refusal<"actor_forbidden" | "invalid_request">;

type ConversationChangeCommand = AgentConversationActor &
  Readonly<{
    conversationId: string;
    correlationId: string;
    /** The version the Member saw, as a base-10 string. */
    expectedLockVersion: string;
  }>;

export type RenameAgentConversationCommand = ConversationChangeCommand &
  Readonly<{ source: AgentTitleSource; title: string }>;
export type RenameAgentConversationResult =
  | Readonly<{
      lockVersion: string;
      outcome: "renamed" | "unchanged" | "title_locked" | "conflict";
      title: string | null;
      titleSource: AgentTitleSource | null;
    }>
  | ActorRefusal;

export type ArchiveAgentConversationCommand = ConversationChangeCommand;
export type ArchiveAgentConversationResult =
  | Readonly<{
      lockVersion: string;
      outcome:
        "archived" | "already_archived" | "turn_in_progress" | "conflict";
    }>
  | ActorRefusal;

export type RestoreAgentConversationCommand = ConversationChangeCommand;
export type RestoreAgentConversationResult =
  | Readonly<{
      lockVersion: string;
      outcome: "restored" | "not_archived" | "conflict";
    }>
  | ActorRefusal;

export type SetAgentConversationFocusCommand = ConversationChangeCommand &
  Readonly<{
    /** Null clears the focus. */
    companyId: string | null;
    roleId: string | null;
    /** Required with a Company, null when clearing. */
    source: AgentFocusSource | null;
  }>;
export type SetAgentConversationFocusResult =
  | Readonly<{
      lockVersion: string;
      outcome: "focused" | "unchanged" | "focus_not_found" | "conflict";
    }>
  | ActorRefusal;

export type MarkAgentConversationViewedCommand = AgentConversationActor &
  Readonly<{ conversationId: string }>;
export type MarkAgentConversationViewedResult =
  Readonly<{ lastViewedAt: Date; outcome: "viewed" }> | ActorRefusal;

export type SetAgentConversationVisibilityCommand = ConversationChangeCommand &
  Readonly<{ visibility: AgentConversationVisibility }>;
export type SetAgentConversationVisibilityResult =
  | Readonly<{
      lockVersion: string;
      outcome: "updated" | "unchanged" | "conflict";
    }>
  | ActorRefusal;

/** The audit trail of one turn, read by the Member the turn answered. */
export interface AgentTurnAuditPort {
  readonly loadAgentTurnAudit: (
    command: LoadAgentTurnAuditCommand,
  ) => Promise<LoadAgentTurnAuditResult>;
}

export interface AgentConversationPort {
  readonly stopAgentTurn: (
    command: StopAgentTurnCommand,
  ) => Promise<StopAgentTurnResult>;
  readonly loadAgentConversation: (
    command: LoadAgentConversationCommand,
  ) => Promise<LoadAgentConversationResult>;
  readonly loadAgentConversationHead: (
    command: LoadAgentConversationHeadCommand,
  ) => Promise<LoadAgentConversationHeadResult>;
  readonly findAgentConversationForRole: (
    command: FindAgentConversationForRoleCommand,
  ) => Promise<FindAgentConversationForRoleResult>;
  readonly listAgentConversations: (
    command: ListAgentConversationsCommand,
  ) => Promise<ListAgentConversationsResult>;
  readonly renameAgentConversation: (
    command: RenameAgentConversationCommand,
  ) => Promise<RenameAgentConversationResult>;
  readonly archiveAgentConversation: (
    command: ArchiveAgentConversationCommand,
  ) => Promise<ArchiveAgentConversationResult>;
  readonly restoreAgentConversation: (
    command: RestoreAgentConversationCommand,
  ) => Promise<RestoreAgentConversationResult>;
  readonly setAgentConversationFocus: (
    command: SetAgentConversationFocusCommand,
  ) => Promise<SetAgentConversationFocusResult>;
  readonly markAgentConversationViewed: (
    command: MarkAgentConversationViewedCommand,
  ) => Promise<MarkAgentConversationViewedResult>;
  readonly setAgentConversationVisibility: (
    command: SetAgentConversationVisibilityCommand,
  ) => Promise<SetAgentConversationVisibilityResult>;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
/** The largest bigint, compared as text so no BigInt literal is needed. */
const maximumLockVersion = "9223372036854775807";
const toolNamePattern = /^[a-z][a-z0-9_]{2,63}$/u;
const outcomeReasonPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const maximumInteger = 2_147_483_647;
const encoder = new TextEncoder();

const invalid = Object.freeze({ outcome: "invalid_request" as const });

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function characters(value: string): number {
  return Array.from(value).length;
}

/**
 * The same normalization the doors apply: Unicode NFC, then the same four
 * trimmed characters as the doors' btrim (space, tab, carriage return, line
 * feed), not everything JavaScript's trim() treats as whitespace.
 */
function normalizedText(value: string): string {
  return value.normalize("NFC").replace(/^[ \t\r\n]+|[ \t\r\n]+$/gu, "");
}

/**
 * Text Postgres cannot store: U+0000 makes a text parameter or a jsonb cast
 * raise, and a lone surrogate is not valid UTF-8 or a valid JSON escape. No door
 * can see either, because the failure happens before the call, so this is the
 * guard. It follows the scrub in `sourcing-profile-text.ts`.
 */
const unstorableCharacters =
  /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

export function isStorableText(value: unknown): value is string {
  return typeof value === "string" && !unstorableCharacters.test(value);
}

function isOptionalStorableText(value: unknown): boolean {
  return value === null || isStorableText(value);
}

export function integerBetween(
  value: unknown,
  minimum: number,
  maximum: number,
) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

/** An amount only on a calculated step, within what one step may cost. */
function isValidStepCost(cost: AiRunCost): boolean {
  if (typeof cost !== "object" || cost === null) return false;
  if (cost.status === "calculated")
    return integerBetween(
      cost.costMicroUsd,
      0,
      agentConversationLimits.costMicroUsdPerStepMaximum,
    );
  return (
    (cost.status === "unpriced" || cost.status === "unknown") &&
    !("costMicroUsd" in cost)
  );
}

const timestampTextPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;

function isTimestampText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    timestampTextPattern.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

export function isLockVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    lockVersionPattern.test(value) &&
    (value.length < maximumLockVersion.length ||
      (value.length === maximumLockVersion.length &&
        value <= maximumLockVersion))
  );
}

function isJsonValue(value: unknown, depth = 0): value is AgentJsonValue {
  if (depth > 32) return false;
  if (typeof value === "string") return isStorableText(value);
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value))
    return value.every((entry) => isJsonValue(entry, depth + 1));
  if (typeof value !== "object") return false;
  return Object.entries(value).every(
    ([key, entry]) => isStorableText(key) && isJsonValue(entry, depth + 1),
  );
}

/**
 * The compact size. The database re-measures the stored form, which is a little
 * larger, and refuses what is still too big, so this only stops the obvious.
 */
export function jsonWithin(value: unknown, maximumBytes: number): boolean {
  return (
    isJsonValue(value) &&
    encoder.encode(JSON.stringify(value)).length <= maximumBytes
  );
}

function optionalJsonWithin(value: unknown, maximumBytes: number): boolean {
  return value === null || jsonWithin(value, maximumBytes);
}

export function isActor(command: AgentConversationActor): boolean {
  return isUuid(command.actorMemberId) && isUuid(command.actorAuthUserId);
}

function isRunnerCommand(command: RunnerTurnCommand): boolean {
  return (
    isActor(command) && isUuid(command.turnId) && isUuid(command.runnerToken)
  );
}

function isChangeCommand(command: ConversationChangeCommand): boolean {
  return (
    isActor(command) &&
    isUuid(command.conversationId) &&
    isUuid(command.correlationId) &&
    isLockVersion(command.expectedLockVersion)
  );
}

export function isMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): value is T {
  return allowed.includes(value as T);
}

// ---------------------------------------------------------------------------
// Commands, one per door
// ---------------------------------------------------------------------------

export async function requestAgentTurn(
  port: Pick<AgentTurnRunnerPort, "requestAgentTurn">,
  command: RequestAgentTurnCommand,
): Promise<RequestAgentTurnResult> {
  const text =
    command.messageText === null ? null : normalizedText(command.messageText);
  if (
    !isActor(command) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId) ||
    (command.conversationId !== null && !isUuid(command.conversationId)) ||
    (command.focusCompanyId !== null && !isUuid(command.focusCompanyId)) ||
    (command.focusRoleId !== null &&
      (!isUuid(command.focusRoleId) || command.focusCompanyId === null)) ||
    (command.retryOfTurnId !== null &&
      (!isUuid(command.retryOfTurnId) || command.conversationId === null)) ||
    (text === null) === (command.retryOfTurnId === null) ||
    (command.messageText !== null && !isStorableText(command.messageText)) ||
    (text !== null &&
      !integerBetween(
        characters(text),
        1,
        agentConversationLimits.memberMessageMaximumCharacters,
      ))
  )
    return invalid;
  return port.requestAgentTurn(command);
}

export async function recordAgentTurnStep(
  port: Pick<AgentTurnRunnerPort, "recordAgentTurnStep">,
  command: RecordAgentTurnStepCommand,
): Promise<RecordAgentTurnStepResult> {
  if (
    !isRunnerCommand(command) ||
    !integerBetween(command.stepIndex, 0, maximumInteger) ||
    typeof command.final !== "boolean" ||
    !isStorableText(command.assistantText) ||
    characters(command.assistantText) >
      agentConversationLimits.messageTextMaximumCharacters ||
    !integerBetween(
      command.inputTokens,
      0,
      agentConversationLimits.tokensPerStepMaximum,
    ) ||
    !integerBetween(
      command.outputTokens,
      0,
      agentConversationLimits.tokensPerStepMaximum,
    ) ||
    !isValidStepCost(command.cost) ||
    !optionalJsonWithin(
      command.displayJson,
      agentConversationLimits.displayJsonMaximumBytes,
    ) ||
    !optionalJsonWithin(
      command.providerStateJson,
      agentConversationLimits.providerStateJsonMaximumBytes,
    )
  )
    return invalid;
  return port.recordAgentTurnStep(command);
}

export async function beginAgentToolCall(
  port: Pick<AgentTurnRunnerPort, "beginAgentToolCall">,
  command: BeginAgentToolCallCommand,
): Promise<BeginAgentToolCallResult> {
  if (
    !isRunnerCommand(command) ||
    !isUuid(command.toolCallId) ||
    !isStorableText(command.providerCallId) ||
    !integerBetween(characters(command.providerCallId), 1, 255) ||
    typeof command.toolName !== "string" ||
    !toolNamePattern.test(command.toolName) ||
    !integerBetween(command.toolVersion, 1, maximumInteger) ||
    !isMember(agentToolTiers, command.tier) ||
    !isMember(agentToolPersonalData, command.personalData) ||
    typeof command.inputJson !== "object" ||
    command.inputJson === null ||
    Array.isArray(command.inputJson) ||
    !jsonWithin(
      command.inputJson,
      agentConversationLimits.toolInputJsonMaximumBytes,
    )
  )
    return invalid;
  return port.beginAgentToolCall(command);
}

export async function settleAgentToolCall(
  port: Pick<AgentTurnRunnerPort, "settleAgentToolCall">,
  command: SettleAgentToolCallCommand,
): Promise<SettleAgentToolCallResult> {
  if (
    !isRunnerCommand(command) ||
    !isUuid(command.toolCallId) ||
    !isMember(settledToolCallStatuses, command.status) ||
    (command.outcomeReason !== null &&
      !outcomeReasonPattern.test(command.outcomeReason)) ||
    (command.resultKind !== null &&
      !toolNamePattern.test(command.resultKind)) ||
    !optionalJsonWithin(
      command.resultJson,
      agentConversationLimits.toolResultJsonMaximumBytes,
    ) ||
    !optionalJsonWithin(
      command.modelResultJson,
      agentConversationLimits.modelResultJsonMaximumBytes,
    ) ||
    ((command.status === "ok" || command.status === "proposed") &&
      (command.resultKind === null ||
        command.resultJson === null ||
        command.modelResultJson === null)) ||
    !Array.isArray(command.subjectPersonIds) ||
    command.subjectPersonIds.length >
      agentConversationLimits.subjectPeopleMaximum ||
    !command.subjectPersonIds.every(isUuid)
  )
    return invalid;
  return port.settleAgentToolCall(command);
}

export async function completeAgentTurn(
  port: Pick<AgentTurnRunnerPort, "completeAgentTurn">,
  command: CompleteAgentTurnCommand,
): Promise<CompleteAgentTurnResult> {
  if (!isRunnerCommand(command)) return invalid;
  return port.completeAgentTurn(command);
}

export async function failAgentTurn(
  port: Pick<AgentTurnRunnerPort, "failAgentTurn">,
  command: FailAgentTurnCommand,
): Promise<FailAgentTurnResult> {
  if (
    !isRunnerCommand(command) ||
    !isMember(agentTurnErrorCodes, command.errorCode)
  )
    return invalid;
  return port.failAgentTurn(command);
}

export async function loadAgentTurnControl(
  port: Pick<AgentTurnRunnerPort, "loadAgentTurnControl">,
  command: LoadAgentTurnControlCommand,
): Promise<LoadAgentTurnControlResult> {
  if (!isRunnerCommand(command)) return invalid;
  return port.loadAgentTurnControl(command);
}

export async function loadAgentTurnContext(
  port: Pick<AgentTurnRunnerPort, "loadAgentTurnContext">,
  command: LoadAgentTurnContextCommand,
): Promise<LoadAgentTurnContextResult> {
  if (
    !isRunnerCommand(command) ||
    !integerBetween(
      command.fullTurns,
      1,
      agentConversationLimits.contextFullTurnsMaximum,
    ) ||
    !integerBetween(
      command.maxTurns,
      1,
      agentConversationLimits.contextTurnsMaximum,
    )
  )
    return invalid;
  return port.loadAgentTurnContext(command);
}

export async function stopAgentTurn(
  port: Pick<AgentConversationPort, "stopAgentTurn">,
  command: StopAgentTurnCommand,
): Promise<StopAgentTurnResult> {
  if (
    !isActor(command) ||
    !isUuid(command.turnId) ||
    !isUuid(command.correlationId)
  )
    return invalid;
  return port.stopAgentTurn(command);
}

export async function loadAgentConversation(
  port: Pick<AgentConversationPort, "loadAgentConversation">,
  command: LoadAgentConversationCommand,
): Promise<LoadAgentConversationResult> {
  if (
    !isActor(command) ||
    !isUuid(command.conversationId) ||
    !integerBetween(
      command.limit,
      1,
      agentConversationLimits.loadPageMaximum,
    ) ||
    (command.beforeOrdinal !== null &&
      !integerBetween(command.beforeOrdinal, 1, maximumInteger))
  )
    return invalid;
  return port.loadAgentConversation(command);
}

export async function loadAgentConversationHead(
  port: Pick<AgentConversationPort, "loadAgentConversationHead">,
  command: LoadAgentConversationHeadCommand,
): Promise<LoadAgentConversationHeadResult> {
  if (!isActor(command) || !isUuid(command.conversationId)) return invalid;
  return port.loadAgentConversationHead(command);
}

export async function findAgentConversationForRole(
  port: Pick<AgentConversationPort, "findAgentConversationForRole">,
  command: FindAgentConversationForRoleCommand,
): Promise<FindAgentConversationForRoleResult> {
  if (!isActor(command) || !isUuid(command.roleId)) return invalid;
  return port.findAgentConversationForRole(command);
}

export async function loadAgentTurnAudit(
  port: AgentTurnAuditPort,
  command: LoadAgentTurnAuditCommand,
): Promise<LoadAgentTurnAuditResult> {
  if (!isActor(command) || !isUuid(command.turnId)) return invalid;
  return port.loadAgentTurnAudit(command);
}

export async function listAgentConversations(
  port: Pick<AgentConversationPort, "listAgentConversations">,
  command: ListAgentConversationsCommand,
): Promise<ListAgentConversationsResult> {
  if (
    !isActor(command) ||
    !isMember(agentConversationViews, command.view) ||
    !integerBetween(
      command.limit,
      1,
      agentConversationLimits.listPageMaximum,
    ) ||
    !isOptionalStorableText(command.query) ||
    (command.query !== null &&
      characters(normalizedText(command.query)) >
        agentConversationLimits.searchQueryMaximumCharacters) ||
    (command.before !== null &&
      (!isUuid(command.before.id) ||
        !isTimestampText(command.before.lastActivityAt)))
  )
    return invalid;
  return port.listAgentConversations(command);
}

export async function renameAgentConversation(
  port: Pick<AgentConversationPort, "renameAgentConversation">,
  command: RenameAgentConversationCommand,
): Promise<RenameAgentConversationResult> {
  if (
    !isChangeCommand(command) ||
    !isMember(agentTitleSources, command.source) ||
    !isStorableText(command.title) ||
    !integerBetween(
      characters(normalizedText(command.title)),
      1,
      agentConversationLimits.titleMaximumCharacters,
    )
  )
    return invalid;
  return port.renameAgentConversation(command);
}

export async function archiveAgentConversation(
  port: Pick<AgentConversationPort, "archiveAgentConversation">,
  command: ArchiveAgentConversationCommand,
): Promise<ArchiveAgentConversationResult> {
  if (!isChangeCommand(command)) return invalid;
  return port.archiveAgentConversation(command);
}

export async function restoreAgentConversation(
  port: Pick<AgentConversationPort, "restoreAgentConversation">,
  command: RestoreAgentConversationCommand,
): Promise<RestoreAgentConversationResult> {
  if (!isChangeCommand(command)) return invalid;
  return port.restoreAgentConversation(command);
}

export async function setAgentConversationFocus(
  port: Pick<AgentConversationPort, "setAgentConversationFocus">,
  command: SetAgentConversationFocusCommand,
): Promise<SetAgentConversationFocusResult> {
  if (
    !isChangeCommand(command) ||
    (command.companyId !== null && !isUuid(command.companyId)) ||
    (command.roleId !== null &&
      (!isUuid(command.roleId) || command.companyId === null)) ||
    (command.companyId !== null && !isMember(agentFocusSources, command.source))
  )
    return invalid;
  return port.setAgentConversationFocus(command);
}

export async function markAgentConversationViewed(
  port: Pick<AgentConversationPort, "markAgentConversationViewed">,
  command: MarkAgentConversationViewedCommand,
): Promise<MarkAgentConversationViewedResult> {
  if (!isActor(command) || !isUuid(command.conversationId)) return invalid;
  return port.markAgentConversationViewed(command);
}

export async function setAgentConversationVisibility(
  port: Pick<AgentConversationPort, "setAgentConversationVisibility">,
  command: SetAgentConversationVisibilityCommand,
): Promise<SetAgentConversationVisibilityResult> {
  if (
    !isChangeCommand(command) ||
    !isMember(agentConversationVisibilities, command.visibility)
  )
    return invalid;
  return port.setAgentConversationVisibility(command);
}
