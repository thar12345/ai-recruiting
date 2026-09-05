import "server-only";

import {
  loadCampaignCopyDraftState,
  loadCampaignSequence,
  type CampaignCopyDraftStateSnapshot,
} from "@provena/application";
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
    const session = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await loadCampaignSequence(database, session, roleId);
    // The drafting state is a second, independent read. A draft state that
    // cannot be answered leaves the stored copy standing and simply offers no
    // drafting action, the way a sending read that fails does not hide it.
    let draft: CampaignCopyDraftStateSnapshot | null = null;
    // A read that could not answer says nothing about the Company Brain, and
    // the card must not claim drafting is waiting on research it never looked
    // for, so the wait is false unless the read said so.
    let companyBrainPending = false;
    try {
      const draftState = await loadCampaignCopyDraftState(
        database,
        session,
        roleId,
      );
      draft = draftState.ok ? draftState.draft : null;
      companyBrainPending = draftState.ok && draftState.companyBrainPending;
    } catch {
      draft = null;
      companyBrainPending = false;
    }
    await database.close();

    if (!result.ok) return Object.freeze({ status: "not_found" });

    return Object.freeze({
      status: "ready",
      view: toCampaignSequenceView(
        result.snapshot,
        draft,
        companyBrainPending,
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
