export type SendingObservationKind =
  | "hard_bounce"
  | "informational"
  | "reply"
  | "send"
  | "sequence_completed"
  | "stop_echo"
  | "unknown_event"
  | "unattributed_inbound";

export type SendingObservationEnvelope = Readonly<{
  eventType: string;
  leadEmail: string | null;
  mailboxAddress: string | null;
  occurredAt: Date;
  providerCampaignId: string | null;
  providerEmailId: string | null;
  providerThreadId?: string | null;
  provenaEnrollmentId: string | null;
  replyHtml: string | null;
  replySenderEmail: string | null;
  replySubject: string | null;
  replyText: string | null;
  stepOrdinal: number | null;
  workspaceId: string | null;
}>;

const observedEventKinds = Object.freeze({
  campaign_completed: "informational",
  campaign_completed_for_lead_without_reply: "sequence_completed",
  email_bounced: "hard_bounce",
  email_sent: "send",
  lead_not_interested: "stop_echo",
  reply_received: "reply",
  test_event: "informational",
} satisfies Readonly<Record<string, SendingObservationKind>>);

export function sendingObservationKindForEventType(
  eventType: string,
): SendingObservationKind {
  return Object.hasOwn(observedEventKinds, eventType)
    ? observedEventKinds[eventType as keyof typeof observedEventKinds]
    : "unknown_event";
}

export type SendingEnrollmentMatch = Readonly<{
  campaignMembershipId: string;
  channel: string;
  companyId: string;
  leadEmail: string;
  mailboxAddress: string;
  personId: string;
  providerCampaignId: string;
  providerCampaignInternalId: string;
  providerConnectionId: string;
  providerLeadId: string | null;
  sendingInboxId: string;
  sequenceEnrollmentId: string;
}>;

export type SendingIdentityResolution =
  | Readonly<{ match: SendingEnrollmentMatch; state: "matched" }>
  | Readonly<{ reasonCode: string; state: "conflict" }>
  | Readonly<{ state: "unmatched" }>;

export interface SendingIdentityResolverPort {
  readonly findEnrollment: (
    request: Readonly<{
      kind: SendingObservationKind;
      leadEmail: string | null;
      mailboxAddress: string | null;
      providerCampaignId: string | null;
      providerConnectionId: string;
      provenaEnrollmentId: string | null;
      replySenderEmail: string | null;
      workspaceId: string | null;
    }>,
  ) => Promise<SendingIdentityResolution>;
}

export type SendingObservationRoute = Readonly<{
  associationState: "attributed" | "conflict" | "unresolved";
  inboxOutcome:
    "informational" | "pending_consumer" | "unknown_event" | "unmatched";
  kind: SendingObservationKind;
  match: SendingEnrollmentMatch | null;
  operatorReasonCode:
    "sending_identity_conflict" | "sending_identity_unmatched" | null;
  reasonCode:
    | "sending_fact_consumer_unavailable"
    | "sending_identity_conflict"
    | "sending_identity_unmatched"
    | null;
  sequenceEnrollmentId: string | null;
}>;

function unresolved(
  kind: SendingObservationKind,
  conflict: boolean,
): SendingObservationRoute {
  const reasonCode = conflict
    ? "sending_identity_conflict"
    : "sending_identity_unmatched";
  return Object.freeze({
    associationState: conflict ? "conflict" : "unresolved",
    inboxOutcome: "unmatched",
    kind: kind === "reply" ? "unattributed_inbound" : kind,
    match: null,
    // The unattributed reducer creates the one durable task atomically with
    // applying its observation. Other fact lanes retain the router task.
    operatorReasonCode: kind === "reply" ? null : reasonCode,
    reasonCode,
    sequenceEnrollmentId: null,
  });
}

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase();
}

function matcherEvidenceAgrees(
  connectionId: string,
  envelope: SendingObservationEnvelope,
  match: SendingEnrollmentMatch,
): boolean {
  const kind = sendingObservationKindForEventType(envelope.eventType);
  return (
    match.channel === "email" &&
    match.providerConnectionId === connectionId &&
    envelope.providerCampaignId !== null &&
    match.providerCampaignId === envelope.providerCampaignId &&
    envelope.leadEmail !== null &&
    normalizedEmail(match.leadEmail) === envelope.leadEmail &&
    // Lead-scoped stop and completion notifications can omit the mailbox.
    // Completion still needs confirmed send facts in its reducer; this match
    // cannot establish a send, reply or bounce.
    (envelope.mailboxAddress === null
      ? kind === "stop_echo" || kind === "sequence_completed"
      : normalizedEmail(match.mailboxAddress) === envelope.mailboxAddress) &&
    (envelope.provenaEnrollmentId === null ||
      match.sequenceEnrollmentId === envelope.provenaEnrollmentId)
  );
}

/**
 * Routes normalized M12 evidence. It never invokes a fact reducer: known facts
 * and their bounded reply evidence remain available to SND-12/13/14, while
 * inert events require no identity match.
 */
export function createSendingObservationRouter(
  identity: SendingIdentityResolverPort,
): Readonly<{
  route: (
    envelope: SendingObservationEnvelope,
    context: Readonly<{
      providerConnectionId: string;
      providerWorkspaceId: string | null;
    }>,
  ) => Promise<SendingObservationRoute>;
}> {
  return Object.freeze({
    async route(envelope, context) {
      const kind = sendingObservationKindForEventType(envelope.eventType);
      if (kind === "informational") {
        return Object.freeze({
          associationState: "unresolved",
          inboxOutcome: "informational",
          kind,
          match: null,
          operatorReasonCode: null,
          reasonCode: null,
          sequenceEnrollmentId: null,
        });
      }
      if (kind === "unknown_event") {
        return Object.freeze({
          associationState: "unresolved",
          inboxOutcome: "unknown_event",
          kind,
          match: null,
          operatorReasonCode: null,
          reasonCode: null,
          sequenceEnrollmentId: null,
        });
      }

      if (
        envelope.workspaceId !== null &&
        (context.providerWorkspaceId === null ||
          envelope.workspaceId !== context.providerWorkspaceId)
      ) {
        return unresolved(kind, true);
      }

      const resolution = await identity.findEnrollment({
        kind,
        leadEmail: envelope.leadEmail,
        mailboxAddress: envelope.mailboxAddress,
        providerCampaignId: envelope.providerCampaignId,
        providerConnectionId: context.providerConnectionId,
        provenaEnrollmentId: envelope.provenaEnrollmentId,
        replySenderEmail: envelope.replySenderEmail,
        workspaceId: envelope.workspaceId,
      });

      if (resolution.state === "unmatched") {
        return unresolved(kind, false);
      }
      if (
        resolution.state === "conflict" ||
        !matcherEvidenceAgrees(
          context.providerConnectionId,
          envelope,
          resolution.match,
        )
      ) {
        return unresolved(kind, true);
      }

      return Object.freeze({
        associationState: "attributed",
        inboxOutcome: "pending_consumer",
        kind,
        match: resolution.match,
        operatorReasonCode: null,
        reasonCode: "sending_fact_consumer_unavailable",
        sequenceEnrollmentId: resolution.match.sequenceEnrollmentId,
      });
    },
  });
}

export type SendingFactHandlerResult =
  | Readonly<{ outcome: "applied" }>
  | Readonly<{
      outcome: "pending_consumer";
      reasonCode: string;
    }>
  | Readonly<{
      errorCode: string;
      outcome: "rejected";
      permanent: boolean;
    }>;

export type MatchedSendingFactContext = Readonly<{
  correlationId: string;
  envelope: SendingObservationEnvelope;
  match: SendingEnrollmentMatch;
  observationId: string;
  observationState: "applied" | "not_applicable" | "pending";
  processedAt: Date;
}>;

export interface SendingFactHandler {
  readonly factKind: SendingObservationKind;
  readonly unresolvedFactKind: SendingObservationKind | null;
  readonly applyMatched: (
    context: MatchedSendingFactContext,
  ) => Promise<SendingFactHandlerResult>;
}
