import {
  compileSourcingBriefSearch,
  loadRoleIdentity,
  loadSourcingBrief,
  resolveRoleCompensationPolicy,
  resolveBriefCompensationClarification,
  saveAgentSourcingSearch,
  sourcingBriefSearchMaximumPreferences,
  sourcingBriefSearchMaximumVariants,
  sourcingProposalRunSettings,
  type AgentSourcingSearchRefusal,
  type CreateAgentProposedActionResult,
  type LoadRoleIdentityResult,
} from "@provena/application";
import {
  sourcingPromptTextMaximumLength,
  sourcingQueryPlanMaximumResultsPerVariant,
  sourcingSearchProposalDataSchema,
  sourcingSearchProposalMaximumQueryLength,
  sourcingCompensationPolicySchema,
} from "@provena/contracts";
import { sourcingBriefReadiness } from "@provena/domain";
import { z } from "zod";

import type { ToolResult } from "../contract.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { briefReadFailure, readRoleBrainGate } from "./brief-tool-data.ts";
import { briefHasRoleBrainAnswer, buildSearchPrompt } from "./search-prompt.ts";

const roleFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;

/** What the save door refuses; the reason is the door's own token. */
const saveFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  brief_changed: { code: "state_conflict", status: "refused" },
  company_ungrounded: { code: "invalid_input", status: "refused" },
  conversation_archived: { code: "state_conflict", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  role_brain_not_approved: { code: "state_conflict", status: "refused" },
  role_locked: { code: "state_conflict", status: "refused" },
  role_not_active: { code: "state_conflict", status: "refused" },
  role_not_in_focus: { code: "scope_mismatch", status: "refused" },
  run_active: { code: "state_conflict", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
  thread_limit: { code: "limit_reached", status: "refused" },
} as const satisfies Record<AgentSourcingSearchRefusal, ToolFailure>;

/**
 * What compiling the brief refuses, before anything is written. The brief
 * itself being too big for one search is a conflict the Member resolves by
 * trimming it; every other refusal is a fault in what the agent wrote or what
 * it named, which the agent can repair.
 */
const briefConflictReasons: ReadonlySet<string> = new Set([
  "brief_not_ready",
  "brief_text_too_long",
  "brief_too_many_requirements",
]);

const createFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  idempotency_conflict: { code: "idempotency_conflict", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
} as const satisfies Record<
  Exclude<CreateAgentProposedActionResult["outcome"], "created" | "replayed">,
  ToolFailure
>;

const variant = z.strictObject({
  numResults: z.int().min(1).max(sourcingQueryPlanMaximumResultsPerVariant),
  query: z.string().min(1).max(sourcingSearchProposalMaximumQueryLength),
});

/** The most pieces one prompt is written in; a prompt is a few sentences. */
const maximumPromptSegments = 50;

const promptSegment = z.strictObject({
  source: z.enum(["member", "inferred", "role_brain"]),
  text: z.string().min(1).max(sourcingPromptTextMaximumLength),
});

const input = z.strictObject({
  compensationOverride: z
    .strictObject({
      baseMax: z.number().nullable(),
      totalMax: z.number().nullable(),
      currency: z.string().nullable(),
      memberWords: z.string().trim().min(1).max(2_000),
    })
    .nullable(),
  preferences: z
    .array(z.string().min(1).max(300))
    .max(sourcingBriefSearchMaximumPreferences),
  prompt: z.array(promptSegment).min(1).max(maximumPromptSegments),
  roleId: z.guid(),
  variants: z.array(variant).min(1).max(sourcingBriefSearchMaximumVariants),
});

const output = sourcingSearchProposalDataSchema;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

function conflict(reason: string): ToolResult<never> {
  return { code: "state_conflict", reason, status: "refused" };
}

/**
 * Proposes the paid search of a Role's ready brief. The agent writes the
 * persona prompt the Member reads, marking which parts it added and which came
 * from the Role Brain, plus the web searches to run and a few preferences. Code
 * builds every requirement from the Member's answers, saves one unapproved
 * version and writes a proposal whose card shows the prompt and never the
 * search lines. It starts nothing: the search runs only when the conversation's
 * owner confirms the card, through the confirmation subpath, which no tool
 * reaches. It refuses what the confirmation would refuse anyway, so the Member
 * is not shown a card that cannot work.
 */
export const sourcingProposeSearch = defineAgentTool({
  description:
    "Propose 8–12 title/employer searches to confirm. Role Brain supplies annual pay; pay for this search only uses compensationOverride, not the brief. baseMax/totalMax replace it; both null: off. Quote memberWords.",
  gates: ["exa_search"],
  input,
  modelOutput,
  name: "sourcing_propose_search",
  output,
  personalData: "none",
  resultKind: "sourcing_search_proposal",
  run: async (ctx, request) => {
    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleFailures, role.error.code);
    const { identity } = role;
    // Activating a draft Role needs a time zone and a Role Brain the Member
    // reviewed, which a chat does not collect.
    if (identity.status !== "active") return conflict("role_not_active");

    const brief = await loadSourcingBrief(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      roleId: request.roleId,
    });
    if (!brief.ok) return briefReadFailure(brief.error.code);
    if (brief.state === "none") return conflict("brief_missing");
    const gate = await readRoleBrainGate(ctx, request.roleId);
    if (!gate.ok) return gate.failure;
    let compensationPolicy = resolveRoleCompensationPolicy(
      gate.versionId,
      gate.salaryTexts,
    );
    if (compensationPolicy.source === "unresolved") {
      try {
        const remembered = await ctx.ports.loadSourcingCompensationPolicy({
          ...ctx.actor,
          roleId: request.roleId,
          runId: null,
        });
        if (
          remembered.outcome === "loaded" &&
          remembered.policy?.source === "role_clarification" &&
          remembered.policy.roleBrainVersionId === gate.versionId
        ) {
          compensationPolicy = remembered.policy;
        }
      } catch {
        // An unresolved role budget leaves the search available without a pay filter.
      }
      if (
        compensationPolicy.source === "unresolved" &&
        brief.brief.roleBrainVersionId === gate.versionId
      ) {
        compensationPolicy =
          resolveBriefCompensationClarification(
            gate.versionId,
            brief.brief.items.compensation,
          ) ?? compensationPolicy;
      }
    }
    if (
      request.compensationOverride !== null &&
      request.compensationOverride !== undefined
    ) {
      const override = request.compensationOverride;
      if (
        ctx.memberMessage === null ||
        !ctx.memberMessage
          .toLocaleLowerCase()
          .includes(override.memberWords.toLocaleLowerCase())
      ) {
        return {
          status: "refused",
          code: "invalid_input",
          reason: "member_words_required",
        };
      }
      const budgets = [
        ...(override.baseMax === null
          ? []
          : [
              {
                basis: "base",
                period: "annual",
                currency: override.currency,
                min: null,
                max: override.baseMax,
              },
            ]),
        ...(override.totalMax === null
          ? []
          : [
              {
                basis: "total",
                period: "annual",
                currency: override.currency,
                min: null,
                max: override.totalMax,
              },
            ]),
      ];
      const parsedPolicy = sourcingCompensationPolicySchema.safeParse({
        budgets,
        source: budgets.length === 0 ? "disabled" : "search_override",
        roleBrainVersionId: compensationPolicy.roleBrainVersionId,
      });
      if (!parsedPolicy.success)
        return {
          status: "refused",
          code: "invalid_input",
          reason: "compensation_invalid",
        };
      compensationPolicy = parsedPolicy.data;
    }

    if (!sourcingBriefReadiness(brief.brief, gate.state).ready) {
      return conflict("brief_not_ready");
    }

    const built = buildSearchPrompt(request.prompt);
    if (!built.ok) {
      return { code: "invalid_input", reason: built.reason, status: "refused" };
    }
    // A Role Brain mark the brief cannot back would tell the Member a guess
    // came from their own Role Brain.
    if (
      request.prompt.some((segment) => segment.source === "role_brain") &&
      !briefHasRoleBrainAnswer(brief.brief)
    ) {
      return {
        code: "invalid_input",
        reason: "prompt_role_brain_ungrounded",
        status: "refused",
      };
    }

    const lookups = await ctx.ports.loadAgentConversationGroundedCompanies({
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
    });
    if (lookups.outcome !== "loaded") {
      return failureResult(
        {
          actor_forbidden: { code: "actor_forbidden", status: "refused" },
          invalid_request: { code: "invalid_input", status: "refused" },
          not_found: { code: "not_found", status: "refused" },
        } as const satisfies Record<
          Exclude<typeof lookups.outcome, "loaded">,
          ToolFailure
        >,
        lookups.outcome,
      );
    }

    const compiled = compileSourcingBriefSearch(
      brief.brief,
      {
        preferences: request.preferences,
        summary: built.prompt.promptText,
        variants: request.variants,
      },
      {
        grounded: new Map(
          lookups.companies.map((company) => [
            company.providerCompanyId,
            company.name,
          ]),
        ),
        maximumCostMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
        roleBrainState: gate.state,
      },
    );
    if (!compiled.ok) {
      const { reason } = compiled.refusal;
      return {
        code: briefConflictReasons.has(reason)
          ? "state_conflict"
          : "invalid_input",
        reason,
        status: "refused",
      };
    }

    const saved = await saveAgentSourcingSearch(ctx.ports, {
      ...ctx.actor,
      briefId: brief.briefId,
      briefVersionNumber: brief.versionNumber,
      conversationId: ctx.agent.conversationId,
      correlationId: ctx.correlationId,
      promptText: compiled.promptText,
      roleId: request.roleId,
      spec: compiled.spec,
      toolCallId: ctx.agent.toolCallId,
    });
    if (!saved.ok) return failureResult(saveFailures, saved.error);

    const display = {
      compensationPolicy,
      companyName: identity.company.name,
      costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
      prompt: {
        additions: [...built.prompt.additions],
        promptText: built.prompt.promptText,
      },
      requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
      roleId: identity.roleId,
      roleTitle: identity.title,
    };
    const lockVersion = String(saved.lockVersion);
    const created = await ctx.proposals.create({
      bindings: [
        { resourceId: identity.roleId, resourceType: "role" },
        {
          lockVersion: String(brief.versionNumber),
          resourceId: brief.briefId,
          resourceType: "agent_sourcing_brief",
        },
        {
          lockVersion,
          resourceId: saved.versionId,
          resourceType: "strategy_version",
        },
      ],
      display,
      payload: {
        compensationPolicy,
        batchSize: sourcingProposalRunSettings.batchSize,
        briefId: brief.briefId,
        briefVersionNumber: brief.versionNumber,
        conversationId: ctx.agent.conversationId,
        costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
        expectedLockVersion: lockVersion,
        requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
        roleId: identity.roleId,
        source: sourcingProposalRunSettings.source,
        strategyId: saved.strategyId,
        versionId: saved.versionId,
      },
      tier: "spend",
    });
    if (created.outcome !== "created" && created.outcome !== "replayed") {
      return failureResult(createFailures, created.outcome);
    }
    return {
      data: {
        ...display,
        expiresAt: created.expiresAt.toISOString(),
        proposalId: created.proposalId,
      },
      proposalId: created.proposalId,
      status: "proposed",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "spend",
  toModel: (data) => ({ proposalId: data.proposalId, status: "proposed" }),
  version: 3,
});
