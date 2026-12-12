import { createSourcingFixture, withOwnerClient } from "./sourcing-fixture";
import type { ChatFixture } from "./chat-fixture";

/**
 * A chat holding a real proposal to change a Role's status, made the way the
 * agent makes one: a scripted turn calls the proposal tool on a Role in focus,
 * and the tool writes the proposal through its door under the turn's fence.
 * Nothing here confirms it; the story does that by clicking.
 */
export type RoleStatusProposalFixture = Readonly<{
  chatId: string;
  companyName: string;
  proposalId: string;
  roleId: string;
  roleTitle: string;
}>;

/** The zone a seeded draft Role keeps, as the card shows it. */
export const draftRoleTimeZone = "America/Toronto";

/** Turns the fixture's active Role into a draft that keeps a stored time zone. */
async function makeDraftRole(roleId: string): Promise<void> {
  await withOwnerClient("provena-e2e-draft-role-with-zone", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const updated = await owner.query(
        `update app.roles set status = 'draft'::app.role_status,
           activated_at = null, time_zone = $2::text,
           lock_version = lock_version + 1
         where id = $1::uuid and status = 'active'::app.role_status`,
        [roleId, draftRoleTimeZone],
      );
      if (updated.rowCount !== 1) {
        throw new Error("Synthetic Role status fixture failed.");
      }
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

async function seed(
  chat: ChatFixture,
  memberId: string,
  call: Readonly<{
    input: (roleId: string) => Readonly<Record<string, unknown>>;
    message: string;
    reply: string;
    toolName: "roles_propose_activation" | "roles_propose_archive";
  }>,
  prepare: (roleId: string) => Promise<void>,
): Promise<RoleStatusProposalFixture> {
  const role = await createSourcingFixture(memberId);
  await prepare(role.roleId);
  const turn = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: role.companyId, roleId: role.roleId },
    message: call.message,
    openGates: [],
    script: [
      {
        toolCalls: [
          { input: call.input(role.roleId), toolName: call.toolName },
        ],
      },
      { text: [call.reply] },
    ],
  });
  const proposals = await chat.queryOwner<{ id: string }>(
    "select id from app.agent_proposed_actions where conversation_id = $1::uuid",
    [turn.conversationId],
  );
  const proposalId = proposals[0]?.id;
  if (proposals.length !== 1 || proposalId === undefined) {
    throw new Error("Synthetic Role status proposal fixture failed.");
  }
  return Object.freeze({
    chatId: turn.conversationId,
    companyName: role.companyName,
    proposalId,
    roleId: role.roleId,
    roleTitle: role.roleTitle,
  });
}

/** A draft Role with an approved Role Brain and a stored zone, and a proposal to activate it. */
export function seedActivationProposal(
  chat: ChatFixture,
  memberId: string,
): Promise<RoleStatusProposalFixture> {
  return seed(
    chat,
    memberId,
    {
      input: (roleId) => ({ roleId, timeZone: null }),
      message: "Move this role from draft to active",
      reply: "I proposed activating the Role. Confirm it when you are ready.",
      toolName: "roles_propose_activation",
    },
    makeDraftRole,
  );
}

/** An active Role and a proposal to archive it. */
export function seedArchiveProposal(
  chat: ChatFixture,
  memberId: string,
): Promise<RoleStatusProposalFixture> {
  return seed(
    chat,
    memberId,
    {
      input: (roleId) => ({ roleId }),
      message: "Archive this role",
      reply: "I proposed archiving the Role. Confirm it when you are ready.",
      toolName: "roles_propose_archive",
    },
    () => Promise.resolve(),
  );
}

export type RoleStatusRow = Readonly<{
  activatedAudits: number;
  archivedAudits: number;
  lockVersion: string;
  runCount: number;
  status: string;
  timeZone: string | null;
}>;

/** The Role as the database holds it, with the audit rows its status changes wrote. */
export async function readRoleStatusRow(
  chat: ChatFixture,
  roleId: string,
): Promise<RoleStatusRow> {
  const rows = await chat.queryOwner<RoleStatusRow>(
    `select role_row.status::text as status, role_row.time_zone as "timeZone",
       role_row.lock_version::text as "lockVersion",
       (select count(*)::int from app.audit_events as audit_row
         where audit_row.resource_id = role_row.id
           and audit_row.action = 'role.activated') as "activatedAudits",
       (select count(*)::int from app.audit_events as audit_row
         where audit_row.resource_id = role_row.id
           and audit_row.action = 'role.archived') as "archivedAudits",
       (select count(*)::int from app.sourcing_runs as run_row
         where run_row.role_id = role_row.id) as "runCount"
     from app.roles as role_row where role_row.id = $1::uuid`,
    [roleId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Synthetic Role is missing.");
  return row;
}
