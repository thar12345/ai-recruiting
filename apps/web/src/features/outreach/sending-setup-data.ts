import "server-only";

import {
  loadRoleOutreachSetup,
  type RoleOutreachSetupSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  defaultSendingIdentity,
  proposeLookalikeDomain,
  type SendingIdentity,
} from "@provena/domain";

import {
  toOutreachSendingView,
  type OutreachSendingData,
} from "@/features/outreach/sending-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

function identityFor(
  snapshot: RoleOutreachSetupSnapshot,
): SendingIdentity | null {
  const identity = defaultSendingIdentity({
    companyName: snapshot.companyName,
    hiringManagerName: snapshot.hiringManagerName,
  });
  return identity.ok ? identity.value : null;
}

/**
 * Load the sending half of the Role's Outreach tab. The five states the tab
 * renders are derived from this one projection, so the page never branches on a
 * route or a query parameter to show a different state.
 *
 * A database that cannot answer returns `unavailable` rather than throwing: the
 * tab has an error state for every card, and a Role whose sending setup is
 * momentarily unreadable is not a missing Role.
 */
export async function loadOutreachSendingData(
  roleId: string,
): Promise<OutreachSendingData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadRoleOutreachSetup(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      new Date(),
      identityFor,
    );
    await database.close();

    if (!result.ok) return Object.freeze({ status: "not_found" });

    const proposed = proposeLookalikeDomain(result.setup.companySlug);
    return Object.freeze({
      status: "ready",
      view: toOutreachSendingView(
        result.setup,
        proposed.ok ? proposed.value : null,
        new Date(),
      ),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
