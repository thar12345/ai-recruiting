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

export type InboundObservationRecord = Readonly<{
  applicationState: "applied" | "not_applicable" | "pending";
  kind: SendingObservationKind;
  observationId: string;
  outcome: "attribution_pending" | "conflict" | "duplicate" | "recorded";
  sequenceEnrollmentId: string | null;
}>;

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
  ) => Promise<"duplicate" | "not_found" | "observation_mismatch" | "recorded">;
}

export type InboundObservationReductionResult =
  | Readonly<{
      observationPersisted: boolean;
      outcome: "applied" | "durably_unresolved";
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
  const observationPersisted = observation.outcome !== "duplicate";

  if (
    observation.outcome === "duplicate" &&
    observation.applicationState === "applied"
  ) {
    return Object.freeze({
      observationPersisted,
      outcome: "applied" as const,
      reasonCode: null,
    });
  }

  const persistedKind =
    observation.outcome === "duplicate" ? observation.kind : recordedKind;

  if (persistedKind === "unattributed_inbound") {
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
      if (input.deliveryId !== null) {
        await ports.alerts.raise({
          dedupeKey: `reply_observation_mismatch:${observation.observationId}`,
          reasonCode: "reply_observation_mismatch",
          subjectId: input.deliveryId,
          subjectType: "webhook_inbox",
          type: "manual_triage",
        });
      }
      return Object.freeze({
        errorCode: "reply_observation_mismatch",
        observationPersisted,
        outcome: "incomplete" as const,
      });
    }
    return Object.freeze({
      observationPersisted,
      outcome: "durably_unresolved" as const,
      reasonCode: attributionConflict
        ? "sending_identity_conflict"
        : (route.reasonCode ?? "sending_identity_unmatched"),
    });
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
