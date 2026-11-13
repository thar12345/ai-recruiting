import type {
  ActingMemberPort,
  CompanyBrainReadPort,
  RoleDashboardPort,
} from "@provena/application";
import type { ToolResultKind } from "@provena/contracts";
import type { z } from "zod";

export const toolTiers = Object.freeze([
  "read",
  "ai_work",
  "internal_edit",
  "stop",
  "spend",
  "reach_people",
  "hard_to_undo",
  "candidate_decision",
] as const);
export type ToolTier = (typeof toolTiers)[number];

export const toolScopes = Object.freeze(["none", "company", "role"] as const);
export type ToolScope = (typeof toolScopes)[number];

export const runtimeGates = Object.freeze([
  "triage_inbox",
  "triage_classifier",
  "triage_reply_send",
  "slack_client_approval",
  "sending_release",
  "exa_search",
] as const);
export type RuntimeGate = (typeof runtimeGates)[number];

export const toolRefusalCodes = Object.freeze([
  "invalid_input",
  "actor_forbidden",
  "not_found",
  "scope_mismatch",
  "gate_closed",
  "state_conflict",
  "suppressed",
  "idempotency_conflict",
  "limit_reached",
  "not_allowed",
] as const);
export type ToolRefusalCode = (typeof toolRefusalCodes)[number];

export type ToolActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ToolFocus = Readonly<{
  companyId: string | null;
  roleId: string | null;
}>;

/** The application ports the catalogue needs; `Database` satisfies them. */
export type AgentToolPorts = Pick<
  RoleDashboardPort,
  "loadRoleDashboard" | "loadRoleIdentity" | "searchActiveRoleCompanies"
> &
  Pick<CompanyBrainReadPort, "loadCompanyIdentityById" | "loadCompanyRoles"> &
  ActingMemberPort;

export type ToolContext = Readonly<{
  /** The conversation owner, rechecked by every door. */
  actor: ToolActor;
  agent: Readonly<{
    conversationId: string;
    toolCallId: string;
    turnId: string;
  }>;
  correlationId: string;
  /** Equals `agent.toolCallId`; commands that take a key receive this one. */
  idempotencyKey: string;
  now: () => Date;
  ports: AgentToolPorts;
  scope: ToolFocus;
}>;

export type ConflictRef = Readonly<{
  currentLockVersion: string | null;
  expectedLockVersion: string;
  resourceId: string;
  resourceType: string;
}>;

export type ToolResult<O> =
  | Readonly<{ data: O; replayed: boolean; status: "ok" }>
  | Readonly<{ data: O; proposalId: string; status: "proposed" }>
  | Readonly<{
      reason: "lock_conflict" | "stale_version";
      resource: ConflictRef;
      status: "conflict";
    }>
  | Readonly<{
      code: ToolRefusalCode;
      /** A lowercase token from the command; never free text. */
      reason: string;
      status: "refused";
    }>
  | Readonly<{
      reason: string;
      retryable: boolean;
      status: "unavailable";
    }>;

export type ToolTargets = Readonly<{
  companyId: string | null;
  roleId: string | null;
}>;

type ToolDefinitionCommon<I, O, M> = Readonly<{
  description: string;
  gates: readonly RuntimeGate[];
  input: z.ZodType<I>;
  modelOutput: z.ZodType<M>;
  name: string;
  output: z.ZodType<O>;
  resultKind: ToolResultKind;
  run: (ctx: ToolContext, input: I) => Promise<ToolResult<O>>;
  scope: ToolScope;
  /**
   * The conversation focus after an `ok` result, for a tool that changes it. The
   * runner applies it once the call has settled, so the next step offers tools
   * and scopes its calls for the new focus. A tool that does not change the
   * focus leaves this out.
   */
  focusAfter?: (data: O) => ToolFocus;
  /** The Company and Role the input names, for the runner's scope check. */
  targets?: (input: I) => ToolTargets;
  tier: ToolTier;
  toModel: (data: O) => M;
  /** Bump when the input or output schema changes. */
  version: number;
}>;

/**
 * A tool that returns candidate or contact data must name the people its result
 * is about, so a retention or erasure job can find the stored snapshots. The
 * runner keeps the ids that look like person ids and refuses the rest.
 */
export type ToolDefinition<I, O, M> = ToolDefinitionCommon<I, O, M> &
  (
    | Readonly<{
        personalData: "none";
        subjects?: (data: O) => readonly string[];
      }>
    | Readonly<{
        personalData: "candidate" | "contact";
        subjects: (data: O) => readonly string[];
      }>
  );

export type JsonValue =
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | null
  | Readonly<{ [key: string]: JsonValue }>;

export type ToolRun = Readonly<{
  /** Only the error class name; the message is never kept. */
  diagnostic: Readonly<{ errorClass: string }> | null;
  /**
   * The focus the conversation moves to, set only for an `ok` result of a tool
   * that changes it; null on every other path.
   */
  focus: ToolFocus | null;
  /** The only part meant for the model; at most `modelOutputByteLimit`. */
  model: JsonValue;
  result: ToolResult<unknown>;
  /**
   * The people an `ok` or `proposed` result concerns: lowercase, without
   * duplicates, at most 500. Empty on every other path.
   */
  subjectPersonIds: readonly string[];
}>;

export type ToolExecuteOptions = Readonly<{
  openGates: readonly RuntimeGate[];
}>;

/** A definition with its generics erased, so the catalogue is homogeneous. */
export type AgentTool = Readonly<{
  description: string;
  execute: (
    ctx: ToolContext,
    rawInput: unknown,
    options: ToolExecuteOptions,
  ) => Promise<ToolRun>;
  gates: readonly RuntimeGate[];
  input: z.ZodType;
  name: string;
  personalData: "none" | "candidate" | "contact";
  resultKind: ToolResultKind;
  scope: ToolScope;
  tier: ToolTier;
  version: number;
}>;
