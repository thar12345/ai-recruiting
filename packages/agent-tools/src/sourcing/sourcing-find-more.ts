import {
  loadAgentSourcingThread,
  loadRoleIdentity,
  loadSourcingBrief,
  loadSourcingPackFrame,
  loadSourcingWorkspace,
  sourcingProposalRunSettings,
  type AgentSourcingThreadRefusal,
  type CreateAgentProposedActionResult,
  type LoadRoleIdentityResult,
  type LoadSourcingWorkspaceResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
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
import { packFailures } from "./pack-failures.ts";

const roleFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;

const threadFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  no_thread: { code: "state_conflict", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  role_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<AgentSourcingThreadRefusal, ToolFailure>;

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
  /** The pack to continue; null for the newest pack of this chat's search. */
  packId: z.guid().nullable(),
  roleId: z.guid(),
});

const output = toolResultDataSchemas.sourcing_find_more_proposal;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

function conflict(reason: string): ToolResult<never> {
  return { code: "state_conflict", reason, status: "refused" };
}

/**
 * Proposes more people from the search this chat already ran: the next web
 * searches of its plan, as a new pack that carries the pack it continues. It
 * writes no search version and compiles nothing, so it is only for a search the
 * brief still describes, and every refusal it can foresee comes before a card:
 * a brief edited since, a search nobody approved, a pack that is not the newest
 * or not finished, a plan with no search left, a pack made on an earlier version of the search, a
 * search already running. It
 * starts nothing; the run starts only when the conversation's owner confirms the
 * card, through the confirmation subpath no tool reaches.
 */
export const sourcingFindMore = defineAgentTool({
  description:
    "Propose a search continuation. Null packId selects newest. Keep its confirmed pay limits. Member confirms before running.",
  gates: ["exa_search"],
  input,
  modelOutput,
  name: "sourcing_find_more",
  output,
  personalData: "none",
  resultKind: "sourcing_find_more_proposal",
  run: async (ctx, request) => {
    const thread = await loadAgentSourcingThread(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      roleId: request.roleId,
    });
    if (thread.outcome !== "loaded") {
      return thread.outcome === "no_thread"
        ? conflict("no_search")
        : failureResult(threadFailures, thread.outcome);
    }

    const brief = await loadSourcingBrief(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      roleId: request.roleId,
    });
    if (!brief.ok) return briefReadFailure(brief.error.code);
    if (brief.state === "none") return conflict("brief_missing");
    // The brief is append-only, so a different row is a brief edited since the
    // search was compiled; so is a version written without one.
    if (brief.briefId !== thread.currentVersionBriefId) {
      return conflict("brief_changed_since_search");
    }

    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleFailures, role.error.code);
    const { identity } = role;
    if (identity.status !== "active") return conflict("role_not_active");

    // Readiness needs the Role Brain's state; it is read after the Role itself
    // so a missing or draft Role is named first.
    const gate = await readRoleBrainGate(ctx, request.roleId);
    if (!gate.ok) return gate.failure;
    if (!sourcingBriefReadiness(brief.brief, gate.state).ready) {
      return conflict("brief_not_ready");
    }

    const workspace = await loadSourcingWorkspace(
      ctx.ports,
      ctx.actor,
      request.roleId,
      thread.strategyId,
    );
    if (!workspace.ok) {
      return failureResult(workspaceFailures, workspace.error.code);
    }
    const { snapshot } = workspace;
    const parent = snapshot.latestRun;
    if (
      snapshot.strategyId !== thread.strategyId ||
      snapshot.currentVersionId === null ||
      snapshot.lockVersion === null ||
      parent === null ||
      parent.source !== "exa_search"
    ) {
      return conflict("no_search");
    }
    if (!snapshot.roleBrainApproved) return conflict("role_brain_not_approved");
    if (snapshot.activeRun !== null) return conflict("run_active");
    if (request.packId !== null && request.packId !== parent.id) {
      return conflict("not_newest_pack");
    }
    if (parent.status !== "completed") return conflict("pack_not_finished");
    if (snapshot.latestApprovedVersionId !== snapshot.currentVersionId) {
      return conflict("search_not_approved");
    }
    switch (parent.findMore.reason) {
      case "not_completed":
        return conflict("pack_not_finished");
      case "pool_exhausted":
      case "no_cursor":
        return conflict("plan_exhausted");
      case "not_approved":
        return conflict("search_not_approved");
      // The request door refuses a continuation of a pack made on another
      // version of the search, so a card for it could never run.
      case "pool_changed_possible":
        return conflict("pack_version_changed");
      // The door still settles whether the pool itself changed, when the Member
      // confirms.
      case "none":
        break;
    }
    // `none` with nothing available is a cursor at or past the end of the plan.
    if (!parent.findMore.available) return conflict("plan_exhausted");

    const pack = await loadSourcingPackFrame(ctx.ports, {
      ...ctx.actor,
      packId: parent.id,
      roleId: request.roleId,
    });
    if (!pack.ok) return failureResult(packFailures, pack.error.code);
    const compensation = await ctx.ports.loadSourcingCompensationPolicy({
      ...ctx.actor,
      roleId: request.roleId,
      runId: parent.id,
    });
    if (compensation.outcome !== "loaded")
      return {
        status: "refused",
        code:
          compensation.outcome === "actor_forbidden"
            ? "actor_forbidden"
            : "not_found",
        reason: "compensation_policy_unavailable",
      };

    const display = {
      compensationPolicy: compensation.policy,
      briefVersionNumber: brief.versionNumber,
      companyName: identity.company.name,
      costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
      pack: {
        matches: pack.pack.matches,
        nearMisses: pack.pack.nearMisses,
        packId: pack.pack.packId,
        runNumber: pack.pack.runNumber,
        threadNumber: pack.pack.threadNumber,
      },
      requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
      roleId: identity.roleId,
      roleTitle: identity.title,
    };
    const lockVersion = String(snapshot.lockVersion);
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
          resourceId: snapshot.currentVersionId,
          resourceType: "strategy_version",
        },
        { resourceId: parent.id, resourceType: "sourcing_run" },
      ],
      display,
      payload: {
        compensationPolicy: compensation.policy,
        batchSize: sourcingProposalRunSettings.batchSize,
        briefId: brief.briefId,
        briefVersionNumber: brief.versionNumber,
        conversationId: ctx.agent.conversationId,
        costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
        expectedLockVersion: lockVersion,
        parentRunId: parent.id,
        requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
        roleId: identity.roleId,
        source: sourcingProposalRunSettings.source,
        strategyId: thread.strategyId,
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
