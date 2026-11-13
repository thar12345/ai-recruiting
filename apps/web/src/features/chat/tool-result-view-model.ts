import type { Route } from "next";
import { z } from "zod";

import {
  isToolResultKind,
  toolResultSchemas,
  type ToolRefusalCode,
  type ToolResultData,
  type ToolResultKind,
} from "@provena/contracts";
import type { RoleDashboardFilter, RoleLifecycleStatus } from "@provena/domain";

import type { CompanyAvatarProps } from "@/features/companies/components/company-avatar";

import type {
  AnyChatToolCall,
  ChatPart,
  ChatToolCall,
} from "@/features/chat/chat-part-contract";

export type RoleCountsModel = Readonly<{
  active: number;
  archived: number;
  draft: number;
}>;

export type MemberIdentityModel = Readonly<{ displayName: string | null }>;

export type CompanyModel = Readonly<{
  avatar: CompanyAvatarProps;
  companyId: string;
  domain: string | null;
  href: Route;
  name: string;
}>;

export type CompanyDetailModel = CompanyModel &
  Readonly<{ roleCounts: RoleCountsModel }>;

export type CompanyListModel = Readonly<{
  companies: readonly CompanyModel[];
}>;

export type RoleHealthModel = Readonly<{
  approvedThisWeek: number;
  behindTarget: boolean;
  pendingCount: number;
  pendingSignal: "current" | "none" | "overdue";
  weeklyTarget: number;
}>;

export type RoleRowModel = Readonly<{
  /** Null when no Member is assigned; a null name is an assignee we cannot name. */
  assignee: Readonly<{ name: string | null }> | null;
  companyHref: Route;
  companyName: string;
  health: RoleHealthModel | null;
  href: Route;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleListModel = Readonly<{
  company: Readonly<{ href: Route; name: string }> | null;
  counts: RoleCountsModel;
  filter: RoleDashboardFilter;
  rows: readonly RoleRowModel[];
}>;

export type RoleSetupItemKey =
  "hiringManager" | "jobDescription" | "scheduling" | "slackChannel";

export type RoleDetailModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  href: Route;
  roleId: string;
  setup: readonly Readonly<{ done: boolean; item: RoleSetupItemKey }>[];
  status: RoleLifecycleStatus;
  title: string;
  weeklyTarget: number;
}>;

/** The names the chat focus now carries; both null means the focus was cleared. */
export type ConversationFocusModel = Readonly<{
  company: string | null;
  role: string | null;
}>;

/** The header shows the title, so a title result is drawn from nothing more. */
export type ConversationTitleModel = Readonly<{ applied: boolean }>;

/** The paid search a proposal card asks the Member to confirm. */
export type SourcingRunProposalModel = Readonly<{
  companyName: string;
  /** Dollars, from the cap in millionths the proposal was bound to. */
  costCapUsd: number;
  requestedMatchCount: number;
  roleHref: Route;
  roleTitle: string;
  threadNumber: number;
  threadTitle: string | null;
  versionNumber: number;
}>;

/** What each result kind is drawn from. A kind without a model fails to compile. */
export type ToolResultModels = {
  conversation_focus: ConversationFocusModel;
  conversation_title: ConversationTitleModel;
  company_detail: CompanyDetailModel;
  company_list: CompanyListModel;
  member_identity: MemberIdentityModel;
  role_detail: RoleDetailModel;
  role_list: RoleListModel;
  sourcing_run_proposal: SourcingRunProposalModel;
};

/** The silhouette a loading result takes while it waits. */
export type ToolResultShape = "card" | "line" | "list";

export type EmptyMessageKey =
  "toolResult.empty.companyList" | "toolResult.empty.roleList";

/** Slugs and ids are path segments, never trusted as markup or as more path. */
export function companyHref(slug: string): Route {
  return `/companies/${encodeURIComponent(slug)}` as Route;
}

export function roleHref(roleId: string): Route {
  return `/roles/${encodeURIComponent(roleId)}` as Route;
}

function toCompanyModel(
  company: Readonly<{
    companyId: string;
    logoVersion: string | null;
    name: string;
    primaryDomain: string | null;
    slug: string;
  }>,
): CompanyModel {
  return {
    avatar: {
      companyId: company.companyId,
      logoVersion: company.logoVersion,
      name: company.name,
      primaryDomain: company.primaryDomain,
    },
    companyId: company.companyId,
    domain: company.primaryDomain,
    href: companyHref(company.slug),
    name: company.name,
  };
}

function toMemberIdentityModel(
  data: ToolResultData<"member_identity">,
): MemberIdentityModel {
  return { displayName: data.displayName };
}

function toConversationFocusModel(
  data: ToolResultData<"conversation_focus">,
): ConversationFocusModel {
  return { company: data.companyName, role: data.roleTitle };
}

function toConversationTitleModel(
  data: ToolResultData<"conversation_title">,
): ConversationTitleModel {
  return { applied: data.applied };
}

function toCompanyListModel(
  data: ToolResultData<"company_list">,
): CompanyListModel {
  return { companies: data.companies.map(toCompanyModel) };
}

function toCompanyDetailModel(
  data: ToolResultData<"company_detail">,
): CompanyDetailModel {
  return { ...toCompanyModel(data), roleCounts: { ...data.roleCounts } };
}

function toRoleListModel(data: ToolResultData<"role_list">): RoleListModel {
  return {
    company:
      data.company === null
        ? null
        : { href: companyHref(data.company.slug), name: data.company.name },
    counts: { ...data.counts },
    filter: data.status,
    rows: data.roles.map((role) => ({
      assignee:
        role.assignee === null ? null : { name: role.assignee.displayName },
      companyHref: companyHref(role.company.slug),
      companyName: role.company.name,
      health:
        role.health === null
          ? null
          : {
              approvedThisWeek: role.health.approvedThisWeek,
              behindTarget: role.health.approvalSignal === "behind_target",
              pendingCount: role.health.pendingCount,
              pendingSignal: role.health.pendingSignal,
              weeklyTarget: role.health.weeklyTarget,
            },
      href: roleHref(role.roleId),
      roleId: role.roleId,
      status: role.status,
      title: role.title,
    })),
  };
}

function toRoleDetailModel(
  data: ToolResultData<"role_detail">,
): RoleDetailModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    href: roleHref(data.roleId),
    roleId: data.roleId,
    setup: [
      { done: data.setup.jobDescription !== null, item: "jobDescription" },
      { done: data.setup.slackChannelConfigured, item: "slackChannel" },
      { done: data.setup.schedulingConfigured, item: "scheduling" },
      { done: data.setup.hiringManagerConfigured, item: "hiringManager" },
    ],
    status: data.status,
    title: data.title,
    weeklyTarget: data.setup.weeklyApprovalTarget,
  };
}

const microUsdPerDollar = 1_000_000;

function toSourcingRunProposalModel(
  data: ToolResultData<"sourcing_run_proposal">,
): SourcingRunProposalModel {
  return {
    companyName: data.companyName,
    costCapUsd: data.costCapMicroUsd / microUsdPerDollar,
    requestedMatchCount: data.requestedMatchCount,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    threadNumber: data.thread.number,
    threadTitle: data.thread.title,
    versionNumber: data.versionNumber,
  };
}

type ToolResultViewEntry<K extends ToolResultKind> = Readonly<{
  /** The copy for a result with nothing in it, or null when it is never empty. */
  empty: (data: ToolResultData<K>) => EmptyMessageKey | null;
  shape: ToolResultShape;
  toModel: (data: ToolResultData<K>) => ToolResultModels[K];
}>;

const neverEmpty = () => null;

export const toolResultViews = {
  conversation_focus: {
    empty: neverEmpty,
    shape: "line",
    toModel: toConversationFocusModel,
  },
  conversation_title: {
    empty: neverEmpty,
    shape: "line",
    toModel: toConversationTitleModel,
  },
  company_detail: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCompanyDetailModel,
  },
  company_list: {
    empty: (data) =>
      data.companies.length === 0 ? "toolResult.empty.companyList" : null,
    shape: "list",
    toModel: toCompanyListModel,
  },
  member_identity: {
    empty: neverEmpty,
    shape: "line",
    toModel: toMemberIdentityModel,
  },
  role_detail: { empty: neverEmpty, shape: "card", toModel: toRoleDetailModel },
  role_list: {
    empty: (data) =>
      data.roles.length === 0 ? "toolResult.empty.roleList" : null,
    shape: "list",
    toModel: toRoleListModel,
  },
  sourcing_run_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingRunProposalModel,
  },
} as const satisfies { readonly [K in ToolResultKind]: ToolResultViewEntry<K> };

export const refusalMessageKey = {
  actor_forbidden: "notices.refused.actorForbidden",
  gate_closed: "notices.refused.gateClosed",
  idempotency_conflict: "notices.refused.idempotencyConflict",
  invalid_input: "notices.refused.invalidInput",
  limit_reached: "notices.refused.limitReached",
  not_allowed: "notices.refused.notAllowed",
  not_found: "notices.refused.notFound",
  scope_mismatch: "notices.refused.scopeMismatch",
  state_conflict: "notices.refused.stateConflict",
  suppressed: "notices.refused.suppressed",
} as const satisfies Record<ToolRefusalCode, string>;
export type RefusalMessageKey = (typeof refusalMessageKey)[ToolRefusalCode];

export type ConflictMessageKey =
  | "notices.conflict.company"
  | "notices.conflict.generic"
  | "notices.conflict.role";

/** A resource type the notice can name; any other says it generically. */
export function conflictMessageKey(resourceType: string): ConflictMessageKey {
  switch (resourceType) {
    case "company":
      return "notices.conflict.company";
    case "role":
      return "notices.conflict.role";
    default:
      return "notices.conflict.generic";
  }
}

export type ToolCallView<K extends ToolResultKind> =
  | Readonly<{ state: "loading" }>
  | Readonly<{ state: "cancelled" }>
  | Readonly<{ state: "redacted" }>
  | Readonly<{ messageKey: EmptyMessageKey; state: "empty" }>
  | Readonly<{ model: ToolResultModels[K]; state: "ready" }>
  | Readonly<{
      model: ToolResultModels[K];
      /** The proposal the card confirms; its live state is read by this id. */
      proposalId: string;
      state: "proposed";
    }>
  | Readonly<{ messageKey: ConflictMessageKey; state: "conflict" }>
  | Readonly<{ messageKey: RefusalMessageKey; state: "refused" }>
  | Readonly<{ retryable: boolean; state: "unavailable" }>;

export type AnyToolCallView = {
  [K in ToolResultKind]: Readonly<{ kind: K; view: ToolCallView<K> }>;
}[ToolResultKind];

function viewOf<K extends ToolResultKind>(
  call: ChatToolCall<K>,
  registry: ToolResultViewEntry<K>,
): ToolCallView<K> {
  const { state } = call;
  switch (state.status) {
    case "running":
      return { state: "loading" };
    case "cancelled":
      return { state: "cancelled" };
    case "redacted":
      return { state: "redacted" };
    case "ok": {
      const messageKey = registry.empty(state.data);
      return messageKey === null
        ? { model: registry.toModel(state.data), state: "ready" }
        : { messageKey, state: "empty" };
    }
    case "proposed":
      return {
        model: registry.toModel(state.data),
        proposalId: state.proposalId,
        state: "proposed",
      };
    case "conflict":
      return {
        messageKey: conflictMessageKey(state.resource.resourceType),
        state: "conflict",
      };
    case "refused":
      return { messageKey: refusalMessageKey[state.code], state: "refused" };
    case "unavailable":
      return { retryable: state.retryable, state: "unavailable" };
  }
}

/**
 * Maps where a tool call is to what the chat draws. A refusal's `reason`, a
 * conflict's resource id and a resource type this build does not know are
 * dropped here, so no view can show them.
 */
export function toToolCallView(call: AnyChatToolCall): AnyToolCallView {
  switch (call.kind) {
    case "conversation_focus":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.conversation_focus),
      };
    case "conversation_title":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.conversation_title),
      };
    case "company_detail":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_detail),
      };
    case "company_list":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_list),
      };
    case "member_identity":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.member_identity),
      };
    case "role_detail":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_detail),
      };
    case "role_list":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_list),
      };
    case "sourcing_run_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_run_proposal),
      };
  }
}

const webStateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("running") }),
  z.strictObject({ status: z.literal("cancelled") }),
  z.strictObject({ status: z.literal("redacted") }),
]);

const unsupportedPart: ChatPart = Object.freeze({ type: "unsupported" });

function parseKnown<K extends ToolResultKind>(
  kind: K,
  toolCallId: string,
  state: unknown,
): ChatPart {
  const own = webStateSchema.safeParse(state);
  const parsed = own.success ? own : toolResultSchemas[kind].safeParse(state);
  if (!parsed.success) return unsupportedPart;
  // `safeParse` over a union of schemas widens the state to the union of every
  // kind; the schema was picked by `kind`, so the pair is the one `K` names.
  return {
    call: { kind, state: parsed.data, toolCallId } as AnyChatToolCall,
    type: "tool",
  };
}

/**
 * A stored or streamed tool call to the part the chat draws. A kind this build
 * does not know, an unknown status or refusal code, or a result its schema
 * refuses is `unsupported`: the chat says so rather than drawing it.
 */
export function parseToolCallPart(
  call: Readonly<{ kind: string; state: unknown; toolCallId: string }>,
): ChatPart {
  return isToolResultKind(call.kind)
    ? parseKnown(call.kind, call.toolCallId, call.state)
    : unsupportedPart;
}
