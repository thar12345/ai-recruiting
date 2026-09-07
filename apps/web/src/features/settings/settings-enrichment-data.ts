import "server-only";

import {
  loadEnrichmentConnectionSummary,
  parseEnrichmentConnectionSummary,
  type EnrichmentConnectionReadPort,
  type EnrichmentConnectionSummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { requireActiveMember } from "@/lib/auth/require-member";

export type SettingsEnrichmentView = EnrichmentConnectionSummary;

export type SettingsEnrichmentStore = EnrichmentConnectionReadPort &
  Readonly<{
    close(): Promise<void>;
  }>;

/** The read has its own guarded handle; other Settings sections fail independently. */
export async function loadSettingsEnrichmentData(
  createStore: () => SettingsEnrichmentStore = () =>
    createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" }),
): Promise<SettingsEnrichmentView> {
  const actor = await requireActiveMember();
  let store: SettingsEnrichmentStore | undefined;
  try {
    store = createStore();
    return await loadEnrichmentConnectionSummary(store, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
  } catch {
    return parseEnrichmentConnectionSummary(null);
  } finally {
    await store?.close().catch(() => undefined);
  }
}
