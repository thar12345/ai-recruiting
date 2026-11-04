/**
 * Everything Provena says in Slack, composed from typed inputs. Every string
 * is a constant beside its composer; nothing here calls Slack or reads state.
 */

export {
  escapeMarkdown,
  type SlackBlock,
  type SlackModalView,
} from "./block-kit.ts";
export {
  composeDecidedCard,
  composeSubmissionCard,
  composeWithdrawnCard,
  submissionCardCopy,
  submissionCardDecisionBlockId,
  submissionCardMetadataEventType,
  type PendingSubmissionCardMessage,
  type SubmissionCardDecision,
  type SubmissionCardInput,
  type SubmissionCardMessage,
} from "./card.ts";
export {
  composeAlreadyDecidedReply,
  composeCouldNotRecordReply,
  composeProvenaMemberRefusedReply,
  composeWithdrawnReply,
  slackPrivateReplyCopy,
} from "./private-replies.ts";
export {
  composeDecisionThreadLine,
  composeWithdrawnThreadLine,
  slackThreadLineCopy,
} from "./thread-lines.ts";
export {
  composeTranscriptMessages,
  composeFormattedTranscriptMessages,
  composeReadableTranscriptMessages,
  composeMailClientTranscriptMessages,
  type TranscriptMessagesInput,
} from "./transcript.ts";
export {
  composeApproveView,
  composePassReasonOptions,
  composePassView,
  slackWindowCopy,
} from "./windows.ts";
