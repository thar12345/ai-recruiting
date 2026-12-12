import {
  linkedInTriageReplyRefusalCodes,
  type LinkedInTriageReplyComposerRefusalCode,
  type LinkedInTriageReplyRefusalCode,
  type LinkedInTriageReplySend,
  type LinkedInTriageReplyState,
} from "@provena/application";

/**
 * PRO-619: replying in Triage as the LinkedIn hiring manager the conversation
 * started from. Pure and serialisable, so the server loader, the thread view
 * model and the client composer share one reading of the stored reply state.
 *
 * The database decides every refusal; this module only names what it said.
 * Nothing here ever reports a send that the stored state does not record.
 */

export type LinkedInReplyRefusalCode = LinkedInTriageReplyRefusalCode;
export type LinkedInReplySendState = LinkedInTriageReplyState;

/** What a stored send says to the Member, never more than the row records. */
export type LinkedInReplyBubbleKind =
  /** queued, claimed or dispatching: nothing is known to have left yet. */
  | "sending"
  /** HeyReach accepted it; LinkedIn has not echoed it back yet. */
  | "sent"
  /** The provider echo matched this send. */
  | "delivered"
  /** Provably never dispatched, or definitely rejected. */
  | "not_sent"
  /** The outcome is unknown: it may be on LinkedIn already. */
  | "maybe_sent";

/** Why a send did not go, as the screen names it. */
export type LinkedInReplyNotSentReason =
  | LinkedInReplyRefusalCode
  /** Dispatch saw a newer inbound message than the Member had read. */
  | "thread_changed"
  | "expired"
  | "rate_limited"
  | "provider_refused"
  | "could_not_send";

export type LinkedInReplySendView = Readonly<{
  authorDisplayName: string | null;
  bodyText: string;
  bubble: LinkedInReplyBubbleKind;
  createdAt: string;
  /** Set only for `not_sent`. */
  notSentReason: LinkedInReplyNotSentReason | null;
  sendId: string;
  /** The thread message this send became, once accepted or confirmed. */
  sentMessageId: string | null;
  /** When the state changed last: accepted, confirmed or completed. */
  settledAt: string | null;
}>;

/**
 * Why the composer is closed. `reply_disabled` is the web gate; the database
 * codes come from the admission helper; `send_in_flight` and
 * `send_outcome_unknown` come from this conversation's own sends (decision 3).
 */
export type LinkedInReplyBlockReason =
  | LinkedInTriageReplyComposerRefusalCode
  | "reply_disabled"
  | "send_outcome_unknown"
  | "state_unavailable";

export type LinkedInReplyPanel =
  | Readonly<{
      block: LinkedInReplyBlockReason | null;
      /** The newest message the read saw; a later one refuses the send. */
      latestMessageId: string | null;
      /** The triage lock version the request must carry. */
      lockVersion: number;
      /** The verified HM account the reply would leave from. */
      originalSenderDisplayName: string | null;
      sends: readonly LinkedInReplySendView[];
      status: "ready";
    }>
  /** The reply state could not be read: Reply stays off, history readable. */
  | Readonly<{ status: "unavailable" }>;

export const linkedInReplyBodyMaxLength = 4_000;

export function linkedInReplyBubble(
  state: LinkedInReplySendState,
): LinkedInReplyBubbleKind {
  switch (state) {
    case "queued":
    case "claimed":
    case "dispatching":
      return "sending";
    case "accepted":
      return "sent";
    case "confirmed":
      return "delivered";
    case "refused":
    case "failed":
      return "not_sent";
    case "unknown":
    case "unresolved":
      return "maybe_sent";
  }
}

function isLinkedInReplyRefusalCode(
  value: string,
): value is LinkedInReplyRefusalCode {
  return (linkedInTriageReplyRefusalCodes as readonly string[]).includes(value);
}

/**
 * A refused send was provably never dispatched; a failed one was definitely
 * rejected. Either names its reason; anything unexpected says only that it
 * could not be sent, never that it went.
 */
export function toLinkedInReplyNotSentReason(
  refusalCode: LinkedInTriageReplySend["refusalCode"],
  failureCode: LinkedInTriageReplySend["failureCode"],
): LinkedInReplyNotSentReason {
  if (refusalCode !== null) {
    // Widened so a code the claim adds later still maps, never to "sent".
    const code: string = refusalCode;
    if (code === "send_expired") return "expired";
    if (code === "thread_changed") return "thread_changed";
    return isLinkedInReplyRefusalCode(code) ? code : "could_not_send";
  }
  switch (failureCode) {
    case "provider_rate_limited":
      return "rate_limited";
    case "provider_unauthorized":
    case "provider_not_found":
    case "provider_conflict":
    case "provider_request_invalid":
      return "provider_refused";
    default:
      return "could_not_send";
  }
}

function toSendView(record: LinkedInTriageReplySend): LinkedInReplySendView {
  const bubble = linkedInReplyBubble(record.state);
  return Object.freeze({
    authorDisplayName: record.authorName,
    bodyText: record.bodyText,
    bubble,
    createdAt: record.createdAt,
    notSentReason:
      bubble === "not_sent"
        ? toLinkedInReplyNotSentReason(record.refusalCode, record.failureCode)
        : null,
    sendId: record.sendId,
    sentMessageId:
      bubble === "sent" || bubble === "delivered" ? record.sentMessageId : null,
    settledAt:
      record.confirmedAt ?? record.acceptedAt ?? record.completedAt ?? null,
  });
}

/** The read's `loaded` answer, as `load_linkedin_triage_reply_state` gives it. */
export type LinkedInReplyStateRecord = Readonly<{
  composer: Readonly<{
    available: boolean;
    refusalCode: LinkedInTriageReplyComposerRefusalCode | null;
  }>;
  latestMessageId: string | null;
  lockVersion: number;
  originalSenderName: string | null;
  sends: readonly LinkedInTriageReplySend[];
}>;

/**
 * The composer's state. The gate first, because nothing else matters while
 * it is off; then a send whose outcome is unknown, because a reply that may
 * already be on LinkedIn must be checked there before another is written;
 * then what the database's admission read refused. An unavailable composer
 * with no code is never read as available.
 */
export function toLinkedInReplyPanel(
  record: LinkedInReplyStateRecord,
  replyEnabled: boolean,
): LinkedInReplyPanel {
  const sends = Object.freeze(record.sends.map(toSendView));
  let block: LinkedInReplyBlockReason | null;
  if (!replyEnabled) block = "reply_disabled";
  else if (record.sends.some((send) => send.state === "unknown")) {
    // Decision 3: blocked until the echo confirms it or the sweep, after a
    // day, marks it unresolved and hands it to a task.
    block = "send_outcome_unknown";
  } else if (
    record.composer.available &&
    record.composer.refusalCode === null
  ) {
    block = sends.some((send) => send.bubble === "sending")
      ? "send_in_flight"
      : null;
  } else block = record.composer.refusalCode ?? "state_unavailable";
  return Object.freeze({
    block,
    latestMessageId: record.latestMessageId,
    lockVersion: record.lockVersion,
    originalSenderDisplayName: record.originalSenderName,
    sends,
    status: "ready",
  });
}

export const linkedInReplyPanelUnavailable: LinkedInReplyPanel = Object.freeze({
  status: "unavailable",
});

/**
 * What the composer would send, mirroring the database's normalisation (NFC,
 * CRLF and CR to LF, spaces and newlines trimmed, no control characters but a
 * newline) so the counter and the refusal agree with the command that
 * decides again.
 */
export function normalizeLinkedInReplyBody(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/gu, "\n")
    .replace(/^[ \n]+|[ \n]+$/gu, "");
}

export type LinkedInReplyBodyProblem = "empty" | "too_long" | "control";

export function linkedInReplyBodyLength(text: string): number {
  return [...normalizeLinkedInReplyBody(text)].length;
}

export function linkedInReplyBodyProblem(
  text: string,
): LinkedInReplyBodyProblem | null {
  const body = normalizeLinkedInReplyBody(text);
  if (body === "") return "empty";
  if ([...body].length > linkedInReplyBodyMaxLength) return "too_long";
  for (const character of body) {
    const code = character.codePointAt(0) ?? 0;
    if (code !== 0x0a && (code < 0x20 || code === 0x7f)) return "control";
  }
  return null;
}
