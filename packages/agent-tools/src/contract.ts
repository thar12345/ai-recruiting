import type {
  ActingMemberPort,
  AgentConversationPort,
  AgentJsonObject,
  AgentRoleBriefPort,
  AgentSourcingFeedbackPort,
  AgentSourcingSearchPort,
  AgentSourcingThreadPort,
  CompanyBrainReadPort,
  CreateAgentProposedActionResult,
  ProposalConfirmTier,
  PublicJobDescriptionResolverPort,
  RoleActivationPort,
  RoleDashboardPort,
  RoleIntakePort,
  SourcingBriefPort,
  SourcingHiddenVerdictsPort,
  SourcingReviewFacetsPort,
  SourcingWorkspacePort,
  SourcingCardProfilesPort,
  SourcingPacksPort,
  SourcingRunPort,
  SourcingCompensationPolicyReadPort,
} from "@provena/application";
import type {
  AgentCompanyLookupResponse,
  ToolResult,
  ToolResultKind,
} from "@provena/contracts";
import type { z } from "zod";

export { toolRefusalCodes } from "@provena/contracts";
export type {
  ConflictRef,
  ToolRefusalCode,
  ToolResult,
} from "@provena/contracts";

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
  Pick<
    CompanyBrainReadPort,
    "loadCompanyBrain" | "loadCompanyIdentityById" | "loadCompanyRoles"
  > &
  Pick<
    AgentConversationPort,
    | "loadAgentConversationHead"
    | "renameAgentConversation"
    | "setAgentConversationFocus"
  > &
  Pick<RoleIntakePort, "createDraftRole" | "preflightDraftRole"> &
  Pick<RoleActivationPort, "loadRoleActivation"> &
  Pick<SourcingWorkspacePort, "loadSourcingWorkspace"> &
  Pick<SourcingRunPort, "loadSourcingRunResultsPage"> &
  SourcingCardProfilesPort &
  SourcingPacksPort &
  SourcingReviewFacetsPort &
  SourcingBriefPort &
  AgentSourcingSearchPort &
  AgentSourcingThreadPort &
  AgentSourcingFeedbackPort &
  SourcingHiddenVerdictsPort &
  AgentRoleBriefPort &
  ActingMemberPort &
  SourcingCompensationPolicyReadPort;

/** What a tool proposes; the host adds the turn and the runner's fence. */
export type ToolProposal = Readonly<{
  /** The resources the payload was drawn from, for whoever reads it later. */
  bindings: readonly AgentJsonObject[];
  /** What the card draws; never executed. */
  display: AgentJsonObject;
  /** What a confirmation executes. A batch carries `items` with unique keys. */
  payload: AgentJsonObject;
  tier: ProposalConfirmTier;
}>;

/**
 * The only thing a tool can do toward a confirmation: write a proposal for its
 * own call. The host binds it to the turn's fence, so the runner token never
 * reaches tool code, and confirming is a different port that no tool is given.
 */
export type ToolProposalPort = Readonly<{
  create: (proposal: ToolProposal) => Promise<CreateAgentProposedActionResult>;
}>;

/**
 * Searches companies on the web for the agent. The host binds it to the turn and
 * the tool call it runs for and sends it to the workflows app, which holds the
 * provider key, so a tool never reaches the provider or the turn's cap itself.
 * It never throws: a fault is an `unavailable` answer.
 */
export type ToolCompanyLookupPort = Readonly<{
  lookup: (
    request: Readonly<{ numResults: number; query: string }>,
  ) => Promise<AgentCompanyLookupResponse>;
}>;

/** The providers a tool may call, each bound by the host to its own call. */
export type ToolProviders = Readonly<{
  companyLookup: ToolCompanyLookupPort;
}>;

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
  /**
   * Reads a public job description link. A tool never imports the network
   * adapter, so the host passes the resolver and a test passes a fake.
   */
  jobDescriptions: PublicJobDescriptionResolverPort;
  /**
   * The Member's own words this turn answers, as the host read them, or null
   * when it has none (a retried turn). A tool that records what the Member
   * said, such as a protected requirement or an education requirement, accepts
   * a claim of the Member's authorship only for wording that appears here.
   */
  memberMessage: string | null;
  now: () => Date;
  ports: AgentToolPorts;
  proposals: ToolProposalPort;
  providers: ToolProviders;
  scope: ToolFocus;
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
 * runner keeps the ids that look like person ids and refuses the rest. A tool
 * that touches no personal data cannot name anyone: the database refuses to
 * settle a call tagged `none` with subjects, so the type refuses it first.
 */
export type ToolDefinition<I, O, M> = ToolDefinitionCommon<I, O, M> &
  (
    | Readonly<{
        personalData: "none";
        subjects?: never;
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
