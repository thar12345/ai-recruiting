import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  acceptClientConnection,
  loadClientConnectConsent,
  openClientConnectInvitation,
  type ClientConnectConsentPort,
  type ClientConnectInvitationPort,
} from "@provena/application";
import { createDatabase } from "@provena/database";

import { prepareLocalSupabaseSession } from "../database/local-supabase-session.ts";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.ts";
import { localWebDatabaseUrl } from "../local/environment.ts";
import type {
  ConsentAnswer,
  ConsentPort,
  ConsentRequest,
} from "./simulated-assistant-session.ts";

/**
 * Pressing Allow on the consent page, without the browser. It calls the three application commands
 * the page calls, in the page's order and with the page's hashes: the invite page's open, the consent
 * page's load and the Allow button's accept, each through the web runtime's database door. The page's
 * own cookie and form handling stays with the page and its browser tests.
 *
 * This module imports the database package, which only loads under the `react-server` condition, so
 * the simulator loads it only when a sign-in reaches the consent step.
 */

export type ConsentDatabase = ClientConnectConsentPort &
  ClientConnectInvitationPort;

const sha256Hex = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

/** A consent port over a database door. `close` releases the door and whatever came with it. */
export function createConsentPort(
  database: ConsentDatabase,
  close: () => Promise<void>,
): ConsentPort {
  return {
    accept: async (request: ConsentRequest): Promise<ConsentAnswer> => {
      const handleHash = sha256Hex(request.handle);
      const inviteTokenHash = sha256Hex(request.inviteToken);
      const invitation = await openClientConnectInvitation(
        database,
        inviteTokenHash,
      );
      if (invitation.outcome !== "loaded")
        return { outcome: "invite_required" };
      const consent = await loadClientConnectConsent(
        database,
        handleHash,
        inviteTokenHash,
      );
      if (consent.outcome !== "ready")
        return {
          outcome:
            consent.outcome === "unavailable"
              ? "unavailable"
              : "invite_required",
        };
      const code = randomBytes(32).toString("base64url");
      const result = await acceptClientConnection(database, {
        handleHash,
        inviteTokenHash,
        contactName: request.contactName,
        contactTitle: request.contactTitle,
        companyName: undefined,
        companyDomain: undefined,
        sourceGroups: request.sourceGroups,
        codeHash: sha256Hex(code),
        correlationId: randomUUID(),
      });
      if (result.outcome === "connected")
        return {
          outcome: "connected",
          redirectUri: result.redirectUri,
          state: result.state,
          code,
        };
      return { outcome: result.outcome };
    },
    close,
  };
}

/**
 * The consent port for a database whose local Supabase topology the caller has already verified,
 * such as a test that holds its own session. It opens the web runtime's database door on the fixed
 * local login.
 */
export function openVerifiedLocalConsentPort(): ConsentPort {
  const database = createDatabase(localWebDatabaseUrl, { runtime: "web" });
  return createConsentPort(database, () => database.close());
}

/**
 * The consent port for a standalone run: it takes the local Supabase session lock, verifies that the
 * topology is this worktree's own ready stack, and refuses otherwise, before any database call.
 */
export async function openLocalConsentPort(): Promise<ConsentPort> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared))
    throw new Error("The local Supabase session could not be prepared.");
  const session = prepared.session;
  try {
    const topology = await verifyLocalSupabaseTopology(session.runtime);
    if (!("state" in topology) || topology.state !== "ready")
      throw new Error("The local Supabase stack is not ready.");
    const database = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    return createConsentPort(database, async () => {
      await database.close().catch(() => undefined);
      session.dispose();
    });
  } catch (caught) {
    session.dispose();
    throw caught;
  }
}
