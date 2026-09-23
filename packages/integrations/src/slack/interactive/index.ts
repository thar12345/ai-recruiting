import "server-only";

import type { SlackPort } from "@provena/application";

import {
  createSlackCall,
  openViewWith,
  postEphemeralWith,
  type SlackClientOptions,
} from "../execution/call.ts";

/**
 * The only Slack execution the web deployable performs: opening a window on
 * the short-lived `trigger_id` a button press carries, and answering a person
 * privately in the channel. Everything else Slack-facing is a worker's, so
 * a decision is stored before any message changes.
 */
export type SlackInteractive = Pick<SlackPort, "openView" | "postEphemeral">;

export type SlackInteractiveOptions = SlackClientOptions;

export function createSlackInteractive(
  options: SlackInteractiveOptions,
): SlackInteractive {
  const call = createSlackCall(options);
  return Object.freeze({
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
