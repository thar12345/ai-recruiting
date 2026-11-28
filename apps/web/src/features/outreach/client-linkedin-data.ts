import "server-only";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { ClientLinkedInSetupData } from "./client-linkedin-view";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  clientMailboxTokenSchema,
  hashClientMailboxToken,
} from "./client-mailbox-token.server";
import type { PublicLinkedInData } from "./client-linkedin-view";

export async function loadPublicLinkedInInvitationData(
  token: string,
): Promise<PublicLinkedInData> {
  if (!clientMailboxTokenSchema.safeParse(token).success)
    return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadClientLinkedInInvitation(
      hashClientMailboxToken(token),
    );
    return result.outcome === "loaded"
      ? { status: "ready", view: result }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function loadClientLinkedInSetupData(
  companyId: string,
  roleId: string,
): Promise<ClientLinkedInSetupData> {
  const actor = await requireActiveMember();
  if (
    !z
      .object({ companyId: z.uuid(), roleId: z.uuid() })
      .strict()
      .safeParse({ companyId, roleId }).success
  )
    return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadClientLinkedInSetup(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { companyId, roleId },
    );
    return result.outcome === "loaded"
      ? { status: "ready", view: result }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export function clientLinkedInConnectionAvailable(): boolean {
  try {
    const config = loadWebServerConfig();
    return Boolean(
      config.heyReachConnectionEnabled &&
      config.heyReachApiKey &&
      config.heyReachWorkspaceId,
    );
  } catch {
    return false;
  }
}
