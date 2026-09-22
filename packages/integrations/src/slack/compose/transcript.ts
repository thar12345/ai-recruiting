import { chunkTranscript, type SlackTranscriptInput } from "@provena/domain";

/**
 * The candidate's email thread, posted into the card's thread as one or more
 * plain-text messages. The cut is the domain's `chunkTranscript`; this is the
 * one place it is turned into the texts a worker posts in order, so a thread
 * never carries mrkdwn a message body could have written.
 */
export type TranscriptMessagesInput = SlackTranscriptInput;

export function composeTranscriptMessages(
  input: TranscriptMessagesInput,
): readonly string[] {
  return chunkTranscript(input);
}
