import { roleDashboardFilters, roleLifecycleStatuses } from "@provena/domain";
import { z } from "zod";

/**
 * The closed set of result kinds an agent tool can declare. The chat renderer
 * matches a tool result to a component by this token, so adding a kind without
 * a component must fail to compile there.
 */
export const toolResultKinds = Object.freeze([
  "member_identity",
  "company_list",
  "company_detail",
  "role_list",
  "role_detail",
  "conversation_focus",
  "conversation_title",
  "sourcing_run_proposal",
] as const);

export type ToolResultKind = (typeof toolResultKinds)[number];

export function isToolResultKind(value: string): value is ToolResultKind {
  return (toolResultKinds as readonly string[]).includes(value);
}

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

export type ConflictRef = Readonly<{
  currentLockVersion: string | null;
  expectedLockVersion: string;
  resourceId: string;
  resourceType: string;
}>;

/**
 * The envelope every agent tool returns and the chat renders. A `refused`
 * reason is a lowercase token from the command, never free text.
 */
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
      reason: string;
      status: "refused";
    }>
  | Readonly<{
      reason: string;
      retryable: boolean;
      status: "unavailable";
    }>;

const company = z.strictObject({
  companyId: z.guid(),
  name: z.string(),
  slug: z.string(),
});

const roleCounts = z.strictObject({
  active: z.int().min(0),
  archived: z.int().min(0),
  draft: z.int().min(0),
});

const roleSetup = z.strictObject({
  hiringManagerConfigured: z.boolean(),
  jobDescription: z
    .strictObject({
      sourceKind: z.enum(["pasted_text", "uploaded_file", "url"]),
      versionId: z.guid(),
    })
    .nullable(),
  schedulingConfigured: z.boolean(),
  slackChannelConfigured: z.boolean(),
  weeklyApprovalTarget: z.int().min(0),
});

/**
 * What each result kind carries for the chat UI. The agent tools use these as
 * their `output` schema, so the tool and the renderer cannot drift.
 */
export const toolResultDataSchemas = Object.freeze({
  /** The focus a chat now has, with the names the header and the reply use. */
  conversation_focus: z.strictObject({
    companyId: z.guid().nullable(),
    companyName: z.string().nullable(),
    roleId: z.guid().nullable(),
    roleTitle: z.string().nullable(),
  }),
  /** The chat's title after a rename; not applied when the Member's own title stands. */
  conversation_title: z.strictObject({
    applied: z.boolean(),
    title: z.string().min(1),
  }),
  company_detail: z.strictObject({
    companyId: z.guid(),
    logoVersion: z.string().nullable(),
    name: z.string(),
    primaryDomain: z.string().nullable(),
    roleCounts,
    slug: z.string(),
  }),
  company_list: z.strictObject({
    companies: z.array(
      z.strictObject({
        companyId: z.guid(),
        logoVersion: z.string().nullable(),
        name: z.string(),
        primaryDomain: z.string().nullable(),
        slug: z.string(),
      }),
    ),
  }),
  /**
   * A paid sourcing search the agent proposes for a Role's saved, approved
   * search. Nothing runs until the Member confirms the card.
   */
  sourcing_run_proposal: z.strictObject({
    companyName: z.string(),
    costCapMicroUsd: z.int().min(0),
    expiresAt: z.iso.datetime({ offset: true }),
    proposalId: z.guid(),
    requestedMatchCount: z.int().min(1),
    roleId: z.guid(),
    roleTitle: z.string(),
    thread: z.strictObject({
      number: z.int().min(1),
      title: z.string().nullable(),
    }),
    versionNumber: z.int().min(1),
  }),
  member_identity: z.strictObject({
    displayName: z.string().nullable(),
    focus: z.strictObject({
      companyId: z.guid().nullable(),
      roleId: z.guid().nullable(),
    }),
    memberId: z.guid(),
  }),
  role_detail: z.strictObject({
    company,
    roleId: z.guid(),
    setup: roleSetup,
    status: z.enum(roleLifecycleStatuses),
    title: z.string(),
  }),
  role_list: z.strictObject({
    company: company.nullable(),
    counts: roleCounts,
    roles: z.array(
      z.strictObject({
        assignee: z
          .strictObject({
            displayName: z.string().nullable(),
            memberId: z.guid(),
          })
          .nullable(),
        company,
        health: z
          .strictObject({
            approvalSignal: z.enum(["behind_target", "on_target"]),
            approvedThisWeek: z.int().min(0),
            pendingCount: z.int().min(0),
            pendingSignal: z.enum(["current", "none", "overdue"]),
            weeklyTarget: z.int().min(0),
          })
          .nullable(),
        roleId: z.guid(),
        status: z.enum(roleLifecycleStatuses),
        title: z.string(),
      }),
    ),
    status: z.enum(roleDashboardFilters),
  }),
}) satisfies { readonly [K in ToolResultKind]: z.ZodType };

export type ToolResultData<K extends ToolResultKind> = z.output<
  (typeof toolResultDataSchemas)[K]
>;

const conflictRefSchema = z.strictObject({
  currentLockVersion: z.string().nullable(),
  expectedLockVersion: z.string(),
  resourceId: z.string(),
  resourceType: z.string(),
});

function toolResultEnvelopeSchema<O extends z.ZodType>(data: O) {
  return z.discriminatedUnion("status", [
    z.strictObject({
      data,
      replayed: z.boolean(),
      status: z.literal("ok"),
    }),
    z.strictObject({
      data,
      proposalId: z.string(),
      status: z.literal("proposed"),
    }),
    z.strictObject({
      reason: z.enum(["lock_conflict", "stale_version"]),
      resource: conflictRefSchema,
      status: z.literal("conflict"),
    }),
    z.strictObject({
      code: z.enum(toolRefusalCodes),
      reason: z.string(),
      status: z.literal("refused"),
    }),
    z.strictObject({
      reason: z.string(),
      retryable: z.boolean(),
      status: z.literal("unavailable"),
    }),
  ]);
}

/**
 * The whole `ToolResult` for each kind, for a reader of stored or streamed
 * results. An unknown status or refusal code, a missing field or an extra key
 * fails, so the reader can say the result is unsupported instead of trusting it.
 */
export const toolResultSchemas = Object.freeze({
  conversation_focus: toolResultEnvelopeSchema(
    toolResultDataSchemas.conversation_focus,
  ),
  conversation_title: toolResultEnvelopeSchema(
    toolResultDataSchemas.conversation_title,
  ),
  company_detail: toolResultEnvelopeSchema(
    toolResultDataSchemas.company_detail,
  ),
  company_list: toolResultEnvelopeSchema(toolResultDataSchemas.company_list),
  member_identity: toolResultEnvelopeSchema(
    toolResultDataSchemas.member_identity,
  ),
  role_detail: toolResultEnvelopeSchema(toolResultDataSchemas.role_detail),
  role_list: toolResultEnvelopeSchema(toolResultDataSchemas.role_list),
  sourcing_run_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_run_proposal,
  ),
}) satisfies {
  readonly [K in ToolResultKind]: z.ZodType<ToolResult<ToolResultData<K>>>;
};
