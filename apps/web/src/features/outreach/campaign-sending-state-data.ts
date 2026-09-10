import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { requireActiveMember } from "@/lib/auth/require-member";
import {
  toCampaignSendingStateView,
  type CampaignSendingStateView,
} from "./campaign-sending-state-view-model";

export type CampaignSendingStateData =
  | Readonly<{ status: "ready"; view: CampaignSendingStateView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Independent SND-17 DAL read. Callers may load it beside the legacy sending
 * setup projection; either result can fail without erasing the other's truth.
 */
export async function loadCampaignSendingStateData(
  roleId: string,
): Promise<CampaignSendingStateData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCampaignSendingState({
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId,
    });
    if (result.kind === "not_found")
      return Object.freeze({ status: "not_found" });
    if (result.kind === "unavailable")
      return Object.freeze({ status: "unavailable" });
    return Object.freeze({
      status: "ready",
      view: toCampaignSendingStateView(result.value),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
