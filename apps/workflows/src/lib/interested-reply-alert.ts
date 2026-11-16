import { randomUUID } from "node:crypto";
import type {
  InterestedReplyAlertPorts,
  InterestedReplyAlertStorePort,
  SlackPort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { composeInterestedReplyAlert } from "@provena/integrations/slack/compose";

/**
 * The alert's ports. The channel comes from the workflows environment alone;
 * nothing here can read one from a Company, a Role or `app.slack_channels`.
 */
export function createInterestedReplyAlertPorts(
  config: Pick<WorkflowsConfig, "appOrigin" | "slackInterestedReplyChannelId">,
  store: InterestedReplyAlertStorePort,
  slack: SlackPort,
): InterestedReplyAlertPorts {
  const bound: InterestedReplyAlertStorePort = {
    claimInterestedReplyAlert: (input) =>
      store.claimInterestedReplyAlert(input),
    settleInterestedReplyAlert: (input) =>
      store.settleInterestedReplyAlert(input),
    deadLetterInterestedReplyAlert: (notificationId) =>
      store.deadLetterInterestedReplyAlert(notificationId),
    listInterestedReplyAlertsToResume: (limit) =>
      store.listInterestedReplyAlertsToResume(limit),
  };
  return Object.freeze({
    store: bound,
    slack,
    compose: composeInterestedReplyAlert,
    channelId: config.slackInterestedReplyChannelId ?? null,
    appOrigin: config.appOrigin,
    claimToken: randomUUID,
  });
}
