import "server-only";

import {
  loadEnrichmentConnectionSummary,
  parseEnrichmentConnectionSummary,
  type EnrichmentConnectionReadPort,
  type EnrichmentConnectionSummary,
} from "@provena/application";
import { requireActiveMember } from "@/lib/auth/require-member";

export type SettingsEnrichmentView = EnrichmentConnectionSummary;

export type SettingsEnrichmentStore = EnrichmentConnectionReadPort &
  Readonly<{
    close(): Promise<void>;
  }>;

/** M5 supplies the isolated protected-read handle; no provider or configuration read. */
export async function loadSettingsEnrichmentData(
  createStore: () => SettingsEnrichmentStore,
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
