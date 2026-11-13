import {
  loadRoleIdentity,
  type LoadRoleIdentityResult,
} from "@provena/application";
import { roleLifecycleStatuses } from "@provena/domain";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

const failures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;

const input = z.strictObject({ roleId: z.uuid() });

const company = z.strictObject({
  companyId: z.guid(),
  name: z.string(),
  slug: z.string(),
});

const setup = z.strictObject({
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

const output = z.strictObject({
  company,
  roleId: z.guid(),
  setup,
  status: z.enum(roleLifecycleStatuses),
  title: z.string(),
});

const modelOutput = z.strictObject({
  company: z.strictObject({ companyId: z.guid(), name: z.string().max(80) }),
  roleId: z.guid(),
  setup,
  status: z.enum(roleLifecycleStatuses),
  title: z.string().max(80),
});

export const rolesGet = defineAgentTool({
  description:
    "Get one Role by id: its title, status, Company and whether its setup is complete (job description, Slack channel, weekly approval target, scheduling link, hiring manager). It reports whether each is set, never the contact details themselves.",
  gates: [],
  input,
  modelOutput,
  name: "roles_get",
  output,
  personalData: "none",
  resultKind: "role_detail",
  run: async (ctx, request) => {
    const result = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!result.ok) return failureResult(failures, result.error.code);
    const { identity } = result;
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
    return {
      data: {
        company: identity.company,
        roleId: identity.roleId,
        setup: {
          hiringManagerConfigured:
            identity.setup.hiringManagerEmail !== null ||
            identity.setup.hiringManagerName !== null,
          jobDescription:
            identity.setup.jobDescription === null
              ? null
              : {
                  sourceKind: identity.setup.jobDescription.sourceKind,
                  versionId: identity.setup.jobDescription.versionId,
                },
          schedulingConfigured: identity.setup.schedulingUrl !== null,
          slackChannelConfigured: identity.setup.slackChannelConfigured,
          weeklyApprovalTarget: identity.setup.weeklyApprovalTarget,
        },
        status: identity.status,
        title: identity.title,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "read",
  toModel: (data) => ({
    company: {
      companyId: data.company.companyId,
      name: boundedText(data.company.name),
    },
    roleId: data.roleId,
    setup: data.setup,
    status: data.status,
    title: boundedText(data.title),
  }),
  version: 1,
});
