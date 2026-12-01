import { unavailableSlackPort, type SlackPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createSlackClient,
  type SlackCallRecord,
  type SlackFetch,
} from "@provena/integrations/slack/execution";

import { workflowsLogger } from "../observability";

export type SlackClientOptions = Readonly<{
  fetchApi: SlackFetch;
}>;

/**
 * The sink every Slack call in this app reports to. A record is the method,
 * whether Slack accepted it, the error token and the elapsed time, by the
 * adapter's construction; no argument, identifier, response body or token
 * is on it, so it is logged as is.
 */
export function recordSlackCall(call: SlackCallRecord): void {
  workflowsLogger.info(
    {
      elapsed_ms: call.elapsedMs,
      error: call.error,
      method: call.method,
      ok: call.ok,
    },
    "slack_call",
  );
}

/**
 * The composition root for the Slack port. Both the exact-`1` client-approval
 * gate and the bot token are required; otherwise every call answers
 * `provider_not_configured`, which is how local development, provider-free
 * staging and CI run it. This is the only place the token is read, and it
 * goes nowhere but the adapter's `Authorization` header.
 */
export function createSlack(
  config: Pick<WorkflowsConfig, "slackBotToken" | "slackClientApprovalEnabled">,
  options: SlackClientOptions,
): SlackPort {
  if (
    !config.slackClientApprovalEnabled ||
    config.slackBotToken === undefined
  ) {
    return unavailableSlackPort;
  }
  return createSlackClient({
    botToken: config.slackBotToken,
    fetchApi: options.fetchApi,
    recordCall: recordSlackCall,
  });
}

/** Posts internal notifications independently of client approvals. */
function createInternalChannelSlack(
  token: string | undefined,
  channelId: string | undefined,
  options: SlackClientOptions,
): SlackPort {
  if (token === undefined || channelId === undefined)
    return unavailableSlackPort;
  return createSlackClient({
    botToken: token,
    fetchApi: options.fetchApi,
    recordCall: recordSlackCall,
  });
}

export function createInternalSlack(
  config: Pick<
    WorkflowsConfig,
    "slackBotToken" | "slackInterestedReplyChannelId"
  >,
  options: SlackClientOptions,
): SlackPort {
  return createInternalChannelSlack(
    config.slackBotToken,
    config.slackInterestedReplyChannelId,
    options,
  );
}

export function createLandingSearchSlack(
  config: Pick<
    WorkflowsConfig,
    "slackBotToken" | "slackSearchRequestChannelId"
  >,
  options: SlackClientOptions,
): SlackPort {
  return createInternalChannelSlack(
    config.slackBotToken,
    config.slackSearchRequestChannelId,
    options,
  );
}
