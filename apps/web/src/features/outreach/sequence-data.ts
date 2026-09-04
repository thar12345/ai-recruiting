import "server-only";

import { loadCampaignSequence } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";

import {
  toCampaignSequenceView,
  type CampaignSequenceData,
} from "@/features/outreach/sequence-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * Load the sequence half of the Role's Outreach tab.
 *
 * It is a second loader beside `loadOutreachSendingData` rather than a wider
 * one, because the two halves of the tab must fail independently: a sequence
 * that cannot be read leaves the sending cards standing, and a sending read
 * that fails does not hide the copy.
 *
 * A database that cannot answer returns `unavailable` rather than throwing: the
 * card has an error state, and a Role whose sequence is momentarily unreadable
 * is not a missing Role.
 */
export async function loadCampaignSequenceData(
  roleId: string,
): Promise<CampaignSequenceData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadCampaignSequence(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
    );
    await database.close();

    if (!result.ok) return Object.freeze({ status: "not_found" });

    return Object.freeze({
      status: "ready",
      view: toCampaignSequenceView(
        result.snapshot,
        roleId,
        new Date(),
        campaignBodySanitizer,
      ),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
