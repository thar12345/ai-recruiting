import "server-only";

import type { SlackPort } from "@provena/application";

import {
  createSlackCall,
  listTeamUsersWith,
  openViewWith,
  postEphemeralWith,
  type SlackClientOptions,
} from "../execution/call.ts";

/**
 * The only Slack execution the web deployable performs: opening a window on
 * the short-lived `trigger_id` a button press carries, answering a person
 * privately in the channel, and listing a connected client team's people for
 * the Company page's Add-a-person search. Everything else Slack-facing is a
 * worker's, so a decision is stored before any message changes.
 */
export type SlackInteractive = Pick<
  SlackPort,
  "listTeamUsers" | "openView" | "postEphemeral"
>;

export type SlackInteractiveOptions = SlackClientOptions;

export function createSlackInteractive(
  options: SlackInteractiveOptions,
): SlackInteractive {
  const call = createSlackCall(options);
  return Object.freeze({
    listTeamUsers: listTeamUsersWith(call),
    openView: openViewWith(call),
    postEphemeral: postEphemeralWith(call),
  });
}

export type { SlackCallRecord, SlackFetch } from "../execution/call.ts";
export {
  composeAlreadyDecidedReply,
  composeCouldNotRecordReply,
  composeProvenaMemberRefusedReply,
  composeWithdrawnReply,
  slackPrivateReplyCopy,
} from "../compose/private-replies.ts";
export {
  composeApproveView,
  composePassReasonOptions,
  composePassView,
  maximumBrainAntiPatternOptions,
  slackWindowCopy,
  type BrainAntiPatternOption,
} from "../compose/windows.ts";
export type { SlackModalView } from "../compose/block-kit.ts";
