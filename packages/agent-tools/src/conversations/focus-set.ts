import {
  loadCompanyIdentityById,
  loadRoleIdentity,
  setAgentConversationFocus,
  type SetAgentConversationFocusResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { companyReadFailures } from "../companies/company-read-failures.ts";
import {
  conversationConflict,
  conversationWriteFailures,
  readConversationHead,
} from "./conversation-head.ts";

const roleFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<Awaited<ReturnType<typeof loadRoleIdentity>>>,
  ToolFailure
>;

const setFailures = {
  ...conversationWriteFailures,
  focus_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<
  Exclude<
    SetAgentConversationFocusResult["outcome"],
    "conflict" | "focused" | "unchanged"
  >,
  ToolFailure
>;

const input = z
  .strictObject({
    companyId: z.uuid().nullable(),
    roleId: z.uuid().nullable(),
  })
  .refine((request) => request.roleId === null || request.companyId !== null);

const output = toolResultDataSchemas.conversation_focus;

const modelOutput = z.strictObject({
  companyId: z.guid().nullable(),
  companyName: z.string().max(80).nullable(),
  roleId: z.guid().nullable(),
  roleTitle: z.string().max(80).nullable(),
});

/**
 * The one tool that moves the conversation's focus, so it is the exception to
 * the Company and Role scope: it names no target. The Member can still see and
 * change the focus in the header; an agent change is recorded as the agent's.
 */
export const focusSet = defineAgentTool({
  description:
    "Set what this chat is focused on: a Company, or a Company and one of its Roles, or both null to clear it. Call it when the Member's message clearly names a Company or Role, using ids you found with companies_search, companies_get or roles_list and never a guess. Tools for that Company and Role are offered from your next step. Then say in your reply which focus you set.",
  focusAfter: (data) => ({ companyId: data.companyId, roleId: data.roleId }),
  gates: [],
  input,
  modelOutput,
  name: "focus_set",
  output,
  personalData: "none",
  resultKind: "conversation_focus",
  run: async (ctx, request) => {
    const head = await readConversationHead(ctx);
    if (!head.ok) return head.failure;

    let companyName: string | null = null;
    let roleTitle: string | null = null;
    if (request.companyId !== null) {
      const company = await loadCompanyIdentityById(ctx.ports, {
        ...ctx.actor,
        companyId: request.companyId,
      });
      if (!company.ok) {
        return failureResult(companyReadFailures, company.error.code);
      }
      companyName = company.identity.name;
    }
    if (request.roleId !== null) {
      const role = await loadRoleIdentity(ctx.ports, {
        ...ctx.actor,
        roleId: request.roleId,
      });
      if (!role.ok) return failureResult(roleFailures, role.error.code);
      roleTitle = role.identity.title;
    }

    const set = await setAgentConversationFocus(ctx.ports, {
      ...ctx.actor,
      companyId: request.companyId,
      conversationId: ctx.agent.conversationId,
      correlationId: ctx.correlationId,
      expectedLockVersion: head.head.lockVersion,
      roleId: request.roleId,
      source: request.companyId === null ? null : "agent",
    });
    if (set.outcome === "conflict") {
      return conversationConflict(ctx, head.head.lockVersion, set.lockVersion);
    }
    if (set.outcome !== "focused" && set.outcome !== "unchanged") {
      return failureResult(setFailures, set.outcome);
    }
    return {
      data: {
        companyId: request.companyId,
        companyName,
        roleId: request.roleId,
        roleTitle,
      },
      replayed: set.outcome === "unchanged",
      status: "ok",
    };
  },
  scope: "none",
  tier: "internal_edit",
  toModel: (data) => ({
    companyId: data.companyId,
    companyName:
      data.companyName === null ? null : boundedText(data.companyName),
    roleId: data.roleId,
    roleTitle: data.roleTitle === null ? null : boundedText(data.roleTitle),
  }),
  version: 1,
});
