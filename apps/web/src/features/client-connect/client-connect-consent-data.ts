import "server-only";

import { loadClientConnectConsent } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { consentRequesterHosts, suggestedCompanyDomain } from "@provena/domain";
import { cache } from "react";

import { loadClientConnectWebRuntime } from "./client-connect-runtime.server";
import { hashClientConnectToken } from "./client-connect-token.server";
import {
  hashMcpAuthorizationHandle,
  mcpAuthorizationHandleSchema,
  readClientConnectInviteToken,
} from "./client-connect-consent.server";
import type { ClientConnectConsentData } from "./client-connect-consent-view";

const unavailable: ClientConnectConsentData = Object.freeze({
  status: "unavailable",
});
const inviteRequired: ClientConnectConsentData = Object.freeze({
  status: "invite_required",
});

async function loadData(handle: string): Promise<ClientConnectConsentData> {
  const parsed = mcpAuthorizationHandleSchema.safeParse(handle);
  if (!parsed.success || loadClientConnectWebRuntime() === null)
    return unavailable;
  let database: Database | undefined;
  try {
    const inviteToken = await readClientConnectInviteToken();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadClientConnectConsent(
      database,
      hashMcpAuthorizationHandle(parsed.data),
      inviteToken === null ? null : hashClientConnectToken(inviteToken),
    );
    if (result.outcome === "invite_required") return inviteRequired;
    if (result.outcome !== "ready") return unavailable;
    const requester = consentRequesterHosts({
      clientKind: result.clientKind,
      cimdClientId: result.cimdClientId,
      redirectUri: result.redirectUri,
    });
    if (requester === null) return unavailable;
    return {
      status: "ready",
      view: {
        handle: parsed.data,
        requester,
        contactEmail: result.contactEmail,
        contactName: result.contactName,
        companyMode: result.companyMode,
        companyName: result.companyName,
        suggestedDomain: suggestedCompanyDomain(result.contactEmail),
        inviterName: result.inviterName,
      },
    };
  } catch {
    return unavailable;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * The handle in the path and the cookie the invite link set are the two
 * capabilities. A browser with no cookie still has its handle checked, so a
 * dead handle is unavailable and a live one asks for the invite link; nothing here reads a Member session. Every failure is the same
 * unavailable page. Cached per request so the page opens the handle once.
 */
export const loadClientConnectConsentData = cache(loadData);
