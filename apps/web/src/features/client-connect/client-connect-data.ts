import "server-only";

import { openClientConnectInvitation } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { cache } from "react";

import { loadClientConnectWebRuntime } from "./client-connect-runtime.server";
import {
  clientConnectTokenSchema,
  hashClientConnectToken,
} from "./client-connect-token.server";
import type { PublicClientConnectData } from "./client-connect-view";

const unavailable: PublicClientConnectData = Object.freeze({
  status: "unavailable",
});

async function loadPublicData(token: string): Promise<PublicClientConnectData> {
  const parsed = clientConnectTokenSchema.safeParse(token);
  const runtime = loadClientConnectWebRuntime();
  if (!parsed.success || runtime === null) return unavailable;
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await openClientConnectInvitation(
      database,
      hashClientConnectToken(parsed.data),
    );
    return result.outcome === "loaded"
      ? {
          status: "ready",
          view: {
            invitedByName: result.invitedByName,
            companyName: result.companyName,
            contactName: result.contactName,
            expiresAt: result.expiresAt,
            connectorUrl: runtime.connectorUrl,
          },
        }
      : unavailable;
  } catch {
    return unavailable;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * The private link is the capability; nothing here reads a Member session.
 * Cached per request so the page and its metadata open the link once.
 */
export const loadPublicClientConnectInvitationData = cache(loadPublicData);
