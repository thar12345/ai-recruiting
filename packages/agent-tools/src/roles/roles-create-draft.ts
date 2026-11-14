import {
  createDraftRole,
  loadRoleIdentity,
  setAgentConversationFocus,
  type CreateDraftRoleResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import {
  roleJobDescriptionUrlMaximumCharacters,
  roleWeeklyApprovalTargetDefault,
} from "@provena/domain";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import type { ToolContext, ToolFocus } from "../contract.ts";
import { readConversationHead } from "../conversations/conversation-head.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { roleReadFailures } from "./role-read-failures.ts";

const maximumTitleLength = 200;
const maximumPastedTextLength = 8_000;
/**
 * The stored copy of a tool's input is cut at 16 KiB, and a cut input is stored
 * as `{}`. A pasted text of 8,000 characters can exceed that in UTF-8, so the
 * tool keeps the whole request under this size itself.
 */
const maximumInputBytes = 14_000;
const modelTitleLength = 80;
const encoder = new TextEncoder();

const invalid = { code: "invalid_input", status: "refused" } as const;
const conflict = { code: "state_conflict", status: "refused" } as const;

const failures = {
  invalid_role_company_name: invalid,
  invalid_role_company_primary_domain: invalid,
  invalid_role_company_selection: invalid,
  invalid_role_company_training_use: invalid,
  invalid_role_hiring_manager_email: invalid,
  invalid_role_hiring_manager_name: invalid,
  invalid_role_job_description_mode: invalid,
  invalid_role_job_description_url: invalid,
  invalid_role_pasted_job_description: invalid,
  invalid_role_scheduling_url: invalid,
  invalid_role_title: invalid,
  invalid_role_weekly_approval_target: invalid,
  role_company_name_required: invalid,
  role_intake_company_already_exists: conflict,
  role_intake_company_inactive: conflict,
  role_intake_company_not_found: { code: "not_found", status: "refused" },
  role_intake_forbidden: { code: "actor_forbidden", status: "refused" },
  role_intake_idempotency_conflict: {
    code: "idempotency_conflict",
    status: "refused",
  },
  role_intake_invalid_request: invalid,
  role_title_required: invalid,
  // The link could not be read: the reason names why, and no Role is guessed.
  blocked_destination: invalid,
  empty: invalid,
  extraction_failed: invalid,
  http_status: invalid,
  invalid_url: invalid,
  login_required: invalid,
  redirect_limit: invalid,
  timeout: { retryable: true, status: "unavailable" },
  too_large: invalid,
  unsupported_mime: invalid,
} as const satisfies Record<
  CommandErrorCode<CreateDraftRoleResult>,
  ToolFailure
>;

const isFilled = (value: string) => value.trim() !== "";

const input = z.strictObject({
  jobDescription: z.union([
    z.strictObject({
      kind: z.literal("url"),
      url: z
        .string()
        .max(roleJobDescriptionUrlMaximumCharacters)
        .refine(isFilled),
    }),
    z.strictObject({
      kind: z.literal("pasted_text"),
      text: z.string().max(maximumPastedTextLength).refine(isFilled),
    }),
  ]),
  title: z.string().max(maximumTitleLength).refine(isFilled),
});

const output = toolResultDataSchemas.role_draft;

const modelOutput = z.strictObject({
  company: z.strictObject({
    companyId: z.guid(),
    name: z.string().max(modelTitleLength),
  }),
  focus: output.shape.focus,
  focusMoved: z.boolean(),
  jobDescriptionSourceKind: output.shape.jobDescription.shape.sourceKind,
  roleId: z.guid(),
  status: z.literal("draft"),
  title: z.string().max(modelTitleLength),
});

/**
 * The conversation's focus, or the turn's own focus when it cannot be read: a
 * Role already exists by now, so a failed read must not hide it.
 */
async function currentFocus(ctx: ToolContext): Promise<ToolFocus> {
  const head = await readConversationHead(ctx);
  return head.ok
    ? { companyId: head.head.companyId, roleId: head.head.roleId }
    : ctx.scope;
}

/** Point the conversation at the new Role; false when the Member changed it first. */
async function moveFocus(
  ctx: ToolContext,
  focus: Readonly<{ companyId: string; roleId: string }>,
): Promise<boolean> {
  const head = await readConversationHead(ctx);
  if (!head.ok) return false;
  const set = await setAgentConversationFocus(ctx.ports, {
    ...ctx.actor,
    companyId: focus.companyId,
    conversationId: ctx.agent.conversationId,
    correlationId: ctx.correlationId,
    expectedLockVersion: head.head.lockVersion,
    roleId: focus.roleId,
    source: "agent",
  });
  return set.outcome === "focused" || set.outcome === "unchanged";
}

export const rolesCreateDraft = defineAgentTool({
  description:
    "Create a draft Role in the focused Company from a job description: a public link, or pasted text. Use the title the Member gave or the pasted text states; never guess one from a link, and ask for it when only a link was given. Call it once per Role, after roles_list_open shows no match. It focuses the new Role. Then tell the Member it is a draft they can open, and can archive from the Role page to undo.",
  focusAfter: (data) => data.focus,
  gates: [],
  input,
  modelOutput,
  name: "roles_create_draft",
  output,
  personalData: "none",
  resultKind: "role_draft",
  run: async (ctx, request) => {
    const { companyId } = ctx.scope;
    if (companyId === null) {
      return {
        code: "scope_mismatch",
        reason: "company_focus_required",
        status: "refused",
      };
    }
    if (encoder.encode(JSON.stringify(request)).length > maximumInputBytes) {
      return {
        code: "invalid_input",
        reason: "job_description_too_long",
        status: "refused",
      };
    }

    const description = request.jobDescription;
    const created = await createDraftRole(ctx.ports, ctx.jobDescriptions, {
      ...ctx.actor,
      company: { companyId, kind: "existing" },
      correlationId: ctx.correlationId,
      hiringManagerEmail: null,
      hiringManagerName: null,
      idempotencyKey: ctx.idempotencyKey,
      jobDescriptionMode: description.kind,
      jobDescriptionValue:
        description.kind === "url" ? description.url : description.text,
      schedulingUrl: null,
      title: request.title,
      weeklyApprovalTarget: roleWeeklyApprovalTargetDefault,
    });
    if (!created.ok) return failureResult(failures, created.error.code);

    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: created.role.roleId,
    });
    if (!role.ok) return failureResult(roleReadFailures, role.error.code);
    if (role.identity.status !== "draft") {
      return {
        code: "state_conflict",
        reason: "role_not_draft",
        status: "refused",
      };
    }

    const focusMoved = await moveFocus(ctx, {
      companyId: role.identity.company.companyId,
      roleId: role.identity.roleId,
    });
    return {
      data: {
        company: role.identity.company,
        focus: focusMoved
          ? {
              companyId: role.identity.company.companyId,
              roleId: role.identity.roleId,
            }
          : await currentFocus(ctx),
        focusMoved,
        jobDescription: {
          sourceKind: description.kind,
          versionId: created.role.jobDescriptionVersionId,
        },
        roleId: role.identity.roleId,
        status: "draft" as const,
        title: role.identity.title,
      },
      replayed: created.outcome === "replayed",
      status: "ok",
    };
  },
  scope: "company",
  tier: "internal_edit",
  toModel: (data) => ({
    company: {
      companyId: data.company.companyId,
      name: boundedText(data.company.name, modelTitleLength),
    },
    focus: data.focus,
    focusMoved: data.focusMoved,
    jobDescriptionSourceKind: data.jobDescription.sourceKind,
    roleId: data.roleId,
    status: data.status,
    title: boundedText(data.title, modelTitleLength),
  }),
  version: 1,
});
