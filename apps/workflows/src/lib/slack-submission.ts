import { randomUUID } from "node:crypto";
import {
  observeSlackChannels,
  type SlackChannelWorkerStore,
  type SlackPort,
  type SlackSubmissionComposer,
  type SlackSubmissionDelivery,
  type SlackSubmissionPorts,
  type SlackSubmissionWorkerStore,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  providerIdempotencyFor,
  type ProviderEffectStore,
} from "@provena/database";
import {
  composeSubmissionCard,
  composeTranscriptMessages,
  composeFormattedTranscriptMessages,
  composeReadableTranscriptMessages,
  composeMailClientTranscriptMessages,
  composeWithdrawnCard,
  composeWithdrawnThreadLine,
} from "@provena/integrations/slack/compose";

import { workflowsLogger } from "../observability";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const date = (value: string) => dateFormat.format(new Date(value));
const cardInput = (state: SlackSubmissionDelivery) => ({
  candidateName: state.candidateName,
  presentation: state.presentation ?? null,
  cplFirstName: state.cplFirstName,
  headline: state.headline,
  linkedinUrl: state.linkedinUrl,
  note: state.noteText,
  roleTitle: state.roleTitle,
});
export const slackSubmissionComposer: SlackSubmissionComposer = Object.freeze({
  card: (state: SlackSubmissionDelivery, actionReference: string) =>
    composeSubmissionCard(cardInput(state), {
      actionReference,
      nonce: state.actionNonce,
    }),
  transcript: (state: SlackSubmissionDelivery) =>
    (state.presentation?.version === 4
      ? composeMailClientTranscriptMessages
      : state.presentation?.version === 3
        ? composeReadableTranscriptMessages
        : state.presentation?.version === 2
          ? composeFormattedTranscriptMessages
          : composeTranscriptMessages)({
      candidate: state.candidateName,
      date: date(state.postRequestedAt),
      lines: state.transcript.map((line) => ({
        author: line.author,
        body: line.body,
        at: date(line.at),
      })),
    }),
  withdrawnCard: (state: SlackSubmissionDelivery) =>
    composeWithdrawnCard(
      cardInput(state),
      date(state.withdrawnAt ?? state.postRequestedAt),
    ),
  withdrawnNotice: composeWithdrawnThreadLine,
});
export function createSlackSubmissionRuntime(
  config: Pick<
    WorkflowsConfig,
    "slackClientApprovalEnabled" | "slackBotToken" | "slackSigningSecret"
  >,
  database: ProviderEffectStore &
    SlackSubmissionWorkerStore &
    SlackChannelWorkerStore,
  slack: SlackPort,
): SlackSubmissionPorts {
  return {
    store: database,
    idempotency: providerIdempotencyFor(database),
    slack,
    composer: slackSubmissionComposer,
    signingSecret: config.slackSigningSecret ?? "",
    enabled:
      config.slackClientApprovalEnabled &&
      config.slackBotToken !== undefined &&
      config.slackSigningSecret !== undefined,
    now: () => new Date(),
    claimToken: randomUUID,
    observeFailure: async (channelId) => {
      await observeSlackChannels(
        {
          slack,
          store: database,
          telemetry: {
            record: (name, fields) => workflowsLogger.info(fields, name),
          },
        },
        { channelId, correlationId: randomUUID() },
      );
    },
  };
}
