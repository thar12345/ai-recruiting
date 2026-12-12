import type {
  LinkedInSenderTask,
  SlackOperatorTask,
} from "@provena/application";
import {
  bookingProviderSchema,
  type BookingProvider,
} from "@provena/contracts";

import type { TaskRowState } from "./tasks-state";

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

/**
 * The booking tool a booking task names. `private.slack_task_document` carries
 * the connection's provider in `reason` for these two kinds only, because the
 * deployed reader takes an exact key set; anything else names no provider.
 */
export function taskBookingProvider(
  task: Pick<SlackOperatorTask, "type" | "reason">,
): BookingProvider | null {
  if (
    task.type !== "booking_ambiguous" &&
    task.type !== "booking_connection_unhealthy"
  )
    return null;
  const parsed = bookingProviderSchema.safeParse(task.reason);
  return parsed.success ? parsed.data : null;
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
    case "booking_ambiguous":
    case "booking_connection_unhealthy":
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

function newerFirst(left: TaskRowState, right: TaskRowState): boolean {
  if ((left.task.status === "open") !== (right.task.status === "open"))
    return left.task.status === "open";
  const difference =
    Date.parse(left.task.createdAt) - Date.parse(right.task.createdAt);
  return difference === 0 ? left.task.id > right.task.id : difference > 0;
}

/**
 * Both doors already order open first, newest first; merging keeps each
 * source's own order, so one source alone renders exactly as it was read.
 */
export function mergeTaskRows(
  slack: readonly SlackOperatorTask[],
  linkedIn: readonly LinkedInSenderTask[],
): readonly TaskRowState[] {
  const left: TaskRowState[] = slack.map((task) => ({ source: "slack", task }));
  const right: TaskRowState[] = linkedIn.map((task) => ({
    source: "linkedin",
    task,
  }));
  const merged: TaskRowState[] = [];
  let i = 0,
    j = 0;
  while (i < left.length && j < right.length) {
    const a = left[i] as TaskRowState,
      b = right[j] as TaskRowState;
    if (newerFirst(b, a)) {
      merged.push(b);
      j += 1;
    } else {
      merged.push(a);
      i += 1;
    }
  }
  return Object.freeze([...merged, ...left.slice(i), ...right.slice(j)]);
}

/**
 * Where a LinkedIn sender task sends the CPL. A Role still using the account
 * opens its Outreach setup with that sender's reconnect form; with no such
 * Role, the Company's LinkedIn senders card is the only honest place to go.
 */
export function linkedInTaskDestination(
  task: LinkedInSenderTask,
):
  | Readonly<{ kind: "reconnect"; href: string; roleTitle: string | null }>
  | Readonly<{ kind: "company"; href: string }> {
  if (task.reconnectRoleId === null)
    return {
      kind: "company",
      href: `/companies/${encodeURIComponent(task.companySlug)}#linkedin-senders`,
    };
  const role = task.affectedRoles.find(
    (item) => item.roleId === task.reconnectRoleId,
  );
  const search = new URLSearchParams({
    linkedinReconnect: task.senderAccountId,
  });
  return {
    kind: "reconnect",
    href: `/roles/${task.reconnectRoleId}/outreach?${search.toString()}#linkedin-setup`,
    roleTitle: role?.title ?? null,
  };
}
