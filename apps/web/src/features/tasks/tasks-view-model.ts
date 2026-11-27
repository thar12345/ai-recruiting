import type { SlackOperatorTask } from "@provena/application";

const reasonKeys = {
  bot_removed: "bot_removed",
  not_in_channel: "bot_removed",
  channel_not_found: "bot_removed",
  is_archived: "archived",
  invalid_auth: "token_invalid",
  token_revoked: "token_invalid",
  token_expired: "token_invalid",
  account_inactive: "token_invalid",
  not_authed: "token_invalid",
  ratelimited: "rate_limited",
  archived: "archived",
  client_disconnected: "client_disconnected",
  token_invalid: "token_invalid",
  transport_failed: "transport_failed",
  rate_limited: "rate_limited",
  retry_budget_exhausted: "retry_budget_exhausted",
  provider_not_configured: "provider_not_configured",
} as const;

export function taskReasonKey(
  reason: string | null,
): (typeof reasonKeys)[keyof typeof reasonKeys] | "unknown" {
  return reason !== null && Object.hasOwn(reasonKeys, reason)
    ? reasonKeys[reason as keyof typeof reasonKeys]
    : "unknown";
}

export function taskDestination(task: SlackOperatorTask): string | null {
  switch (task.type) {
    case "post_approval_intro":
    case "client_passed":
      return task.conversationId === null
        ? null
        : `/triage?thread=${task.conversationId}`;
    case "pending_client_chase":
      return task.cardUrl;
    case "submission_delivery_failed":
    case "slack_channel_unhealthy":
      return `/companies/${encodeURIComponent(task.companySlug)}#slack-channel`;
    case "calcom_booking_ambiguous":
    case "calcom_connection_unhealthy":
      return `/companies/${encodeURIComponent(task.companySlug)}#booking-sync`;
    case "candidate_meeting_cancelled":
    case "candidate_not_booked":
      return task.roleId === null
        ? `/companies/${encodeURIComponent(task.companySlug)}#booking-sync`
        : `/roles/${task.roleId}/candidates`;
  }
}

export function taskAge(
  createdAt: string,
  generatedAt: string,
): Readonly<{ unit: "minutes" | "hours" | "days"; count: number }> {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(generatedAt) - Date.parse(createdAt)) / 60_000),
  );
  return minutes < 60
    ? { unit: "minutes", count: minutes }
    : minutes < 1_440
      ? { unit: "hours", count: Math.floor(minutes / 60) }
      : { unit: "days", count: Math.floor(minutes / 1_440) };
}
