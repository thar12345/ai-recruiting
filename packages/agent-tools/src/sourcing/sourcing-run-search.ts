import {
  loadRoleIdentity,
  loadSourcingBrief,
  loadSourcingWorkspace,
  sourcingProposalRunSettings,
  type CreateAgentProposedActionResult,
  type LoadRoleIdentityResult,
  type LoadSourcingWorkspaceResult,
} from "@provena/application";
import {
  isSourcingChecklistV2Spec,
  toolResultDataSchemas,
} from "@provena/contracts";
import { sourcingBriefReadiness } from "@provena/domain";
import { z } from "zod";

import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { briefReadFailure } from "./brief-tool-data.ts";

const roleFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;

const workspaceFailures = {
  sourcing_workspace_forbidden: { code: "actor_forbidden", status: "refused" },
  sourcing_workspace_role_not_found: { code: "not_found", status: "refused" },
  sourcing_workspace_thread_not_found: {
    code: "not_found",
    status: "refused",
  },
} as const satisfies Record<
  CommandErrorCode<LoadSourcingWorkspaceResult>,
  ToolFailure
>;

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

const input = z.strictObject({
  roleId: z.uuid(),
  threadId: z.uuid().nullable(),
});

const output = toolResultDataSchemas.sourcing_run_proposal;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

function conflict(reason: string) {
  return {
    code: "state_conflict",
    reason,
    status: "refused",
  } as const;
}

/**
 * Proposes the paid Exa search of a Role's saved search. It writes a proposal
 * and nothing else: the search starts only when the conversation's owner
 * confirms the card, through the confirmation subpath, which no tool reaches.
 * It refuses what the confirmation would refuse anyway, so the Member is not
 * shown a card that cannot work.
 */
export const sourcingRunSearch = defineAgentTool({
  description:
    "Propose the paid search for a Role whose search is saved and approved: it finds candidates on the web and costs up to a stated limit. Nothing runs until the Member confirms the card shown, so say you proposed it, never that it started. Role id from roles_list or roles_get; threadId null means the newest open sourcing chat.",
  gates: ["exa_search"],
  input,
  modelOutput,
  name: "sourcing_run_search",
  output,
  personalData: "none",
  resultKind: "sourcing_run_proposal",
  run: async (ctx, request) => {
    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleFailures, role.error.code);
    const { identity } = role;
    if (identity.status !== "active") return conflict("role_not_active");

    // A brief this chat started and has not finished is not a search to propose.
    // A chat that never started one is not held back: its search was saved and
    // approved on the Role's own screen.
    const brief = await loadSourcingBrief(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      roleId: request.roleId,
    });
    if (!brief.ok) return briefReadFailure(brief.error.code);
    if (
      brief.state === "loaded" &&
      !sourcingBriefReadiness(brief.brief).ready
    ) {
      return conflict("brief_not_ready");
    }

    const workspace = await loadSourcingWorkspace(
      ctx.ports,
      ctx.actor,
      request.roleId,
      request.threadId,
    );
    if (!workspace.ok) {
      return failureResult(workspaceFailures, workspace.error.code);
    }
    const { snapshot } = workspace;
    const thread = snapshot.threads.find(
      (candidate) => candidate.id === snapshot.strategyId,
    );
    if (
      snapshot.strategyId === null ||
      snapshot.currentVersion === null ||
      snapshot.currentVersionId === null ||
      snapshot.lockVersion === null ||
      !isSourcingChecklistV2Spec(snapshot.currentVersion.spec)
    ) {
      return conflict("plan_missing");
    }
    if (thread === undefined) {
      return {
        code: "not_found",
        reason: "thread_not_found",
        status: "refused",
      };
    }
    if (thread.archivedAt !== null) return conflict("thread_archived");
    if (snapshot.latestApprovedVersionId !== snapshot.currentVersionId) {
      return conflict("search_not_approved");
    }
    if (!snapshot.roleBrainApproved) return conflict("role_brain_not_approved");
    if (snapshot.activeRun !== null) return conflict("run_active");

    const display = {
      companyName: identity.company.name,
      costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
      requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
      roleId: identity.roleId,
      roleTitle: identity.title,
      thread: { number: thread.threadNumber, title: thread.title },
      versionNumber: snapshot.currentVersion.versionNumber,
    };
    const lockVersion = String(snapshot.lockVersion);
    const created = await ctx.proposals.create({
      bindings: [
        { resourceId: identity.roleId, resourceType: "role" },
        {
          lockVersion,
          resourceId: snapshot.currentVersionId,
          resourceType: "strategy_version",
        },
      ],
      display,
      payload: {
        batchSize: sourcingProposalRunSettings.batchSize,
        costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
        expectedLockVersion: lockVersion,
        requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
        roleId: identity.roleId,
        source: sourcingProposalRunSettings.source,
        strategyId: snapshot.strategyId,
        versionId: snapshot.currentVersionId,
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
  version: 1,
});
