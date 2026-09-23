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

export type SlackInteractiveOptions = SlackClientOptions &
  Readonly<{
    /** The interaction root bounds the complete fetch, including response bytes. */
    timeoutMs?: number;
  }>;

export function createSlackInteractive(
  options: SlackInteractiveOptions,
): SlackInteractive {
  const timeoutMs = options.timeoutMs;
  if (
    timeoutMs !== undefined &&
    (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2500)
  )
    throw new RangeError("Slack interaction timeout is invalid.");
  const call = createSlackCall({
    ...options,
    fetchApi:
      timeoutMs === undefined
        ? options.fetchApi
        : (url, init) =>
            options.fetchApi(url, {
              ...init,
              signal: AbortSignal.timeout(timeoutMs),
            }),
  });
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
