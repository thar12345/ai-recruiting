import "server-only";

import { loadSettingsSendingHealth } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export async function loadRoleMailboxHealthData(roleId: string) {
  const actor = await requireActiveMember();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      roleId,
    )
  )
    return Object.freeze({ kind: "unavailable" as const });
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const block = await loadSettingsSendingHealth(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    await database.close();
    if (block.kind === "unavailable") return block;
    return Object.freeze({
      generatedAt: block.generatedAt.toISOString(),
      kind: "available" as const,
      mailboxes: Object.freeze(
        block.mailboxes
          .filter((mailbox) => mailbox.roleId === roleId.toLowerCase())
          .map((mailbox) =>
            Object.freeze({
              allTime: mailbox.allTime,
              bounceRateThreshold: mailbox.bounceRateThreshold,
              complaintRateThreshold: mailbox.complaintRateThreshold,
              complaints: mailbox.complaints,
              email: mailbox.email,
              halt:
                mailbox.halt.kind === "none"
                  ? mailbox.halt
                  : Object.freeze({
                      ...mailbox.halt,
                      haltedAt: mailbox.halt.haltedAt.toISOString(),
                    }),
              minimumWindowSends: mailbox.minimumWindowSends,
              sendingInboxId: mailbox.sendingInboxId,
              sevenDay: mailbox.sevenDay,
              today: mailbox.today,
              waitingCandidateCount: mailbox.waitingCandidateCount,
            }),
          ),
      ),
      roleId: roleId.toLowerCase(),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ kind: "unavailable" as const });
  }
}

export type RoleMailboxHealthView = Awaited<
  ReturnType<typeof loadRoleMailboxHealthData>
>;
