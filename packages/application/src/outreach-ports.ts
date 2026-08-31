import type {
  OutreachProvider,
  ProviderReconciliationOutcome,
} from "@provena/domain";

/**
 * The interfaces a sending provider, a reply-sync provider, and a contact
 * enrichment provider must satisfy. No implementation lives behind them yet:
 * Instantly's, HeyReach's, and Slack's entitlements are unverified and their
 * payload shapes unobserved, so an adapter written against documentation today
 * would be a guess. What is fixed here is the shape the product needs, chosen so
 * that a provider which cannot meet it fails a capability gate loudly rather
 * than quietly degrading a send.
 */

/**
 * The error taxonomy every adapter maps its transport failures into.
 * Classification, not the provider's own status code, is what decides whether
 * work is retried, so it is declared once here rather than per adapter.
 */
export type ProviderErrorKind =
  | "conflict"
  | "invalid_request"
  | "permanent"
  | "rate_limited"
  | "transient"
  | "unauthorized"
  | "unknown";

export type ProviderCallContext = Readonly<{
  correlationId: string;
  /**
   * The wall-clock point after which the adapter must abandon the call. It is a
   * deadline rather than an `AbortSignal` because this layer has no runtime
   * globals; `@provena/integrations/outreach/execution` turns it into a signal
   * at the boundary that actually opens a socket.
   */
  deadline: Date;
  /** `app.idempotency_records.idempotency_key` for this effect. */
  idempotencyKey: string;
  providerConnectionId: string;
  /**
   * The token the adapter embeds in a provider-visible field so a lost response
   * can be reconciled. Opaque and free of personal data by construction.
   */
  reconciliationTag: string;
}>;

export type ProviderCallOutcome =
  | Readonly<{
      /**
       * The provider resource that carries the effect, when the response names
       * one. HeyReach's SendMessage answers HTTP 200 with an empty body, so
       * null here is expected and means "it happened, we cannot name it".
       */
      externalId: string | null;
      outcome: "accepted";
    }>
  | Readonly<{
      /**
       * The provider returned a definite error response. The side effect
       * demonstrably did not happen, which is the only case where releasing the
       * idempotency claim is safe.
       */
      errorCode: string;
      kind: ProviderErrorKind;
      outcome: "rejected";
      retryable: boolean;
    }>
  | Readonly<{
      /**
       * Timeout, connection reset, or a response we could not read. The request
       * may have been executed. This never becomes a retry on its own.
       */
      outcome: "ambiguous";
      reasonCode: string;
    }>;

export type ProviderHealth = Readonly<{
  /** Capability names the connection is entitled to use, as observed. */
  capabilities: readonly string[];
  observedAt: Date;
  reachable: boolean;
}>;

export type OutreachRecipient =
  | Readonly<{ emailAddress: string; kind: "email" }>
  | Readonly<{ kind: "linkedin"; profileUrl: string }>;

/**
 * The one request shape that legitimately carries personal data. It exists only
 * between an application command and a provider adapter, both server-side. It
 * must never be serialized into an event payload, a log record, a trace
 * attribute, or an Inngest step result; `describeOutreachSendRequest` produces
 * the projection those surfaces are allowed to see.
 */
export type OutreachSendRequest = Readonly<{
  body: string;
  candidacyId: string;
  personId: string;
  recipient: OutreachRecipient;
  subject: string | null;
}>;

export type OutreachSendDescription = Readonly<{
  bodyLength: number;
  candidacyId: string;
  channel: OutreachRecipient["kind"];
  personId: string;
}>;

/** The loggable projection of a send. Contains no address and no message text. */
export function describeOutreachSendRequest(
  request: OutreachSendRequest,
): OutreachSendDescription {
  return Object.freeze({
    bodyLength: request.body.length,
    candidacyId: request.candidacyId,
    channel: request.recipient.kind,
    personId: request.personId,
  });
}

export type OutreachStopRequest = Readonly<{
  candidacyId: string;
  personId: string;
  /** Why future touches stop. A controlled code, never operator free text. */
  reasonCode: string;
}>;

export interface OutreachSendPort {
  readonly provider: OutreachProvider;
  /**
   * Deliver one approved message to one person. This is the only method in the
   * whole port surface that contacts a human, which is why every other decision
   * in this package exists.
   */
  readonly send: (
    request: OutreachSendRequest,
    context: ProviderCallContext,
  ) => Promise<ProviderCallOutcome>;
  /**
   * Stop future provider-driven touches. Separate from `send` because Provena
   * blocks internally the moment suppression is recorded and does not wait for
   * the provider to agree; this is the catch-up call, and HeyReach may not be
   * able to serve it at all.
   */
  readonly stop: (
    request: OutreachStopRequest,
    context: ProviderCallContext,
  ) => Promise<ProviderCallOutcome>;
  /**
   * Answer whether a provider resource carrying `context.reconciliationTag`
   * exists. Mandatory rather than optional: no V1 provider documents an
   * idempotency key, so this is the only thing standing between a lost response
   * and a second message to a real person.
   */
  readonly reconcile: (
    context: ProviderCallContext,
  ) => Promise<ProviderReconciliationOutcome>;
  /** Side-effect-free capability probe used by connection health checks. */
  readonly probe: (context: ProviderCallContext) => Promise<ProviderHealth>;
}

export type ReplyObservation = Readonly<{
  /** Server-side only, on the same terms as `OutreachSendRequest.body`. */
  body: string;
  direction: "inbound" | "outbound";
  externalConversationId: string;
  externalMessageId: string;
  /** The provider's own timestamp. Ordering is settled on it, not on arrival. */
  occurredAt: Date;
}>;

export type ReplySyncPageRequest = Readonly<{
  cursor: string | null;
  /** Deliberate re-read window. Providers lose events; overlap repairs gaps. */
  overlapFrom: Date;
  limit: number;
}>;

export type ReplySyncPage = Readonly<{
  nextCursor: string | null;
  observations: readonly ReplyObservation[];
  /**
   * The point the stored cursor may advance to once every observation on this
   * page is durably normalized. Null leaves the cursor where it was, which is
   * what a partially normalized page must do.
   */
  watermarkAt: Date | null;
}>;

export interface ReplySyncPort {
  readonly provider: OutreachProvider;
  /**
   * One page of conversation observations. Polling is the contract rather than
   * a fallback: Instantly retains webhook activity for three days and HeyReach's
   * subscription behavior is unobserved, so neither delivery stream can be
   * treated as a complete ledger.
   */
  readonly fetchPage: (
    request: ReplySyncPageRequest,
    context: ProviderCallContext,
  ) => Promise<ReplySyncPage>;
}

export type EnrichmentProvider = "clay" | "crust";

export type ContactEnrichmentRequest = Readonly<{
  canonicalProfileUrl: string;
  personId: string;
  providerPersonId: string | null;
}>;

/**
 * Address type, deliverability, and identity match are three separate claims and
 * are modelled separately on purpose: a provider returning a deliverable address
 * for a profile is not evidence that the address belongs to the intended person,
 * and only a personal address in an accepted verification state may become
 * email-eligible.
 */
export type ContactEvidence = Readonly<{
  addressType: "business" | "personal" | "unknown";
  /** Server-side only, on the same terms as `OutreachSendRequest.body`. */
  emailAddress: string;
  observedAt: Date;
  /** The provider's own status string, kept for provenance. */
  providerStatus: string;
  verification: "invalid" | "risky" | "unverified" | "verified";
}>;

export type ContactEnrichmentOutcome =
  | Readonly<{
      evidence: readonly ContactEvidence[];
      identityMatch: "matched" | "uncertain";
      outcome: "enriched";
    }>
  | Readonly<{ outcome: "no_contact_found" }>
  | Readonly<{ outcome: "not_entitled"; reasonCode: string }>;

export interface ContactEnrichmentPort {
  readonly provider: EnrichmentProvider;
  /**
   * Enrich one person. Batch shapes are deliberately absent: the product
   * requirement is that only a reviewed Tier-1 cohort is ever enriched, and a
   * batch method is the obvious way for that limit to be lost.
   *
   * Ownership of the enrichment capability lock is recorded as unresolved
   * between Owner A and Owner B in the F5 spike plan's open decisions, so this
   * interface fixes the shape only and settles nothing about who implements it.
   */
  readonly enrich: (
    request: ContactEnrichmentRequest,
    context: ProviderCallContext,
  ) => Promise<ContactEnrichmentOutcome>;
}
