import "server-only";

import type {
  SlackConnectionChannelView,
  SlackConnectionSummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";

export type SettingsSlackChannelPill =
  "pending" | "declined" | "connected" | "unhealthy";

export type SettingsSlackChannelRow = Readonly<{
  channelName: string;
  companyName: string;
  companySlug: string;
  id: string;
  pill: SettingsSlackChannelPill;
}>;

/**
 * The Slack connection as Settings renders it. `not_configured` covers the
 * gate being off, no probe having run yet, and a probe that found no token:
 * each is the same instruction to the operator. Dates cross as ISO strings.
 */
export type SettingsSlackView =
  | Readonly<{ status: "not_configured" }>
  | Readonly<{
      channels: readonly SettingsSlackChannelRow[];
      generatedAt: string;
      lastCheckedAt: string | null;
      status: "connected" | "degraded";
      teamName: string | null;
    }>
  | Readonly<{
      channels: readonly SettingsSlackChannelRow[];
      code: string;
      status: "disconnected";
    }>
  | Readonly<{ status: "unavailable" }>;

/** Codes the probe writes that mean "nothing to connect with" rather than a refusal. */
const notConfiguredCodes: ReadonlySet<string> = new Set([
  "not_probed",
  "provider_not_configured",
]);

export function settingsSlackChannelPill(
  channel: Pick<SlackConnectionChannelView, "status" | "inviteState">,
): SettingsSlackChannelPill {
  switch (channel.status) {
    case "connected":
      return "connected";
    case "disconnected":
      return "unhealthy";
    default:
      return channel.inviteState === "declined" ? "declined" : "pending";
  }
}

export function toSettingsSlackView(
  summary: SlackConnectionSummary,
  generatedAt: Date,
): SettingsSlackView {
  const channels = Object.freeze(
    summary.channels.map((channel) =>
      Object.freeze({
        channelName: channel.channelName,
        companyName: channel.companyName,
        companySlug: channel.companySlug,
        id: channel.id,
        pill: settingsSlackChannelPill(channel),
      }),
    ),
  );
  const connection = summary.connection;
  if (connection === null || connection.status === "pending") {
    return Object.freeze({ status: "not_configured" });
  }
  if (connection.status === "disconnected" || connection.status === "revoked") {
    if (
      connection.lastErrorCode === null ||
      notConfiguredCodes.has(connection.lastErrorCode)
    ) {
      return Object.freeze({ status: "not_configured" });
    }
    return Object.freeze({
      channels,
      code: connection.lastErrorCode,
      status: "disconnected",
    });
  }
  // The channel writers never set `degraded`, but the tile has a state for it
  // and a stored row that says so is reported as such rather than as healthy.
  return Object.freeze({
    channels,
    generatedAt: generatedAt.toISOString(),
    lastCheckedAt: connection.lastCheckedAt?.toISOString() ?? null,
    status: connection.status,
    teamName: connection.teamName,
  });
}

/**
 * Load the stored Slack connection, or `unavailable` when it cannot be read.
 * With the gate off nothing is read. This runs on its own handle so a failing
 * read leaves the other Settings cards rendering.
 */
export async function loadSettingsSlackData(): Promise<SettingsSlackView> {
  if (!slackClientApprovalEnabled()) {
    return Object.freeze({ status: "not_configured" });
  }
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadSlackConnectionSummary({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    await database.close();
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    return toSettingsSlackView(result.summary, new Date());
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
