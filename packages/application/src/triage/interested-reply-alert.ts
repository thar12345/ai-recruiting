import type { SlackPort } from "../slack-port.ts";
import { slackProviderNotConfiguredError } from "../slack-port.ts";
import { safeSlackCode } from "../slack-channel-provisioning.ts";

/**
 * What the internal alert shows, read inside the worker's claim. A null field
 * is something the database does not hold or no longer shows; the composer
 * says so rather than guessing.
 */
export type InterestedReplyAlertContent = Readonly<{
  conversationId: string;
  candidateName: string | null;
  linkedinUrl: string | null;
  companyName: string | null;
  roleTitle: string | null;
  /** The step Sending attributed the reply to; null when it attributed none. */
  step: Readonly<{ position: number; count: number }> | null;
  /** The stored reply body; null when the provider gave no content. */
  replyBody: string | null;
}>;

export type InterestedReplyAlertClaim =
  | Readonly<{
      outcome: "claimed";
      attemptNumber: number;
      content: InterestedReplyAlertContent;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{
      outcome: "skipped" | "refused" | "dead_lettered";
      reasonCode: string;
    }>
  | Readonly<{ outcome: "settled" | "not_found" }>;

export type InterestedReplyAlertSettlement = Readonly<{
  notificationId: string;
  claimToken: string;
  outcome: "posted" | "skipped" | "retry";
  errorCode: string | null;
  slackMessageTs: string | null;
  retryAfterSeconds: number | null;
}>;

export type DeadLetterInterestedReplyAlertResult =
  | Readonly<{ outcome: "dead_lettered" | "already_settled" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

export type InterestedReplyAlertStorePort = Readonly<{
  claimInterestedReplyAlert(
    input: Readonly<{
      notificationId: string;
      /** Null when the workflows environment names no channel. */
      channelId: string | null;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ): Promise<InterestedReplyAlertClaim>;
  settleInterestedReplyAlert(
    input: InterestedReplyAlertSettlement,
  ): Promise<Readonly<{ outcome: "settled" | "stale" | "not_found" }>>;
  deadLetterInterestedReplyAlert(
    notificationId: string,
  ): Promise<DeadLetterInterestedReplyAlertResult>;
  listInterestedReplyAlertsToResume(limit: number): Promise<readonly string[]>;
}>;

export type InterestedReplyAlertMessage = Readonly<{
  text: string;
  blocks: readonly unknown[];
}>;

export type InterestedReplyAlertComposer = (
  content: InterestedReplyAlertContent,
  triageThreadUrl: string,
) => InterestedReplyAlertMessage;

export type InterestedReplyAlertPorts = Readonly<{
  store: InterestedReplyAlertStorePort;
  slack: SlackPort;
  compose: InterestedReplyAlertComposer;
  /**
   * The one internal channel from `SLACK_INTERESTED_REPLY_CHANNEL_ID`. The
   * alert never reads a channel from a Company or Role.
   */
  channelId: string | null;
  /** The web app origin the Triage link opens. */
  appOrigin: string;
  claimToken: () => string;
}>;

export type InterestedReplyAlertResult = Readonly<{
  outcome:
    | "posted"
    | "skipped"
    | "refused"
    | "dead_lettered"
    | "settled"
    | "not_found"
    | "busy"
    | "retry";
  reasonCode: string | null;
  retryAt?: string;
  retryAfterSeconds?: number;
}>;

export const interestedReplyAlertLeaseSeconds = 120;
export const interestedReplyAlertResumeLimit = 25;

/**
 * The wait before the next attempt when Slack names none: one minute, doubled
 * per attempt, so the event's six attempts ride out about half an hour of a
 * Slack outage before the alert is dead-lettered.
 */
export function interestedReplyAlertRetrySeconds(
  attemptNumber: number,
): number {
  return Math.min(3600, 60 * 2 ** Math.max(0, attemptNumber - 1));
}

export function triageThreadUrl(
  appOrigin: string,
  conversationId: string,
): string {
  const url = new URL("/triage", appOrigin);
  url.searchParams.set("thread", conversationId);
  return url.toString();
}

/**
 * One delivery attempt. The claim settles an unset channel as skipped and a
 * client channel as refused before any content is read, so neither reaches
 * Slack and neither is retried.
 *
 * Slack has no idempotency key for `chat.postMessage`. When the answer is
 * lost (a transport failure, or a lost settlement after Slack accepted) the
 * retry posts again: the team may see the alert twice, which is the chosen
 * cost of never missing an interested reply.
 */
export async function postInterestedReplyAlert(
  ports: InterestedReplyAlertPorts,
  notificationId: string,
): Promise<InterestedReplyAlertResult> {
  const claimToken = ports.claimToken();
  const claim = await ports.store.claimInterestedReplyAlert({
    notificationId,
    channelId: ports.channelId,
    claimToken,
    leaseSeconds: interestedReplyAlertLeaseSeconds,
  });
  switch (claim.outcome) {
    case "busy":
      return { outcome: "busy", reasonCode: null, retryAt: claim.retryAt };
    case "settled":
    case "not_found":
      return { outcome: claim.outcome, reasonCode: null };
    case "skipped":
    case "refused":
    case "dead_lettered":
      return { outcome: claim.outcome, reasonCode: claim.reasonCode };
    case "claimed":
      break;
  }
  // The claim refused an unset channel, so this only narrows the type.
  if (ports.channelId === null)
    return { outcome: "skipped", reasonCode: "channel_not_configured" };

  const message = ports.compose(
    claim.content,
    triageThreadUrl(ports.appOrigin, claim.content.conversationId),
  );

  let posted: Awaited<ReturnType<SlackPort["postMessage"]>>;
  try {
    posted = await ports.slack.postMessage({
      channelId: ports.channelId,
      text: message.text,
      blocks: message.blocks,
      plainText: true,
    });
  } catch {
    const retryAfterSeconds = interestedReplyAlertRetrySeconds(
      claim.attemptNumber,
    );
    await settle(ports, notificationId, claimToken, {
      outcome: "retry",
      errorCode: "transport_failed",
      retryAfterSeconds,
    });
    return {
      outcome: "retry",
      reasonCode: "transport_failed",
      retryAfterSeconds,
    };
  }

  if (posted.ok) {
    await settle(ports, notificationId, claimToken, {
      outcome: "posted",
      slackMessageTs: posted.value.ts,
    });
    return { outcome: "posted", reasonCode: null };
  }
  // A missing bot token is configuration, like a missing channel: nothing to
  // retry and nothing to alert an operator about on every reply.
  if (posted.error === slackProviderNotConfiguredError) {
    await settle(ports, notificationId, claimToken, {
      outcome: "skipped",
      errorCode: slackProviderNotConfiguredError,
    });
    return { outcome: "skipped", reasonCode: slackProviderNotConfiguredError };
  }
  const reasonCode = safeSlackCode(posted.error, "provider_error");
  const retryAfterSeconds = Math.min(
    3600,
    Math.max(
      0,
      posted.retryAfterSeconds ??
        interestedReplyAlertRetrySeconds(claim.attemptNumber),
    ),
  );
  await settle(ports, notificationId, claimToken, {
    outcome: "retry",
    errorCode: reasonCode,
    retryAfterSeconds,
  });
  return { outcome: "retry", reasonCode, retryAfterSeconds };
}

async function settle(
  ports: InterestedReplyAlertPorts,
  notificationId: string,
  claimToken: string,
  settlement: Readonly<{
    outcome: InterestedReplyAlertSettlement["outcome"];
    errorCode?: string;
    slackMessageTs?: string;
    retryAfterSeconds?: number;
  }>,
): Promise<void> {
  await ports.store.settleInterestedReplyAlert({
    notificationId,
    claimToken,
    outcome: settlement.outcome,
    errorCode: settlement.errorCode ?? null,
    slackMessageTs: settlement.slackMessageTs ?? null,
    retryAfterSeconds: settlement.retryAfterSeconds ?? null,
  });
}
