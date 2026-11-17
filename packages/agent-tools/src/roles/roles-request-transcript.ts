import { loadAgentRoleBrief, loadRoleIdentity } from "@provena/application";
import type { LoadAgentRoleBriefResult } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { roleReadFailures } from "./role-read-failures.ts";

const briefFailures = {
  role_brief_forbidden: { code: "actor_forbidden", status: "refused" },
  role_brief_role_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadAgentRoleBriefResult>,
  ToolFailure
>;

const input = z.strictObject({ roleId: z.uuid() });

const output = toolResultDataSchemas.role_transcript_request;

const modelOutput = z.strictObject({
  company: z.strictObject({ companyId: z.guid(), name: z.string().max(80) }),
  mode: output.shape.mode,
  roleBrainState: output.shape.roleBrainState,
  roleId: z.guid(),
  status: z.literal("awaiting_member_submission"),
  title: z.string().max(80),
});

/**
 * Shows the Member a card in the chat where they paste or upload a Role's
 * intake transcript. The tool reads only the Role's identity and the state of
 * its Role Brain and writes nothing: the Member's submit on the card records
 * the transcript and starts the extraction, through the same doors as the Role
 * page. The transcript goes from the browser to those doors and never through
 * the model, a tool input or a tool result, so this tool takes no text and
 * returns none. A Role with a Role Brain gets proposed changes to review, not a
 * replacement, and the Role Brain is approved on the Role's page.
 */
export const rolesRequestTranscript = defineAgentTool({
  description:
    "Show the Member a card to paste or upload a Role's intake transcript, which adds it to the Role and starts Role Brain extraction. Takes no text. Nothing is added until the Member submits the card: never say it was added or extracted.",
  gates: [],
  input,
  modelOutput,
  name: "roles_request_transcript",
  output,
  personalData: "none",
  resultKind: "role_transcript_request",
  run: async (ctx, request) => {
    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleReadFailures, role.error.code);
    const { identity } = role;
    if (identity.status === "archived") {
      return {
        code: "state_conflict",
        reason: "role_archived",
        status: "refused",
      };
    }
    if (
      ctx.scope.companyId !== null &&
      ctx.scope.companyId.toLowerCase() !==
        identity.company.companyId.toLowerCase()
    ) {
      return {
        code: "scope_mismatch",
        reason: "role_outside_company_focus",
        status: "refused",
      };
    }

    // The brief answers for a Role of an inactive Company as not found, which
    // is the same refusal the transcript door gives, so no card is shown for it.
    const brief = await loadAgentRoleBrief(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!brief.ok) return failureResult(briefFailures, brief.error.code);
    const { state } = brief.brief.roleBrain;

    return {
      data: {
        company: identity.company,
        mode: state === "absent" ? ("extract" as const) : ("refine" as const),
        roleBrainState: state,
        roleId: identity.roleId,
        title: identity.title,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "read",
  toModel: (data) => ({
    company: {
      companyId: data.company.companyId,
      name: boundedText(data.company.name),
    },
    mode: data.mode,
    roleBrainState: data.roleBrainState,
    roleId: data.roleId,
    status: "awaiting_member_submission",
    title: boundedText(data.title),
  }),
  version: 1,
});
