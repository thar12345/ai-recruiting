import { NonRetriableError, RetryAfterError, type Inngest } from "inngest";

import {
  inviteSlackChannelMember,
  raiseProviderEffectAlert,
  slackChannelInviteEmailEffectName,
  slackProviderUnavailableFailureCode,
  type InviteSlackChannelMemberResult,
  type OperatorAlertPort,
  type SlackChannelTelemetryEventName,
  type SlackChannelWorkerStore,
  type SlackPort,
  type TelemetryRecord,
} from "@provena/application";
import {
  slackChannelInviteRequestedEnvelopeSchema,
  slackChannelInviteRequestedEventName,
} from "@provena/contracts";
import {
  providerIdempotencyFor,
  type ProviderEffectStore,
} from "@provena/database";

import { workflowsLogger } from "../observability";
import { retryDelay } from "./provision-slack-channel";

const inviteRequestedTrigger = Object.freeze({
  event: slackChannelInviteRequestedEventName,
});

export const inviteSlackChannelMemberRetries = 8;

export interface InviteSlackChannelMemberDependencies {
  readonly now: () => Date;
}

export type InviteSlackChannelMemberDatabase = OperatorAlertPort &
  ProviderEffectStore &
  SlackChannelWorkerStore;

/**
 * What the load step persists: whether the channel is live and, for a user
 * invite, the exact Slack user ids this run invites. Pinning them here is
 * what lets a retry of the invite step settle the ids the effect carried
 * rather than whatever the channel's pending list says by then; a Slack
 * user id is an opaque provider identifier, not personal data, and the
 * email invite pins nothing because the address is reloaded in the step.
 */
export type InviteSlackChannelMemberChannelSummary = Readonly<{
  pendingMemberUserIds: readonly string[] | null;
  retired: boolean;
  status: string;
}>;

/** What the invite step persists: the outcome and its codes, nothing from Slack. */
export type InviteSlackChannelMemberSummary = Readonly<{
  failureCode: string | null;
  inviteKind: "email" | "user";
  invitedCount: number | null;
  outcome: InviteSlackChannelMemberResult["outcome"];
  reasonCode: string | null;
  replayed: boolean | null;
}>;

const productionDependencies: InviteSlackChannelMemberDependencies =
  Object.freeze({ now: () => new Date() });

const telemetry = {
  record: (name: SlackChannelTelemetryEventName, fields: TelemetryRecord) => {
    workflowsLogger.info(fields, name);
  },
};

function summarize(
  inviteKind: "email" | "user",
  result: InviteSlackChannelMemberResult,
): InviteSlackChannelMemberSummary {
  return Object.freeze({
    failureCode: result.outcome === "failed" ? result.failureCode : null,
    inviteKind,
    invitedCount: result.outcome === "invited" ? result.invitedCount : null,
    outcome: result.outcome,
    reasonCode: result.outcome === "retry" ? result.reasonCode : null,
    replayed: result.outcome === "invited" ? result.replayed : null,
  });
}

/**
 * The consumer of an invite request: send the client's email invitation
 * again, or invite the Slack users a Member named. The address and the user
 * ids are reloaded from the channel row inside the step that uses them;
 * the event says only which kind. Every run is one channel at a time.
 *
 * When every attempt ends retryable, a user invite is settled `failed` as
 * `provider_unavailable` so the ids stop waiting, and a resend raises an
 * operator task, because the channel row has nowhere to record a resend
 * that never happened; the failure handler does the same for a run that
 * died throwing.
 */
export function createInviteSlackChannelMember(
  inngest: Inngest,
  database: InviteSlackChannelMemberDatabase,
  slack: SlackPort,
  dependencies: InviteSlackChannelMemberDependencies = productionDependencies,
) {
  const ports = {
    alerts: database,
    idempotency: providerIdempotencyFor(database),
    slack,
    store: database,
    telemetry,
  };

  const recordExhausted = async (
    envelope: Readonly<{
      correlationId: string;
      inviteKind: "email" | "user";
      outboxEventId: string;
      recordId: string;
    }>,
  ): Promise<Readonly<{ outcome: string }>> => {
    if (envelope.inviteKind === "email") {
      await raiseProviderEffectAlert(
        { alerts: database },
        {
          effectName: slackChannelInviteEmailEffectName,
          reasonCode: slackProviderUnavailableFailureCode,
          subjectId: envelope.outboxEventId,
          subjectType: "outbox_event",
        },
      );
      return Object.freeze({ outcome: "alerted" });
    }
    const channel = await database.loadSlackChannelForWorker(envelope.recordId);
    if (channel === null) return Object.freeze({ outcome: "not_found" });
    if (channel.pendingMemberUserIds.length === 0) {
      return Object.freeze({ outcome: "nothing_pending" });
    }
    await database.settleSlackChannelMemberInvite({
      channelId: channel.channelId,
      correlationId: envelope.correlationId,
      externalUserIds: channel.pendingMemberUserIds,
      failureCode: slackProviderUnavailableFailureCode,
      outcome: "failed",
    });
    return Object.freeze({ outcome: "settled_failed" });
  };

  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "invite-slack-channel-member-v1",
      name: "Invite Slack channel member",
      onFailure: async ({ event, step }) => {
        const original = slackChannelInviteRequestedEnvelopeSchema.safeParse(
          event.data.event.data,
        );
        if (!original.success) return Object.freeze({ outcome: "not_found" });
        const envelope = original.data;
        return step.run("record-invite-failed", async () => {
          const recorded = await recordExhausted(envelope);
          workflowsLogger.warn(
            {
              invite_kind: envelope.inviteKind,
              outcome: recorded.outcome,
              record_id: envelope.recordId,
            },
            "invite_slack_channel_member_dead_lettered",
          );
          return recorded;
        });
      },
      retries: inviteSlackChannelMemberRetries,
      triggers: [inviteRequestedTrigger],
    },
    async ({ attempt, event, step }) => {
      const parsed = slackChannelInviteRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success) {
        throw new NonRetriableError("slack_channel_event_invalid");
      }
      const envelope = parsed.data;
      const channelId = envelope.recordId;

      const channel = await step.run(
        "load-channel",
        async (): Promise<InviteSlackChannelMemberChannelSummary> => {
          const loaded = await database.loadSlackChannelForWorker(channelId);
          if (loaded === null) {
            throw new NonRetriableError("slack_channel_not_found");
          }
          return Object.freeze({
            pendingMemberUserIds:
              envelope.inviteKind === "user"
                ? loaded.pendingMemberUserIds
                : null,
            retired: loaded.retired,
            status: loaded.status,
          });
        },
      );

      const skipped = (
        outcome: "channel_retired" | "nothing_pending",
      ): InviteSlackChannelMemberSummary =>
        Object.freeze({
          failureCode: null,
          inviteKind: envelope.inviteKind,
          invitedCount: null,
          outcome,
          reasonCode: null,
          replayed: null,
        });

      const summary = channel.retired
        ? skipped("channel_retired")
        : envelope.inviteKind === "user" &&
            (channel.pendingMemberUserIds?.length ?? 0) === 0
          ? skipped("nothing_pending")
          : await step.run(
              "invite",
              async (): Promise<InviteSlackChannelMemberSummary> => {
                let result: InviteSlackChannelMemberResult;
                try {
                  result = await inviteSlackChannelMember(ports, {
                    channelId,
                    correlationId: envelope.correlationId,
                    inviteKind: envelope.inviteKind,
                    now: dependencies.now,
                    outboxEventId: envelope.outboxEventId,
                    pendingMemberUserIds: channel.pendingMemberUserIds,
                  });
                } catch (cause) {
                  throw new Error("invite_slack_channel_member_failed", {
                    cause,
                  });
                }
                if (result.outcome === "not_found") {
                  throw new NonRetriableError("slack_channel_not_found");
                }
                if (result.outcome === "invite_email_missing") {
                  // A resend was queued for a channel that never had an
                  // address; the row cannot say who to invite.
                  throw new NonRetriableError(
                    "slack_channel_invite_email_missing",
                  );
                }
                if (
                  result.outcome === "retry" &&
                  attempt < inviteSlackChannelMemberRetries
                ) {
                  throw new RetryAfterError(
                    `invite_slack_channel_member_retry:${result.reasonCode}`,
                    retryDelay(result.retryAfterSeconds),
                  );
                }
                return summarize(envelope.inviteKind, result);
              },
            );

      const settled =
        summary.outcome === "retry"
          ? await step.run(
              "record-retries-exhausted",
              async (): Promise<InviteSlackChannelMemberSummary> => {
                await recordExhausted(envelope);
                return Object.freeze({
                  ...summary,
                  failureCode: slackProviderUnavailableFailureCode,
                  outcome: "failed" as const,
                });
              },
            )
          : summary;

      workflowsLogger.info(
        {
          failure_code: settled.failureCode,
          invite_kind: settled.inviteKind,
          invited_count: settled.invitedCount,
          outcome: settled.outcome,
          reason_code: settled.reasonCode,
          record_id: channelId,
          replayed: settled.replayed,
        },
        "invite_slack_channel_member_completed",
      );
      return settled;
    },
  );
}
