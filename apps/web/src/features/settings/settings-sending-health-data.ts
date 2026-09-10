import "server-only";

import {
  loadSettingsSendingHealth,
  type SettingsSendingHealth,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

type AvailableHealth = Extract<SettingsSendingHealth, { kind: "available" }>;

export type SettingsSendingHealthView =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      generatedAt: string;
      kind: "available";
      mailboxes: readonly (Omit<
        AvailableHealth["mailboxes"][number],
        "halt"
      > & {
        halt:
          | Readonly<{ kind: "none" }>
          | Readonly<{
              haltedAt: string;
              kind: "halted";
              rate: number;
              reason: "bounce_rate" | "complaint_rate";
              windowSent: number;
            }>;
      })[];
      operatorAttentionCount: number;
      today: AvailableHealth["today"];
    }>;

export async function loadSettingsSendingHealthData(): Promise<SettingsSendingHealthView> {
  const actor = await requireActiveMember();
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const health = await loadSettingsSendingHealth(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    await database.close();
    if (health.kind === "unavailable") return health;
    return Object.freeze({
      generatedAt: health.generatedAt.toISOString(),
      kind: "available",
      mailboxes: Object.freeze(
        health.mailboxes.map((mailbox) =>
          Object.freeze({
            ...mailbox,
            halt:
              mailbox.halt.kind === "none"
                ? mailbox.halt
                : Object.freeze({
                    ...mailbox.halt,
                    haltedAt: mailbox.halt.haltedAt.toISOString(),
                  }),
          }),
        ),
      ),
      operatorAttentionCount: health.operatorAttentionCount,
      today: health.today,
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ kind: "unavailable" });
  }
}
