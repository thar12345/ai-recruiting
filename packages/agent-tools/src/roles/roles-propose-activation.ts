import { loadRoleActivation, loadRoleIdentity } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { parseReviewedIanaTimeZone } from "@provena/domain";
import { z } from "zod";

import type { ToolResult } from "../contract.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { roleReadFailures } from "./role-read-failures.ts";
import {
  roleActivationReadFailures,
  roleProposalCreateFailures,
} from "./role-proposal-failures.ts";

const input = z.strictObject({
  roleId: z.guid(),
  /** A zone the Member named; null keeps the one the Role stores. */
  timeZone: z.string().min(1).max(64).nullable(),
});

const output = toolResultDataSchemas.role_activation_proposal;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

function conflict(reason: string): ToolResult<never> {
  return { code: "state_conflict", reason, status: "refused" };
}

/**
 * Proposes moving a draft Role to active. It writes a proposal and nothing
 * else: the Role changes only when the conversation's owner confirms the card,
 * through the confirmation subpath, which no tool reaches. It refuses what the
 * confirmation would refuse anyway, so the Member is not shown a card that
 * cannot work. The card names the time zone, so confirming it is the Member's
 * review of the zone the Role will store.
 */
export const rolesProposeActivation = defineAgentTool({
  description:
    "Propose activating a draft Role. It stays a draft until the Member confirms the card: say you proposed it, never that it is active. timeZone: an IANA name the Member gave, else null for the Role's own.",
  gates: [],
  input,
  modelOutput,
  name: "roles_propose_activation",
  output,
  personalData: "none",
  resultKind: "role_activation_proposal",
  run: async (ctx, request) => {
    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleReadFailures, role.error.code);
    const { identity } = role;

    const activation = await loadRoleActivation(
      ctx.ports,
      ctx.actor,
      request.roleId,
    );
    if (activation.outcome !== "loaded") {
      return failureResult(roleActivationReadFailures, activation.outcome);
    }
    const { snapshot } = activation;
    if (snapshot.readiness === "company_inactive") {
      return conflict("company_inactive");
    }
    if (snapshot.readiness === "not_draft") return conflict("role_not_draft");
    if (
      snapshot.readiness === "role_brain_not_approved" ||
      snapshot.roleBrainVersionId === null
    ) {
      return conflict("role_brain_not_approved");
    }

    const named = request.timeZone === null ? null : request.timeZone.trim();
    const namedZone = named === null ? null : parseReviewedIanaTimeZone(named);
    if (named !== null && namedZone === null) {
      return {
        code: "invalid_input",
        reason: "time_zone_invalid",
        status: "refused",
      };
    }
    // A stored zone the database does not know reads as missing, so only a
    // ready Role's zone is one the activation would accept.
    const storedZone =
      snapshot.readiness === "ready" ? snapshot.timeZone : null;
    const timeZone = namedZone ?? storedZone;
    if (timeZone === null) return conflict("time_zone_missing");

    const display = {
      companyName: identity.company.name,
      roleId: identity.roleId,
      roleTitle: identity.title,
      timeZone,
      timeZoneSource: timeZone === storedZone ? "role" : "member",
    } as const;
    const lockVersion = String(snapshot.roleLockVersion);
    const created = await ctx.proposals.create({
      bindings: [
        {
          lockVersion,
          resourceId: identity.roleId,
          resourceType: "role",
        },
        {
          resourceId: snapshot.roleBrainVersionId,
          resourceType: "role_brain_version",
        },
      ],
      display,
      payload: {
        expectedRoleBrainVersionId: snapshot.roleBrainVersionId,
        expectedRoleLockVersion: lockVersion,
        reviewedTimeZone: timeZone,
        roleId: identity.roleId,
      },
      tier: "hard_to_undo",
    });
    if (created.outcome !== "created" && created.outcome !== "replayed") {
      return failureResult(roleProposalCreateFailures, created.outcome);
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
  tier: "hard_to_undo",
  toModel: (data) => ({ proposalId: data.proposalId, status: "proposed" }),
  version: 1,
});
