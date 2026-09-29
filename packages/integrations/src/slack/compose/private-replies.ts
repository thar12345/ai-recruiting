import type { SlackDecisionKind } from "@provena/domain";
import { escapeMarkdown } from "./block-kit.ts";

/**
 * What a person sees, and nobody else, when a button press cannot be acted
 * on (SL19–SL22). Each is posted as an ephemeral message in the channel the
 * card is in. Slack parses message text as markup, so dynamic names are escaped.
 */
export const slackPrivateReplyCopy = Object.freeze({
  provenaMemberRefused: (companyName: string) =>
    `Only the client decides on a candidate. If ${companyName} told you their decision, record it in Provena OS.`,
  alreadyApproved: (candidateName: string, decidedByName: string) =>
    `${candidateName} was already approved by ${decidedByName}.`,
  alreadyPassed: (candidateName: string, decidedByName: string) =>
    `${candidateName} was already passed on by ${decidedByName}.`,
  withdrawn: (candidateName: string) =>
    `Provena withdrew ${candidateName}. No decision is needed.`,
  couldNotRecord:
    "Provena could not record that just now. Please try again in a minute.",
});

/** SL19: a Provena Member pressed a button meant for the client. */
export function composeProvenaMemberRefusedReply(companyName: string): string {
  return slackPrivateReplyCopy.provenaMemberRefused(
    escapeMarkdown(companyName),
  );
}

/** SL20: the card was decided before this press arrived. */
export function composeAlreadyDecidedReply(
  input: Readonly<{
    candidateName: string;
    decision: SlackDecisionKind;
    decidedByName: string | null;
  }>,
): string {
  return input.decision === "approve"
    ? slackPrivateReplyCopy.alreadyApproved(
        escapeMarkdown(input.candidateName),
        escapeMarkdown(input.decidedByName ?? "the client"),
      )
    : slackPrivateReplyCopy.alreadyPassed(
        escapeMarkdown(input.candidateName),
        escapeMarkdown(input.decidedByName ?? "the client"),
      );
}

/** SL21: Provena withdrew the candidate before this press arrived. */
export function composeWithdrawnReply(candidateName: string): string {
  return slackPrivateReplyCopy.withdrawn(escapeMarkdown(candidateName));
}

/** SL22: the decision could not be stored; the press was not lost silently. */
export function composeCouldNotRecordReply(): string {
  return slackPrivateReplyCopy.couldNotRecord;
}
