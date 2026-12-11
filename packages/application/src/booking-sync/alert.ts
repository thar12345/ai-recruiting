import type { SlackPort } from "../slack-port.ts";
import { slackProviderNotConfiguredError } from "../slack-port.ts";
import { safeSlackCode } from "../slack-channel-provisioning.ts";

/** What the alert shows, read inside the worker's claim and never stored. */
export type MeetingBookingAlertContent = Readonly<{
  alertId: string;
  kind: "booked" | "cancelled";
  candidateName: string;
  roleTitle: string;
  companyName: string;
  roleId: string;
  startAt: string;
  timeZone: string;
}>;

export type MeetingBookingAlertSettlement =
  | Readonly<{ outcome: "posted"; messageTs: string }>
  | Readonly<{ outcome: "skipped"; errorCode: string }>
  | Readonly<{
      outcome: "retry";
      errorCode: string;
      retryAfterSeconds: number;
    }>;

/** A missing channel or a client's channel is refused before anything is read. */
export type MeetingBookingAlertRefusal = Readonly<{
  outcome: "refused";
  alertId: string;
  errorCode: "channel_not_configured" | "client_channel_refused";
}>;

export interface MeetingBookingAlertStore {
  claimMeetingBookingAlert(
    alertId: string | null,
    claimToken: string,
    channelId: string | null,
  ): Promise<
    | (MeetingBookingAlertContent & Readonly<{ outcome: "claimed" }>)
    | MeetingBookingAlertRefusal
    | null
  >;
  settleMeetingBookingAlert(
    alertId: string,
    claimToken: string,
    settlement: MeetingBookingAlertSettlement,
  ): Promise<"settled" | "claim_lost">;
}

export type MeetingBookingAlertPorts = Readonly<{
  store: MeetingBookingAlertStore;
  slack: SlackPort;
  /** `SLACK_BOOKING_ALERT_CHANNEL_ID`; the alert never reads a client channel. */
  channelId: string | null;
  appOrigin: string;
  claimToken: () => string;
}>;

export type MeetingBookingAlertResult = Readonly<{
  outcome: "idle" | "posted" | "skipped" | "retry" | "claim_lost";
  alertId: string | null;
  reasonCode: string | null;
}>;

/** One minute, doubled per attempt, capped at an hour. */
function retrySeconds(fallback: number | undefined): number {
  return Math.min(3600, Math.max(30, fallback ?? 60));
}

function meetingTime(startAt: string, timeZone: string): string {
  const date = new Date(startAt);
  const options = {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  } as const;
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(
      date,
    );
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: "UTC",
    }).format(date);
  }
}

/** Plain text only: names and titles are data, never Slack markup. */
export function composeMeetingBookingAlert(
  content: MeetingBookingAlertContent,
  appOrigin: string,
): string {
  const when = meetingTime(content.startAt, content.timeZone);
  const link = new URL(
    `/roles/${content.roleId}/candidates`,
    appOrigin,
  ).toString();
  return content.kind === "booked"
    ? `${content.candidateName} booked a call for ${content.roleTitle} at ${content.companyName}: ${when}. ${link}`
    : `${content.candidateName} cancelled their call for ${content.roleTitle} at ${content.companyName} (was ${when}). ${link}`;
}

/**
 * Claims one alert, posts it to the internal booking channel and settles
 * through the claim. Slack has no idempotency key, so a lost answer may post
 * twice; that is preferred to a missed booking.
 */
export async function postMeetingBookingAlert(
  ports: MeetingBookingAlertPorts,
  alertId: string | null,
): Promise<MeetingBookingAlertResult> {
  const claimToken = ports.claimToken();
  const content = await ports.store.claimMeetingBookingAlert(
    alertId,
    claimToken,
    ports.channelId,
  );
  if (content === null)
    return { outcome: "idle", alertId: null, reasonCode: null };
  if (content.outcome === "refused")
    return {
      outcome: "skipped",
      alertId: content.alertId,
      reasonCode: content.errorCode,
    };
  const settle = async (
    settlement: MeetingBookingAlertSettlement,
  ): Promise<MeetingBookingAlertResult> => {
    const settled = await ports.store.settleMeetingBookingAlert(
      content.alertId,
      claimToken,
      settlement,
    );
    return {
      outcome: settled === "claim_lost" ? "claim_lost" : settlement.outcome,
      alertId: content.alertId,
      reasonCode: settlement.outcome === "posted" ? null : settlement.errorCode,
    };
  };
  const channelId = ports.channelId;
  if (channelId === null)
    return settle({ outcome: "skipped", errorCode: "channel_not_configured" });
  let posted: Awaited<ReturnType<SlackPort["postMessage"]>>;
  try {
    posted = await ports.slack.postMessage({
      channelId,
      text: composeMeetingBookingAlert(content, ports.appOrigin),
      plainText: true,
    });
  } catch {
    return settle({
      outcome: "retry",
      errorCode: "transport_failed",
      retryAfterSeconds: 60,
    });
  }
  if (posted.ok)
    return settle({ outcome: "posted", messageTs: posted.value.ts });
  if (posted.error === slackProviderNotConfiguredError)
    return settle({
      outcome: "skipped",
      errorCode: slackProviderNotConfiguredError,
    });
  return settle({
    outcome: "retry",
    errorCode: safeSlackCode(posted.error, "provider_error"),
    retryAfterSeconds: retrySeconds(posted.retryAfterSeconds),
  });
}
