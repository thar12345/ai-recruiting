/**
 * The tasks the Slack channel raises for a CPL, and the one sentence each is
 * announced with.
 *
 * The sentences are verbatim product copy: the task row is what a CPL reads
 * first, and a task list where the wording drifts by producer reads as five
 * different systems. Every input is a fact the producer already holds — a
 * name, a count, a reason — so the composer formats and never looks anything
 * up.
 */

import {
  slackChannelHealthReasonLabels,
  type SlackChannelHealthReason,
} from "./channel.ts";

export const slackTaskKinds = Object.freeze([
  "post_approval_intro",
  "client_passed",
  "pending_client_chase",
  "submission_delivery_failed",
  "slack_channel_unhealthy",
  "booking_ambiguous",
  "candidate_meeting_cancelled",
  "booking_connection_unhealthy",
  "candidate_not_booked",
] as const);

export type SlackTaskKind = (typeof slackTaskKinds)[number];

export type SlackTaskSentenceInput = Readonly<{
  post_approval_intro: Readonly<{ company: string; candidate: string }>;
  /** The first picked reason's label as the Pass window showed it. */
  client_passed: Readonly<{
    company: string;
    candidate: string;
    reasonLabel: string;
  }>;
  pending_client_chase: Readonly<{
    company: string;
    candidate: string;
    days: number;
  }>;
  submission_delivery_failed: Readonly<{
    candidate: string;
    reason: SlackChannelHealthReason;
  }>;
  slack_channel_unhealthy: Readonly<{
    company: string;
    reason: SlackChannelHealthReason;
  }>;
  /** `provider` is the connection's booking tool as shown to a CPL, or null
   * when the task does not name one. */
  booking_ambiguous: Readonly<{ company: string; provider: string | null }>;
  candidate_meeting_cancelled: Readonly<{ company: string; candidate: string }>;
  booking_connection_unhealthy: Readonly<{
    company: string;
    provider: string | null;
  }>;
  candidate_not_booked: Readonly<{ company: string; candidate: string }>;
}>;

/**
 * A reason label is capitalised on its own but sits mid-sentence after a dash
 * here, so only its first letter is lowered; the rest is the label's own.
 */
function lowerFirst(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

const taskSentences: Readonly<{
  [Kind in SlackTaskKind]: (input: SlackTaskSentenceInput[Kind]) => string;
}> = Object.freeze({
  post_approval_intro: (input) =>
    `${input.company} approved ${input.candidate} — send the intro`,
  client_passed: (input) =>
    `${input.company} passed on ${input.candidate} — ${lowerFirst(input.reasonLabel)}`,
  pending_client_chase: (input) =>
    `${input.candidate}'s card has waited ${input.days} days — chase ${input.company}`,
  submission_delivery_failed: (input) =>
    `Could not deliver ${input.candidate}'s card — ${slackChannelHealthReasonLabels[input.reason]}`,
  slack_channel_unhealthy: (input) =>
    `${input.company}'s Slack channel needs attention — ${slackChannelHealthReasonLabels[input.reason]}`,
  booking_ambiguous: (input) =>
    input.provider === null
      ? `A booking at ${input.company} matches more than one candidate — choose one`
      : `A ${input.provider} booking at ${input.company} matches more than one candidate — choose one`,
  candidate_meeting_cancelled: (input) =>
    `${input.candidate} cancelled their call with ${input.company} — decide what's next`,
  booking_connection_unhealthy: (input) =>
    input.provider === null
      ? `A hiring manager's booking calendar at ${input.company} stopped syncing — send a new connect link`
      : `A hiring manager's ${input.provider} at ${input.company} stopped syncing — send a new connect link`,
  candidate_not_booked: (input) =>
    `${input.candidate} hasn't booked a call with ${input.company} after three business days — follow up`,
});

export function composeTaskSentence<Kind extends SlackTaskKind>(
  kind: Kind,
  input: SlackTaskSentenceInput[Kind],
): string {
  return taskSentences[kind](input);
}

export function isSlackTaskKind(value: string): value is SlackTaskKind {
  return (slackTaskKinds as readonly string[]).includes(value);
}
