import "server-only";

import type {
  CompanySlackChannelRequestView,
  CompanySlackChannelView,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * The Company page's Slack channel card as the client renders it. Dates cross
 * as ISO strings; `generatedAt` is the clock every relative time and the
 * resend interval are read against, so the card and the server agree.
 */
export type CompanySlackChannelCardChannel = Readonly<{
  id: string;
  channelName: string;
  status: CompanySlackChannelView["status"];
  inviteState: CompanySlackChannelView["inviteState"];
  invitedEmail: string | null;
  inviteSentAt: string | null;
  inviteLastSentAt: string | null;
  /** The later of the last send and the last invitation event; a declined invitation dates from it. */
  inviteStateChangedAt: string | null;
  healthReason: CompanySlackChannelView["healthReason"];
  lastCheckedAt: string | null;
  remoteTeamCount: number;
  clientJoinedAt: string | null;
  /** `https://app.slack.com/client/<team>/<channel>`, or null until both ids are known. */
  openInSlackHref: string | null;
  /** True when a client team is on the channel, so its directory can be searched. */
  directorySearchable: boolean;
  /** Slack's error code from the last probe, read only for a `token_invalid` channel. */
  tokenErrorCode: string | null;
}>;

export type CompanySlackChannelCardRequest = Readonly<{
  status: CompanySlackChannelRequestView["status"];
  failureCode: string | null;
  requestedName: string;
}>;

export type CompanySlackChannelCardView = Readonly<{
  channel: CompanySlackChannelCardChannel | null;
  companyId: string;
  companyName: string;
  companySlug: string;
  generatedAt: string;
  request: CompanySlackChannelCardRequest | null;
  suggestedInviteEmail: string | null;
  suggestedName: string | null;
}>;

export type CompanySlackChannelState =
  | Readonly<{ status: "ready"; view: CompanySlackChannelCardView }>
  | Readonly<{ status: "not_configured" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

const slackClientBaseUrl = "https://app.slack.com/client";

export function slackChannelOpenHref(
  installationTeamId: string | null,
  permalinkChannelId: string | null,
): string | null {
  return installationTeamId === null || permalinkChannelId === null
    ? null
    : `${slackClientBaseUrl}/${installationTeamId}/${permalinkChannelId}`;
}

/** The web runtime's copy of the gate; unreadable configuration keeps it closed. */
export function slackClientApprovalEnabled(): boolean {
  try {
    return loadWebServerConfig().slackClientApprovalEnabled;
  } catch {
    return false;
  }
}

function toCardChannel(
  channel: CompanySlackChannelView,
  tokenErrorCode: string | null,
): CompanySlackChannelCardChannel {
  return Object.freeze({
    id: channel.id,
    channelName: channel.channelName,
    status: channel.status,
    inviteState: channel.inviteState,
    invitedEmail: channel.invitedEmail,
    inviteSentAt: channel.inviteSentAt?.toISOString() ?? null,
    inviteLastSentAt: channel.inviteLastSentAt?.toISOString() ?? null,
    inviteStateChangedAt: channel.inviteStateChangedAt?.toISOString() ?? null,
    healthReason: channel.healthReason,
    lastCheckedAt: channel.lastCheckedAt?.toISOString() ?? null,
    remoteTeamCount: channel.remoteTeamCount,
    clientJoinedAt: channel.clientJoinedAt?.toISOString() ?? null,
    openInSlackHref: slackChannelOpenHref(
      channel.installationTeamId,
      channel.permalinkChannelId,
    ),
    directorySearchable:
      channel.status === "connected" && channel.remoteTeamIds.length > 0,
    tokenErrorCode,
  });
}

/**
 * Load the Company's Slack channel for the card, or a state that says why it
 * cannot be shown. With the gate off nothing is read: the card says Slack is
 * not configured and offers no control. This runs on its own handle so a
 * failing read leaves the Brain, Roles and operations rendering.
 */
export async function loadCompanySlackChannelData(
  identity: Readonly<{ companyId: string; name: string; slug: string }>,
): Promise<CompanySlackChannelState> {
  if (!slackClientApprovalEnabled()) {
    return Object.freeze({ status: "not_configured" });
  }
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCompanySlackChannel(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    if (result.outcome === "not_found") {
      await database.close();
      return Object.freeze({ status: "not_found" });
    }
    // The page's own guard admitted this Member a moment ago; a refusal now
    // is a revocation in flight, and the card says nothing rather than guessing.
    if (result.outcome !== "loaded") {
      await database.close();
      return Object.freeze({ status: "unavailable" });
    }
    const { snapshot } = result;
    // The reason names the token; the code Slack answered with sits on the
    // global connection row, so it is read only when the card will quote it.
    let tokenErrorCode: string | null = null;
    if (snapshot.channel?.healthReason === "token_invalid") {
      const summary = await database.loadSlackConnectionSummary({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      });
      tokenErrorCode =
        summary.outcome === "loaded"
          ? (summary.summary.connection?.lastErrorCode ?? null)
          : null;
    }
    await database.close();
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        channel:
          snapshot.channel === null
            ? null
            : toCardChannel(snapshot.channel, tokenErrorCode),
        companyId: identity.companyId,
        companyName: identity.name,
        companySlug: identity.slug,
        generatedAt: new Date().toISOString(),
        request:
          snapshot.request === null
            ? null
            : Object.freeze({
                status: snapshot.request.status,
                failureCode: snapshot.request.failureCode,
                requestedName: snapshot.request.requestedName,
              }),
        suggestedInviteEmail: snapshot.suggestedInviteEmail,
        suggestedName: snapshot.suggestedName,
      }),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
