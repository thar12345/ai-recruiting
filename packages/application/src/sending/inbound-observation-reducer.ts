import { evaluateReplyAttribution } from "@provena/domain";

import type { OperatorAlertPort } from "../operator-alerts.ts";
import {
  captureReply,
  type InboundReplyContent,
  type ReplyCaptureStorePort,
} from "./reply-capture.ts";
import {
  createSendingObservationRouter,
  type SendingIdentityResolverPort,
  type SendingObservationEnvelope,
  type SendingObservationKind,
} from "./observation-router.ts";

export type InboundObservationRecord =
  | Readonly<{ outcome: "ignored" }>
  | Readonly<{
      applicationState: "applied" | "not_applicable" | "pending";
      kind: SendingObservationKind;
      observationId: string;
      outcome: "attribution_pending" | "conflict" | "duplicate" | "recorded";
      sequenceEnrollmentId: string | null;
    }>;

/**
 * `private.record_reply_content`. `attached` is the only outcome that writes;
 * the rest describe why nothing was written.
 */
export type ReplyContentAttachmentOutcome =
  | "already_available"
  | "attached"
  | "content_conflict"
  | "not_found"
  | "observation_mismatch"
  | "owner_conflict";

export interface InboundObservationStorePort {
  readonly recordInboundObservation: (
    request: Readonly<{
      conflictReason: string | null;
      correlationId: string;
      deliveryId: string | null;
      evidenceSha256: string;
      kind: SendingObservationKind;
      observedLeadEmail: string | null;
      observedMailboxAddress: string | null;
      observedProviderCampaignId: string | null;
      observedProvenaEnrollmentId: string | null;
      occurredAt: Date;
      providerConnectionId: string;
      providerResourceId: string | null;
      providerResourceType: "campaign" | "email" | null;
      resourceCreatedAt: Date;
      replyContent: Readonly<{
        addressDiffers: boolean;
        bodyText: string;
        contentUnavailable: boolean;
        externalMessageId: string | null;
        externalThreadId: string | null;
        replySenderAddress: string | null;
        subject: string | null;
      }>;
      sequenceEnrollmentId: string | null;
      source: "reconcile" | "webhook";
      stepOrdinal: number | null;
    }>,
  ) => Promise<InboundObservationRecord>;
  /** Also recovers a pending matched reply when locked historical evidence
   * proves ambiguity. Immutable evidence survives; unrelated mismatches refuse. */
  readonly recordUnattributedInbound: (
    request: Readonly<{
      addressDiffers: boolean;
      bodyText: string;
      contentUnavailable: boolean;
      correlationId: string;
      externalMessageId: string | null;
      externalThreadId: string | null;
      mailboxAddress: string | null;
      observationId: string;
      occurredAt: Date;
      senderAddress: string | null;
      subject: string | null;
    }>,
  ) => Promise<
    | "duplicate"
    | "not_found"
    | "observation_mismatch"
    | "owner_conflict"
    | "recorded"
  >;
  /**
   * Attaches a body to the inbound message already recorded for this provider
   * email, only while that message has none. The body must be the one the
   * named observation recorded, or that observation's body-less form with this
   * body added. Never overwrites an available body.
   */
  readonly recordReplyContent: (
    request: Readonly<{
      addressDiffers: boolean;
      bodyText: string;
      correlationId: string;
      externalMessageId: string;
      externalThreadId: string | null;
      mailboxAddress: string | null;
      observationId: string;
      occurredAt: Date;
      providerConnectionId: string;
      replySenderAddress: string | null;
      subject: string | null;
    }>,
  ) => Promise<ReplyContentAttachmentOutcome>;
}

export type InboundObservationReductionResult =
  | Readonly<{
      observationPersisted: boolean;
      outcome: "applied" | "durably_unresolved" | "ignored";
      reasonCode: string | null;
    }>
  | Readonly<{
      errorCode: string;
      observationPersisted: boolean;
      outcome: "incomplete";
    }>
  | Readonly<{
      errorCode: string;
      observationPersisted: boolean;
      outcome: "rejected";
      permanent: boolean;
    }>;

export type InboundObservationReductionInput = Readonly<{
  correlationId: string;
  deliveryId: string | null;
  envelope: SendingObservationEnvelope;
  evidenceSha256: string;
  now: Date;
  providerConnectionId: string;
  providerLeadId: string | null;
  providerResourceId: string | null;
  providerResourceType: "campaign" | "email" | null;
  providerWorkspaceId: string | null;
  resourceCreatedAt: Date;
  reply: InboundReplyContent;
  source: "reconcile" | "webhook";
}>;

export type InboundObservationReducerPorts = Readonly<{
  alerts: OperatorAlertPort;
  identity: SendingIdentityResolverPort;
  replies: ReplyCaptureStorePort;
  store: InboundObservationStorePort;
}>;

/**
 * One deduplicated task per refused observation. A webhook names its delivery;
 * a poll has none, so it names the connection, as the unattributed-inbound
 * command does for a reconcile-sourced fact.
 */
async function raiseRefusedObservation(
  alerts: OperatorAlertPort,
  input: InboundObservationReductionInput,
  observation: Exclude<InboundObservationRecord, { outcome: "ignored" }>,
  reasonCode: "reply_observation_mismatch" | "reply_owner_conflict",
): Promise<void> {
  await alerts.raise({
    dedupeKey: `${reasonCode}:${observation.observationId}`,
    reasonCode,
    subjectId: input.deliveryId ?? input.providerConnectionId,
    subjectType:
      input.deliveryId === null ? "provider_connection" : "webhook_inbox",
    type: "manual_triage",
  });
}

/**
 * A poll-sourced observation the reply writers refused because the provider
 * email is already recorded for a different owner. That contradiction is
 * permanent, so it is settled as durably unresolved, the outcome already used
 * for evidence retained without being reduced, rather than left incomplete: an
 * incomplete item fails its whole history page, and the page cursor is shared by
 * every later reply on that campaign and mailbox. The observation row stays
 * pending as durable evidence and the task makes it visible.
 *
 * Only `owner_conflict` settles. An `observation_mismatch` means the supplied
 * facts or the locked identity disagree with the recorded observation, which a
 * retry can resolve, so it stays incomplete; settling it could drop a real reply
 * with no stop. A webhook delivery holds only itself and keeps retrying.
 */
function settledOwnerConflict(
  observationPersisted: boolean,
): InboundObservationReductionResult {
  return Object.freeze({
    observationPersisted,
    outcome: "durably_unresolved" as const,
    reasonCode: "reply_owner_conflict",
  });
}

/**
 * Reduce one normalized inbound message independently of webhook or polling
 * transport. A terminal result means the item is either applied to its exact
 * enrollment or durably retained as unmatched/conflicting work for Triage.
 */
export async function reduceInboundObservation(
  ports: InboundObservationReducerPorts,
  input: InboundObservationReductionInput,
): Promise<InboundObservationReductionResult> {
  if (input.envelope.eventType !== "reply_received") {
    throw new Error("inbound_observation_event_invalid");
  }
  const router = createSendingObservationRouter(ports.identity);
  const route = await router.route(input.envelope, {
    providerConnectionId: input.providerConnectionId,
    providerWorkspaceId: input.providerWorkspaceId,
  });

  let addressDiffers = false;
  let attributionConflict = false;
  if (route.kind === "reply" && route.match !== null) {
    const attribution = evaluateReplyAttribution(
      {
        fromAddress: input.envelope.replySenderEmail,
        leadEmail: input.envelope.leadEmail,
        mailboxAddress: input.envelope.mailboxAddress,
        providerCampaignId: input.envelope.providerCampaignId,
        providerLeadId: input.providerLeadId,
        provenaEnrollmentId: input.envelope.provenaEnrollmentId,
      },
      {
        channel: route.match.channel === "email" ? "email" : "linkedin",
        mailboxAddress: route.match.mailboxAddress,
        providerCampaignInternalId: route.match.providerCampaignInternalId,
        providerLeadId: route.match.providerLeadId,
        sequenceEnrollmentId: route.match.sequenceEnrollmentId,
      },
    );
    if (attribution.decision === "attribute") {
      addressDiffers = attribution.addressDiffers;
    } else {
      attributionConflict = true;
    }
  }

  const recordedKind = attributionConflict
    ? "unattributed_inbound"
    : route.kind;
  const recordedEnrollmentId = attributionConflict
    ? null
    : route.sequenceEnrollmentId;

  const observation = await ports.store.recordInboundObservation({
    conflictReason:
      route.associationState === "conflict" || attributionConflict
        ? "sending_identity_conflict"
        : null,
    correlationId: input.correlationId,
    deliveryId: input.deliveryId,
    evidenceSha256: input.evidenceSha256,
    kind: recordedKind,
    observedLeadEmail: input.envelope.leadEmail,
    observedMailboxAddress: input.envelope.mailboxAddress,
    observedProviderCampaignId: input.envelope.providerCampaignId,
    observedProvenaEnrollmentId: input.envelope.provenaEnrollmentId,
    occurredAt: input.envelope.occurredAt,
    providerConnectionId: input.providerConnectionId,
    providerResourceId: input.providerResourceId,
    providerResourceType: input.providerResourceType,
    resourceCreatedAt: input.resourceCreatedAt,
    replyContent: {
      addressDiffers,
      bodyText: input.reply.bodyText ?? "",
      contentUnavailable:
        input.reply.contentUnavailable ?? input.reply.bodyText === null,
      externalMessageId: input.reply.externalMessageId,
      externalThreadId: input.reply.externalThreadId,
      replySenderAddress: input.envelope.replySenderEmail,
      subject: input.reply.subject,
    },
    sequenceEnrollmentId: recordedEnrollmentId,
    source: input.source,
    stepOrdinal: input.envelope.stepOrdinal,
  });
  if (observation.outcome === "ignored") {
    return Object.freeze({
      observationPersisted: false,
      outcome: "ignored" as const,
      reasonCode: null,
    });
  }
  const observationPersisted = observation.outcome !== "duplicate";

  const contentUnavailable =
    input.reply.contentUnavailable ?? input.reply.bodyText === null;
  if (
    observation.outcome === "duplicate" &&
    observation.applicationState === "applied"
  ) {
    // The same delivery again, already reduced. The evidence key carries no
    // body, so a redelivery that now has one is still this duplicate; give the
    // body to the message the first delivery recorded without one. Whatever the
    // outcome the observation itself is settled, and a conflicting body raises
    // its own operator task inside the command.
    const bodyText = input.reply.bodyText ?? "";
    if (
      !contentUnavailable &&
      /\S/u.test(bodyText) &&
      input.reply.externalMessageId !== null
    ) {
      await ports.store.recordReplyContent({
        // Must reproduce the recorded content digest: an observation first
        // recorded as unattributed was hashed without an owner's comparison.
        addressDiffers:
          observation.kind === "unattributed_inbound" ? false : addressDiffers,
        bodyText,
        correlationId: input.correlationId,
        externalMessageId: input.reply.externalMessageId,
        externalThreadId: input.reply.externalThreadId,
        mailboxAddress: input.envelope.mailboxAddress,
        observationId: observation.observationId,
        occurredAt: input.envelope.occurredAt,
        providerConnectionId: input.providerConnectionId,
        replySenderAddress: input.envelope.replySenderEmail,
        subject: input.reply.subject,
      });
    }
    return Object.freeze({
      observationPersisted,
      outcome: "applied" as const,
      reasonCode: null,
    });
  }

  const persistedKind =
    observation.outcome === "duplicate" ? observation.kind : recordedKind;

  const preserveUnattributed = async (
    recoveryReason?: string,
  ): Promise<InboundObservationReductionResult> => {
    // An unresolved observation was originally recorded without an attributed
    // owner's address comparison. Keep that persisted meaning if a later retry
    // can resolve an owner; changing this bit would fail the immutable content
    // hash instead of replaying the durable unmatched reduction.
    const persistedAddressDiffers =
      observation.outcome === "duplicate" ? false : addressDiffers;
    const reduced = await ports.store.recordUnattributedInbound({
      addressDiffers: persistedAddressDiffers,
      bodyText: input.reply.bodyText ?? "",
      contentUnavailable:
        input.reply.contentUnavailable ?? input.reply.bodyText === null,
      correlationId: input.correlationId,
      externalMessageId: input.reply.externalMessageId,
      externalThreadId: input.reply.externalThreadId,
      mailboxAddress: input.envelope.mailboxAddress,
      observationId: observation.observationId,
      occurredAt: input.envelope.occurredAt,
      senderAddress: input.envelope.replySenderEmail,
      subject: input.reply.subject,
    });
    if (reduced !== "recorded" && reduced !== "duplicate") {
      const reasonCode =
        reduced === "owner_conflict"
          ? ("reply_owner_conflict" as const)
          : ("reply_observation_mismatch" as const);
      await raiseRefusedObservation(
        ports.alerts,
        input,
        observation,
        reasonCode,
      );
      if (reduced === "owner_conflict" && input.source === "reconcile") {
        return settledOwnerConflict(observationPersisted);
      }
      return Object.freeze({
        errorCode: reasonCode,
        observationPersisted,
        outcome: "incomplete" as const,
      });
    }
    return Object.freeze({
      observationPersisted,
      outcome: "durably_unresolved" as const,
      reasonCode:
        recoveryReason ??
        (attributionConflict
          ? "sending_identity_conflict"
          : (route.reasonCode ?? "sending_identity_unmatched")),
    });
  };

  if (
    persistedKind === "unattributed_inbound" ||
    (persistedKind === "reply" &&
      observation.outcome === "duplicate" &&
      observation.sequenceEnrollmentId === null)
  ) {
    return preserveUnattributed();
  }

  let match = route.kind === "reply" ? route.match : null;
  const persistedEnrollmentId =
    observation.outcome === "duplicate"
      ? (observation.sequenceEnrollmentId ?? null)
      : route.sequenceEnrollmentId;
  if (
    persistedKind === "reply" &&
    persistedEnrollmentId !== null &&
    match?.sequenceEnrollmentId !== persistedEnrollmentId
  ) {
    const pinned = await router.route(
      { ...input.envelope, provenaEnrollmentId: persistedEnrollmentId },
      {
        providerConnectionId: input.providerConnectionId,
        providerWorkspaceId: input.providerWorkspaceId,
      },
    );
    match =
      pinned.kind === "reply" &&
      pinned.match?.sequenceEnrollmentId === persistedEnrollmentId
        ? pinned.match
        : null;
  }

  if (persistedKind !== "reply" || match === null) {
    if (persistedKind === "reply") {
      return preserveUnattributed("sending_identity_conflict");
    }
    return Object.freeze({
      errorCode: "reply_route_invalid",
      observationPersisted,
      outcome: "incomplete" as const,
    });
  }

  const reduced = await captureReply(
    { alerts: ports.alerts, store: ports.replies },
    {
      correlationId: input.correlationId,
      deliveryId: input.deliveryId,
      evidence: {
        fromAddress: input.envelope.replySenderEmail,
        leadEmail: input.envelope.leadEmail,
        mailboxAddress: input.envelope.mailboxAddress,
        providerCampaignId: input.envelope.providerCampaignId,
        providerLeadId: input.providerLeadId,
        provenaEnrollmentId: input.envelope.provenaEnrollmentId,
      },
      facts: {
        channel: match.channel === "email" ? "email" : "linkedin",
        mailboxAddress: match.mailboxAddress,
        providerCampaignInternalId: match.providerCampaignInternalId,
        providerLeadId: match.providerLeadId,
        sequenceEnrollmentId: match.sequenceEnrollmentId,
      },
      now: input.now,
      observationId: observation.observationId,
      observationState:
        observation.applicationState === "applied" ? "applied" : "pending",
      occurredAt: input.envelope.occurredAt,
      providerConnectionId: input.providerConnectionId,
      reply: input.reply,
    },
  );
  if (reduced.outcome === "rejected") {
    return Object.freeze({ ...reduced, observationPersisted });
  }
  if (reduced.outcome === "pending_consumer") {
    if (reduced.reasonCode === "reply_observation_mismatch") {
      // Ownership can change after routing. The database recovers only a
      // proved historical conflict; other evidence mismatches remain pending.
      return preserveUnattributed("sending_identity_conflict");
    }
    if (
      reduced.reasonCode === "reply_owner_conflict" &&
      input.source === "reconcile"
    ) {
      return settledOwnerConflict(observationPersisted);
    }
    return Object.freeze({
      errorCode: reduced.reasonCode,
      observationPersisted,
      outcome: "incomplete" as const,
    });
  }
  return Object.freeze({
    observationPersisted,
    outcome: "applied" as const,
    reasonCode: null,
  });
}
