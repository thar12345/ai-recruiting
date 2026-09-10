import "server-only";

import {
  loadSendingConnectionSummary,
  type ConnectionSummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * The Instantly connection as Settings renders it: the stored status, when it
 * was last checked, the code the check recorded, and the mailbox counts. The
 * dates cross to the client as ISO strings.
 */
export type SettingsConnectionView = Readonly<{
  globalUnmatchedReplyCount: number;
  lastCheckedAt: string | null;
  lastErrorCode: string | null;
  mailboxes: ConnectionSummary["mailboxes"];
  status: ConnectionSummary["status"];
  webhookState: ConnectionSummary["webhookState"];
}>;

/**
 * Load the stored sending connection, or null when it cannot be read.
 *
 * Null is unavailability, never "not configured": the card says the status is
 * unavailable rather than claiming a connection that was never configured, and
 * a `pending` summary — no probe has run — is a loaded fact, not a failure.
 * This runs on its own handle so a failing connection read leaves the Member
 * allowlist rendering, and a failing allowlist read leaves this one rendering.
 */
export async function loadSettingsConnectionData(): Promise<SettingsConnectionView | null> {
  const actor = await requireActiveMember();
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const summary = await loadSendingConnectionSummary(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      "instantly",
    );
    await database.close();
    if (summary === null) return null;
    return Object.freeze({
      globalUnmatchedReplyCount: summary.globalUnmatchedReplyCount,
      lastCheckedAt: summary.lastHealthCheckAt?.toISOString() ?? null,
      lastErrorCode: summary.lastErrorCode,
      mailboxes: summary.mailboxes,
      status: summary.status,
      webhookState: summary.webhookState,
    });
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}
