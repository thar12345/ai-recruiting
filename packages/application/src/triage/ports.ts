/**
 * The Member a Triage command acts for. Every Member-facing Triage function
 * is active-pair-checked, so both identifiers travel together.
 */
export type TriageActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * The claimed provider effect a reply send is keyed on. It names the effect in
 * `app.provider_effects`, so renaming it would orphan every claim already
 * recorded under the old name.
 */
export const triageReplyProviderEffectName = "instantly_email_reply";

/**
 * What the Sending adapter is asked to send. `replyToUuid` is Instantly's id
 * for the inbound email being answered, and `eaccount` is the address of the
 * mailbox that carried the thread: a reply from any other mailbox is
 * impossible because the send command derives it, never the caller.
 */
export type SendingReplyRequest = Readonly<{
  bodyText: string;
  eaccount: string;
  replyToUuid: string;
  subject: string;
}>;

/**
 * A definite provider refusal: the email demonstrably was not sent. The names
 * are the Instantly adapter's own vocabulary, one per non-retryable or
 * rate-limited `ProviderErrorKind` that `classifyProviderHttpStatus`
 * (`packages/integrations/src/outreach/execution.ts`) assigns a 4xx, with
 * `provider_request_invalid` as `withProviderCall` and the leads adapter
 * already name a request the SDK or schema refused
 * (`packages/integrations/src/outreach/instantly/client.ts`, `leads.ts`). The
 * adapter maps its open `provider_http_<status>` codes onto this set.
 */
export const sendingReplyRejectionCodes = Object.freeze([
  "provider_conflict",
  "provider_rate_limited",
  "provider_request_invalid",
  "provider_unauthorized",
] as const);

export type SendingReplyRejectionCode =
  (typeof sendingReplyRejectionCodes)[number];

/**
 * The email may have been sent, so the send is settled by reconciliation and
 * never re-sent (I12). A malformed 2xx belongs here, not with the rejections:
 * the provider accepted the request before Provena failed to read the answer.
 */
export const sendingReplyAmbiguousCodes = Object.freeze([
  "provider_response_malformed",
  "provider_timeout",
  "provider_unavailable",
] as const);

export type SendingReplyAmbiguousCode =
  (typeof sendingReplyAmbiguousCodes)[number];

export type SendingReplyOutcome =
  | Readonly<{
      emailId: string;
      messageId: string;
      outcome: "accepted";
      threadId: string;
    }>
  | Readonly<{ code: SendingReplyRejectionCode; outcome: "rejected" }>
  | Readonly<{ code: SendingReplyAmbiguousCode; outcome: "ambiguous" }>;

export interface SendingReplyPort {
  /** Optional positive-send restriction; checked before claims in every send entry. */
  readonly canDispatch?: (sendId: string) => boolean;
  readonly listSentReplies: (
    request: SentReplyListRequest,
  ) => Promise<SentReplyListOutcome>;
  readonly replyToEmail: (
    request: SendingReplyRequest,
    /** Protected durable context; never serialized to the provider. */
    context?: Readonly<{ sendId: string }>,
  ) => Promise<SendingReplyOutcome>;
}

/**
 * One page of a mailbox's sent history inside one provider thread, for
 * reconciling a reply whose send answer was lost (§3.7). The adapter searches
 * by thread because a Triage reply need not belong to a campaign.
 */
export type SentReplyListRequest = Readonly<{
  createdFrom: Date;
  createdThrough: Date;
  cursor: string | null;
  mailboxAddress: string;
  threadId: string;
}>;

/** A sent email as the provider lists it. `bodyText` may be HTML. */
export type SentReplyObservation = Readonly<{
  bodyText: string;
  createdAt: string;
  emailId: string;
  mailboxAddress: string;
  subject: string;
  threadId: string | null;
}>;

/**
 * A listing that could not be read is never an empty one: reconciliation
 * counts a pass without a match only from a listing it read to the end.
 */
export type SentReplyListOutcome =
  | Readonly<{
      items: readonly SentReplyObservation[];
      nextCursor: string | null;
      outcome: "listed";
    }>
  | Readonly<{ outcome: "rate_limited"; retryAfterMs: number | null }>
  | Readonly<{ outcome: "unavailable" }>;
