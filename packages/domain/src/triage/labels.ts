/**
 * The Triage label vocabulary and what the reply classifier sees.
 *
 * `architecture.md` §3.2 (I6) and requirements T28: the classifier is given the
 * thread, the Role title and the Company name and nothing else -- no profile,
 * no Brain, no address, no header -- and answers with exactly one of three
 * labels plus a one-line rationale.
 */

export const replyLabels = Object.freeze([
  "interested",
  "not_interested",
  "other",
] as const);

export type ReplyLabel = (typeof replyLabels)[number];

export function isReplyLabel(value: unknown): value is ReplyLabel {
  return (
    typeof value === "string" &&
    (replyLabels as readonly string[]).includes(value)
  );
}

export const replyLabelSources = Object.freeze(["ai", "member"] as const);

export type ReplyLabelSource = (typeof replyLabelSources)[number];

export const replyClassificationStates = Object.freeze([
  "not_requested",
  "requested",
  "labelled",
  "failed",
  "not_enabled",
  "awaiting_content",
] as const);

export type ReplyClassificationState =
  (typeof replyClassificationStates)[number];

export function isReplyClassificationState(
  value: unknown,
): value is ReplyClassificationState {
  return (
    typeof value === "string" &&
    (replyClassificationStates as readonly string[]).includes(value)
  );
}

export const replyClassificationTriggerKinds = Object.freeze([
  "intake",
  "content_arrived",
  "retry",
] as const);

export type ReplyClassificationTriggerKind =
  (typeof replyClassificationTriggerKinds)[number];

export const replyMessageDirections = Object.freeze([
  "inbound",
  "outbound",
] as const);

export type ReplyMessageDirection = (typeof replyMessageDirections)[number];

/**
 * Who wrote a message on a matched thread, as the classifier needs it rather
 * than as `app.actor_kind` stores it. The candidate's inbound reply is written
 * with `sender_actor_kind = 'person'`; a sequence step Sending confirmed is
 * `'provider'` with the sending mailbox; a reply a Member sends from Triage is
 * `'member'` (architecture §3.7). Nothing else writes to a matched thread.
 */
export const replyMessageSenderKinds = Object.freeze([
  "candidate",
  "mailbox",
  "member",
] as const);

export type ReplyMessageSenderKind = (typeof replyMessageSenderKinds)[number];

export type ReplyClassificationInputMessage = Readonly<{
  direction: ReplyMessageDirection;
  senderKind: ReplyMessageSenderKind;
  occurredAt: string;
  /** Null when the provider has not delivered the body. */
  body: string | null;
  isLatestReply: boolean;
}>;

export type ReplyClassificationInput = Readonly<{
  roleTitle: string;
  companyName: string;
  /** Oldest first. */
  messages: readonly ReplyClassificationInputMessage[];
}>;

export type ReplyClassificationOutput = Readonly<{
  label: ReplyLabel;
  rationale: string;
}>;

export const replyClassificationRationaleMaxLength = 200;

/**
 * One line, never truncated. A rationale longer than the bound after this is
 * invalid output rather than something shortened into a different claim.
 */
export function normalizeReplyClassificationRationale(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}
