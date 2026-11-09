import { slackApproveActionId, slackPassActionId } from "@provena/contracts";
import type { SlackDecisionKind } from "@provena/domain";

import {
  bold,
  context,
  escapeMarkdown,
  plainText,
  section,
  sections,
  type SlackActionsBlock,
  type SlackBlock,
  type SlackButtonElement,
} from "./block-kit.ts";

/**
 * The card's images, given to Slack as these exact URLs. A frozen delivery
 * presentation and Submit's preview both satisfy it.
 */
export type SubmissionCardVisuals = Readonly<{
  photoUrl: string | null;
  employerName: string | null;
  employerLogoUrl: string | null;
}>;

/**
 * The candidate card as V1-CLI-1 draws it. One body serves the pending,
 * decided and withdrawn states: the facts are the same and only the last
 * block changes, so a client reads a decision on the card they pressed.
 */
export type SubmissionCardInput = Readonly<{
  roleTitle: string;
  cplFirstName: string;
  candidateName: string;
  /** Omitted from the card when null; a missing headline is not a blank line. */
  headline: string | null;
  presentation?: SubmissionCardVisuals | null;
  note: string;
  linkedinUrl: string | null;
}>;

export type SubmissionCardDecision = Readonly<{
  kind: SlackDecisionKind;
  /** The Slack user who pressed the button, rendered as a mention. */
  byUserId: string;
  /** Already formatted for the client; the composer does not own a locale. */
  decidedOn: string;
  reasonLabels: readonly string[];
}>;

export type SubmissionCardMessage = Readonly<{
  text: string;
  blocks: readonly SlackBlock[];
}>;

export type PendingSubmissionCardMessage = SubmissionCardMessage &
  Readonly<{
    metadata: Readonly<{
      eventType: typeof submissionCardMetadataEventType;
      eventPayload: Readonly<{ nonce: string }>;
    }>;
  }>;

export const submissionCardMetadataEventType = "provena_submission";
export const submissionCardDecisionBlockId = "decision";

export const submissionCardCopy = Object.freeze({
  context: (roleTitle: string, cplFirstName: string) =>
    `${roleTitle} · submitted by ${cplFirstName} at Provena`,
  linkedin: (url: string) => `<${url}|LinkedIn>`,
  noLinkedin: "No LinkedIn on file",
  approveButton: "Approve intro",
  passButton: "Pass",
  approvedLine: (byUserId: string, decidedOn: string) =>
    `✅ *Approved* by <@${byUserId}> · ${decidedOn}`,
  passedLine: (
    byUserId: string,
    decidedOn: string,
    reasonLabels: readonly string[],
  ) =>
    `⛔ *Passed* by <@${byUserId}> · ${decidedOn}${
      reasonLabels.length === 0 ? "" : ` · ${reasonLabels.join(", ")}`
    }`,
  withdrawnLine: (decidedOn: string) =>
    `⏹ *Withdrawn* by Provena · ${decidedOn}`,
  fallback: (candidateName: string, roleTitle: string) =>
    `${candidateName} for ${roleTitle}`,
  fallbackApproved: "approved",
  fallbackPassed: "passed",
  fallbackWithdrawn: "withdrawn",
});

/**
 * A `>` or `|` inside the address would end the link early and let the rest
 * of the URL render as label text, so those two are percent-encoded; every
 * other character is the stored address as it was validated.
 */
function linkAddress(url: string): string {
  return url.replaceAll(">", "%3E").replaceAll("|", "%7C");
}

function formatSubmissionNote(note: string): string {
  // Members paste both ordinary Markdown and Slack mrkdwn. Normalize paired
  // double asterisks while retaining Slack's single-asterisk bold markers.
  const inline = (text: string) =>
    escapeMarkdown(text).replace(/(?<!\*)\*\*([^*\n]+)\*\*(?!\*)/gu, "*$1*");
  return note
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (/^#{1,3}\s+/u.test(trimmed))
        return `*${inline(trimmed.replace(/^#{1,3}\s+/u, "")).replace(/\*([^*]+)\*/gu, "$1")}*`;
      if (/^[-•]\s+/u.test(trimmed))
        return `• ${inline(trimmed.replace(/^[-•]\s+/u, ""))}`;
      return inline(line);
    })
    .join("\n");
}

function factBlocks(input: SubmissionCardInput): readonly SlackBlock[] {
  const heading =
    input.headline === null
      ? bold(input.candidateName)
      : `${bold(input.candidateName)}\n${escapeMarkdown(input.headline)}`;
  const linkedin =
    input.linkedinUrl === null
      ? submissionCardCopy.noLinkedin
      : submissionCardCopy.linkedin(linkAddress(input.linkedinUrl));
  return [
    context(
      submissionCardCopy.context(
        escapeMarkdown(input.roleTitle),
        escapeMarkdown(input.cplFirstName),
      ),
    ),
    {
      ...section(heading),
      ...(input.presentation?.photoUrl
        ? {
            accessory: {
              type: "image" as const,
              image_url: input.presentation.photoUrl,
              alt_text: input.candidateName,
            },
          }
        : {}),
    },
    ...(input.presentation?.employerName
      ? [
          {
            type: "context" as const,
            elements: [
              ...(input.presentation.employerLogoUrl
                ? [
                    {
                      type: "image" as const,
                      image_url: input.presentation.employerLogoUrl,
                      alt_text: input.presentation.employerName,
                    },
                  ]
                : []),
              {
                type: "mrkdwn" as const,
                text: escapeMarkdown(input.presentation.employerName),
              },
            ],
          },
        ]
      : []),
    ...sections(formatSubmissionNote(input.note)),
    input.linkedinUrl === null ? context(linkedin) : section(`*${linkedin}*`),
  ];
}

function decisionButtons(actionReference: string): SlackActionsBlock {
  const approve: SlackButtonElement = {
    type: "button",
    action_id: slackApproveActionId,
    text: plainText(submissionCardCopy.approveButton),
    style: "primary",
    value: actionReference,
  };
  const pass: SlackButtonElement = {
    type: "button",
    action_id: slackPassActionId,
    text: plainText(submissionCardCopy.passButton),
    value: actionReference,
  };
  return Object.freeze({
    type: "actions",
    block_id: submissionCardDecisionBlockId,
    elements: [approve, pass],
  });
}

/**
 * The pending card: the facts, the two buttons carrying the signed action
 * reference, and message metadata carrying the nonce alone so a later event
 * about this message can be matched without reading the buttons.
 */
export function composeSubmissionCard(
  input: SubmissionCardInput,
  reference: Readonly<{ actionReference: string; nonce: string }>,
): PendingSubmissionCardMessage {
  return Object.freeze({
    text: submissionCardCopy.fallback(input.candidateName, input.roleTitle),
    blocks: [...factBlocks(input), decisionButtons(reference.actionReference)],
    metadata: Object.freeze({
      eventType: submissionCardMetadataEventType,
      eventPayload: Object.freeze({ nonce: reference.nonce }),
    }),
  });
}

/** The card after a decision: the same facts, the buttons replaced by the outcome. */
export function composeDecidedCard(
  input: SubmissionCardInput,
  decision: SubmissionCardDecision,
): SubmissionCardMessage {
  const line =
    decision.kind === "approve"
      ? submissionCardCopy.approvedLine(decision.byUserId, decision.decidedOn)
      : submissionCardCopy.passedLine(
          decision.byUserId,
          decision.decidedOn,
          decision.reasonLabels.map(escapeMarkdown),
        );
  const outcome =
    decision.kind === "approve"
      ? submissionCardCopy.fallbackApproved
      : submissionCardCopy.fallbackPassed;
  return Object.freeze({
    text: `${submissionCardCopy.fallback(input.candidateName, input.roleTitle)}: ${outcome}`,
    blocks: [...factBlocks(input), section(line)],
  });
}

/** The card after Provena withdrew the candidate: no decision is asked for. */
export function composeWithdrawnCard(
  input: SubmissionCardInput,
  withdrawnOn: string,
): SubmissionCardMessage {
  return Object.freeze({
    text: `${submissionCardCopy.fallback(input.candidateName, input.roleTitle)}: ${submissionCardCopy.fallbackWithdrawn}`,
    blocks: [
      ...factBlocks(input),
      section(submissionCardCopy.withdrawnLine(withdrawnOn)),
    ],
  });
}
