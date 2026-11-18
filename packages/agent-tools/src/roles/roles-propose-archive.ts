import { loadRoleActivation, loadRoleIdentity } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import type { ToolResult } from "../contract.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import {
  roleActivationReadFailures,
  roleProposalCreateFailures,
} from "./role-proposal-failures.ts";
import { roleReadFailures } from "./role-read-failures.ts";

const input = z.strictObject({ roleId: z.guid() });

const output = toolResultDataSchemas.role_archive_proposal;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

function conflict(reason: string): ToolResult<never> {
  return { code: "state_conflict", reason, status: "refused" };
}

/**
 * Proposes archiving a Role. Archiving is permanent, stops the Role's campaign
 * and releases its mailboxes, so it is only ever a proposal: the Role changes
 * when the conversation's owner confirms the card, through the confirmation
 * subpath, which no tool reaches. The tool refuses a Role that is already
 * archived and a Role of an inactive Company. Whether outreach is still going
 * out is the archive door's to say when the Member confirms.
 */
export const rolesProposeArchive = defineAgentTool({
  description:
    "Propose archiving a Role. Archiving is permanent: it stops the campaign and releases the mailboxes. The Role is unchanged until the Member confirms the card: say you proposed it, never that it is archived.",
  gates: [],
  input,
  modelOutput,
  name: "roles_propose_archive",
  output,
  personalData: "none",
  resultKind: "role_archive_proposal",
  run: async (ctx, request) => {
    const role = await loadRoleIdentity(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!role.ok) return failureResult(roleReadFailures, role.error.code);
    const { identity } = role;
    if (identity.status === "archived")
      return conflict("role_already_archived");

    const activation = await loadRoleActivation(
      ctx.ports,
      ctx.actor,
      request.roleId,
    );
    if (activation.outcome !== "loaded") {
      return failureResult(roleActivationReadFailures, activation.outcome);
    }
    if (activation.snapshot.readiness === "company_inactive") {
      return conflict("company_inactive");
    }

    const display = {
      companyName: identity.company.name,
      roleId: identity.roleId,
      roleStatus: identity.status,
      roleTitle: identity.title,
    };
    const created = await ctx.proposals.create({
      bindings: [
        {
          lockVersion: String(activation.snapshot.roleLockVersion),
          resourceId: identity.roleId,
          resourceType: "role",
        },
      ],
      display,
      payload: { roleId: identity.roleId },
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
