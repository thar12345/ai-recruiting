import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  ClientMailboxesData,
  PublicMailboxInvitationData,
} from "./client-mailbox-view";
import {
  clientMailboxTokenSchema,
  hashClientMailboxToken,
} from "./client-mailbox-token.server";

export async function loadClientMailboxesData(
  scope: Readonly<{ companyId: string; roleId: string | null }>,
): Promise<ClientMailboxesData> {
  const actor = await requireActiveMember();
  if (
    !z
      .object({ companyId: z.uuid(), roleId: z.uuid().nullable() })
      .strict()
      .safeParse(scope).success
  )
    return { status: "not_found" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadClientMailboxes(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      scope,
    );
    if (result.outcome === "loaded") return { status: "ready", view: result };
    return { status: "not_found" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function loadPublicMailboxInvitationData(
  token: string,
  kind: "connect" | "admin",
): Promise<PublicMailboxInvitationData> {
  const parsed = clientMailboxTokenSchema.safeParse(token);
  if (!parsed.success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadClientMailboxInvitation(
      hashClientMailboxToken(parsed.data),
      kind,
    );
    if (result.outcome !== "loaded") return { status: "unavailable" };
    // An administrator capability never carries a mailbox authorization URL,
    // even if a future database projection accidentally includes one.
    const authorizationUrl =
      kind === "connect" && safeGoogleAuthorizationUrl(result.authorizationUrl)
        ? result.authorizationUrl
        : null;
    return { status: "ready", view: { ...result, authorizationUrl } };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function safeGoogleAuthorizationUrl(value: string | null): boolean {
  if (value === null || value.length > 8192) return false;
  try {
    const url = new URL(value);
    return (
      url.origin === "https://accounts.google.com" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === "" &&
      ["/o/oauth2/auth", "/o/oauth2/v2/auth"].includes(url.pathname)
    );
  } catch {
    return false;
  }
}
