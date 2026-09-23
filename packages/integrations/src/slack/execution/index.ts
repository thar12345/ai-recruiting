import "server-only";

/**
 * The workflows deployable's Slack execution: the full `SlackPort` over the
 * Web API. The web deployable imports `slack/interactive`, which exposes the
 * two calls an interaction acknowledgement may make and nothing else.
 */

export {
  slackApiBaseUrl,
  slackClientErrors,
  type SlackCallRecord,
  type SlackClientOptions,
  type SlackFetch,
} from "./call.ts";
export { createSlackClient } from "./client.ts";
export { encodeSlackForm } from "./form.ts";
