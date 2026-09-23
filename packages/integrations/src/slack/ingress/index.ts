import "server-only";

/**
 * Where a Slack request enters Provena: the body is read once and bounded,
 * its signature is verified over those exact bytes, and only then is it
 * classified against the contracts schemas. Nothing here calls Slack.
 */

export { readBoundedBody, type SlackBoundedBody } from "./bounded-body.ts";
export {
  parseSlackRequest,
  type SlackParsedRequest,
  type SlackUnknownRequestReason,
} from "./parse-request.ts";
export {
  slackSignatureWindowSeconds,
  verifySlackSignature,
  type SlackSignatureCheck,
  type SlackSignatureHeaders,
} from "./signature.ts";
export {
  parseSlackButtonIntent,
  parseSlackViewIntent,
  composeSlackModalMetadata,
  type SlackInteractionIntent,
  type SlackViewIntent,
} from "./interactions.ts";
