import {
  findUnsafeEventValues,
  type OutboxWorkloadLane,
} from "@provena/domain";
import { z } from "zod";

import { sourcingRunEnrichRequestedEventName } from "./sourcing-enrichment.ts";

/**
 * The event registry the outbox dispatcher validates against. An `event_type`
 * stored on a row is untrusted input by the time the dispatcher reads it: it was
 * written by an older deployment, and Inngest will persist whatever we send.
 * Everything therefore round-trips through this file, and an entry that is not
 * here is dead-lettered rather than guessed.
 *
 * Only events produced or consumed by checked slices are registered. The
 * remaining events named in the integration contracts belong to the feature
 * that introduces their database state; registering them early would claim a
 * behavior that does not exist. The one exception is Triage: the accepted Triage
 * plan (TRI-01) pins its three envelopes ahead of their producers so the
 * database, worker and web tickets build against one name and one shape.
 */

/**
 * The PII-minimized envelope every Provena event extends. Every field is either
 * an opaque UUID or a controlled value, and the object is strict, so a handler
 * that wants a name, an address, or a message body has to reload it from
 * PostgreSQL inside the step that uses it.
 */
export const outboxEventEnvelopeSchema = z
  .object({
    candidacyId: z.uuid().nullable(),
    causationId: z.uuid().nullable(),
    companyId: z.uuid().nullable(),
    correlationId: z.uuid(),
    outboxEventId: z.uuid().nullable(),
    recordId: z.uuid(),
    roleId: z.uuid().nullable(),
    schemaVersion: z.literal(1),
  })
  .strict();

export type OutboxEventEnvelope = z.infer<typeof outboxEventEnvelopeSchema>;

/**
 * Company creation, explicit retries, and fenced recovery produce this event.
 * `recordId` is the pending Company Brain `app.job_runs.id`; `causationId`
 * names the preceding outbox intent for retry/recovery and is null for new
 * work. The remaining nullable aggregate identifiers must stay empty so
 * consumers cannot infer unrelated work.
 */
export const companyBrainGenerationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.uuid().nullable(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

/**
 * `private.request_campaign_copy_draft` is the producer for this event.
 * `recordId` is the drafting `app.job_runs.id`.
 *
 * Nothing else may travel. Not the requested day offsets, not the step count,
 * and above all not the redraft complaint: an event never carries a message
 * body, and a complaint about copy quotes copy. Inngest persists step inputs and
 * outputs too, so the worker reloads all of it inside the claim.
 */
export const campaignCopyDraftRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type CampaignCopyDraftRequestedEnvelope = z.infer<
  typeof campaignCopyDraftRequestedEnvelopeSchema
>;

/** Role Brain extraction carries only the durable generation and aggregate IDs. */
export const roleBrainGenerationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

/** Weekly Role Brain diff generation carries only durable A2 aggregate IDs. */
export const roleBrainDiffRequestedEnvelopeSchema =
  roleBrainGenerationRequestedEnvelopeSchema;

/**
 * Strategy generation carries only the durable job and owning aggregate IDs.
 * `recordId` is the exact A4 `app.job_runs.id`; the worker reloads every Brain,
 * Strategy, prompt, and policy input from PostgreSQL inside its sensitive step.
 */
export const strategyGenerationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.uuid().nullable(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type StrategyGenerationRequestedEnvelope = z.infer<
  typeof strategyGenerationRequestedEnvelopeSchema
>;

/**
 * A Strategy agent turn carries only the durable job and owning aggregate IDs.
 * The originating Member message and all private conversation/history content
 * are reloaded from PostgreSQL inside the claimed sensitive step.
 */
export const strategyAgentRequestedEnvelopeSchema =
  strategyGenerationRequestedEnvelopeSchema;

export type StrategyAgentRequestedEnvelope = z.infer<
  typeof strategyAgentRequestedEnvelopeSchema
>;

export const candidateImportExecuteRequestedEventName =
  "provena/candidate-import.execute.requested.v1" as const;

/**
 * Candidate-import execution carries only the durable Import and aggregate IDs.
 * Raw rows, professional evidence and provider receipts stay in PostgreSQL.
 */
export const candidateImportExecuteRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.uuid().nullable(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type CandidateImportExecuteRequestedEnvelope = z.infer<
  typeof candidateImportExecuteRequestedEnvelopeSchema
>;

export const sourcingRunExecuteRequestedEventName =
  "provena/sourcing-run.execute.requested.v1" as const;

export const strategyExpansionGenerateRequestedEventName =
  "provena/strategy-expansion.generate.requested.v1" as const;

export const strategyFeedbackReviewGenerateRequestedEventName =
  "provena/strategy-feedback-review.generate.requested.v1" as const;

/** Expansion events carry proposal identity only; private strategy input reloads under claim. */
export const strategyExpansionGenerateRequestedEnvelopeSchema =
  strategyGenerationRequestedEnvelopeSchema;

/** Feedback-review events carry identifiers only; private text reloads under claim. */
export const strategyFeedbackReviewGenerateRequestedEnvelopeSchema =
  strategyGenerationRequestedEnvelopeSchema;

export type StrategyExpansionGenerateRequestedEnvelope = z.infer<
  typeof strategyExpansionGenerateRequestedEnvelopeSchema
>;

export type StrategyFeedbackReviewGenerateRequestedEnvelope = z.infer<
  typeof strategyFeedbackReviewGenerateRequestedEnvelopeSchema
>;

/**
 * Initial sourcing execution carries only its durable Run and owning aggregate
 * IDs. The worker reloads the immutable request, exclusions, policy and account
 * evidence after it claims the Run. `recordId` is the Sourcing Run ID.
 */
export const sourcingRunExecuteRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.uuid().nullable(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type SourcingRunExecuteRequestedEnvelope = z.infer<
  typeof sourcingRunExecuteRequestedEnvelopeSchema
>;

/**
 * Stage-2 enrichment carries the same Run identifiers. `causationId` is the
 * manual enrichment authorization, or null for the automatic top-K request.
 */
export const sourcingRunEnrichRequestedEnvelopeSchema =
  sourcingRunExecuteRequestedEnvelopeSchema;

export type SourcingRunEnrichRequestedEnvelope = z.infer<
  typeof sourcingRunEnrichRequestedEnvelopeSchema
>;

/**
 * `private.setup_role_sending` is the producer for this event. `recordId` is
 * the sending domain `app.sending_domains.id`; the consumer loads the domain's
 * mailboxes by that identifier rather than reading them from the payload. Both
 * role-sending events are consumed by `provision-role-sending-v1`, which does
 * not exist yet.
 */
export const roleSendingSetupRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type RoleSendingSetupRequestedEnvelope = z.infer<
  typeof roleSendingSetupRequestedEnvelopeSchema
>;

/**
 * Adding a mailbox to an already-ordered sending domain is the producer for
 * this event. `recordId` is the new sending inbox `app.sending_inboxes.id`; the
 * domain it belongs to is reloaded from that row.
 */
export const roleSendingMailboxRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type RoleSendingMailboxRequestedEnvelope = z.infer<
  typeof roleSendingMailboxRequestedEnvelopeSchema
>;

/**
 * One authenticated webhook delivery landing durably is the producer for this
 * event, through `private.accept_webhook_event`. `recordId` is the
 * `app.webhook_inbox` row.
 *
 * `providerConnectionId` is the only scope known at accept: no enrollment has
 * been matched yet, so the aggregate identifiers stay null rather than naming an
 * owner nobody has established. The processor validates that the connection in
 * the body agrees with this one before it touches state.
 *
 * The envelope is its own schema rather than the shared base because the base is
 * strict and would refuse the extra field — which it did, for every delivery,
 * until this was registered.
 */
export const webhookProcessRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.null(),
    outboxEventId: z.uuid(),
    providerConnectionId: z.uuid(),
    roleId: z.null(),
  })
  .strict();

export type WebhookProcessRequestedEnvelope = z.infer<
  typeof webhookProcessRequestedEnvelopeSchema
>;

/** Publish pins the batch and canonical initial outbox UUID; retries retain IDs-only lineage. */
export const publicationEnrichmentRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type PublicationEnrichmentRequestedEnvelope = z.infer<
  typeof publicationEnrichmentRequestedEnvelopeSchema
>;

/** SND-06 carries only the immutable provider-campaign transition identity. */
export const providerCampaignLaunchRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type ProviderCampaignLaunchRequestedEnvelope = z.infer<
  typeof providerCampaignLaunchRequestedEnvelopeSchema
>;

/**
 * `private.record_reply` is the producer for this event. `recordId` is the
 * inbound `app.messages.id`; the reply, its body and the pending handoff are all
 * reloaded from PostgreSQL by whatever consumer eventually classifies it.
 *
 * There is no such consumer. Triage does not exist, so this event is published
 * and nothing subscribes to it — which is the honest state, and deliberately not
 * the same as the handoff being delivered. `app.reply_classification_handoffs`
 * stays `pending` until Triage acknowledges the exact dispatch generation;
 * publishing this event is not that acknowledgement and never advances it.
 *
 * Owner identifiers are nullable because unmatched inbound replies are durable
 * Triage work too. Consumers must reload ownership rather than infer it from
 * nullable envelope fields.
 */
export const replyClassificationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.uuid().nullable(),
      causationId: z.uuid().nullable(),
      companyId: z.uuid().nullable(),
      dispatchGeneration: z.number().int().positive(),
      outboxEventId: z.uuid(),
      roleId: z.uuid().nullable(),
    })
    .strict();

/** Lead controls carry only the immutable transition and owning aggregate IDs. */
export const enrollmentControlRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type EnrollmentControlRequestedEnvelope = z.infer<
  typeof enrollmentControlRequestedEnvelopeSchema
>;

/**
 * A Sending history reconciliation wake names only its durable provider
 * connection/cursor scope. Every campaign, mailbox and page is reloaded by the
 * worker; none of that potentially identifying provider state enters Inngest.
 */
export const sendingReconcileRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    companyId: z.null(),
    outboxEventId: z.uuid(),
    roleId: z.null(),
  })
  .strict();

export type SendingReconcileRequestedEnvelope = z.infer<
  typeof sendingReconcileRequestedEnvelopeSchema
>;

export const triageClassificationRunRequestedEventName =
  "provena/triage-classification.run.requested.v1" as const;

export const messageDraftGenerateRequestedEventName =
  "provena/message-draft.generate.requested.v1" as const;

export const triageReplySendRequestedEventName =
  "provena/triage-reply.send.requested.v1" as const;

/**
 * Triage work is only ever requested for a reply matched to a candidacy, so all
 * three owner identifiers are required. The thread, its bodies, a draft's
 * complaint and a reply's text are reloaded inside the claim; an event carries
 * none of them.
 *
 * `recordId` is the `app.reply_classification_jobs.id`.
 */
export const triageClassificationRunRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.uuid(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type TriageClassificationRunRequestedEnvelope = z.infer<
  typeof triageClassificationRunRequestedEnvelopeSchema
>;

/** `recordId` is the `app.message_drafts.id`, for a reply draft or a submission note. */
export const messageDraftGenerateRequestedEnvelopeSchema =
  triageClassificationRunRequestedEnvelopeSchema;

export type MessageDraftGenerateRequestedEnvelope = z.infer<
  typeof messageDraftGenerateRequestedEnvelopeSchema
>;

/**
 * `recordId` is the `app.triage_reply_sends.id`. The body the CPL wrote, the
 * mailbox and the provider email being answered are frozen on that row before
 * the event exists.
 */
export const triageReplySendRequestedEnvelopeSchema =
  triageClassificationRunRequestedEnvelopeSchema;

export type TriageReplySendRequestedEnvelope = z.infer<
  typeof triageReplySendRequestedEnvelopeSchema
>;

export type ReplyClassificationRequestedEnvelope = z.infer<
  typeof replyClassificationRequestedEnvelopeSchema
>;

export type OutboxEventName =
  | "provena/campaign-copy.draft.requested.v1"
  | typeof candidateImportExecuteRequestedEventName
  | "provena/company-brain.generate.requested.v1"
  | "provena/enrollment.resume.requested.v1"
  | "provena/enrollment.stop.requested.v1"
  | typeof messageDraftGenerateRequestedEventName
  | "provena/outbox.scan.requested.v1"
  | "provena/provider-command.execute.requested.v1"
  | "provena/provider-campaign.launch.requested.v1"
  | "provena/provider.reconcile.requested.v1"
  | "provena/publication.enrich.requested.v1"
  | "provena/reply.classify.requested.v1"
  | "provena/role-brain.diff.requested.v1"
  | "provena/role-brain.generate.requested.v1"
  | "provena/role-sending.mailbox.requested.v1"
  | "provena/role-sending.setup.requested.v1"
  | "provena/sending.reconcile.requested.v1"
  | typeof sourcingRunEnrichRequestedEventName
  | typeof sourcingRunExecuteRequestedEventName
  | typeof strategyExpansionGenerateRequestedEventName
  | typeof strategyFeedbackReviewGenerateRequestedEventName
  | "provena/strategy-agent.respond.requested.v1"
  | "provena/strategy.generate.requested.v1"
  | typeof triageClassificationRunRequestedEventName
  | typeof triageReplySendRequestedEventName
  | "provena/webhook.process.requested.v1";

export type OutboxEventRegistryEntry = Readonly<{
  /**
   * Provena-side observability only. Inngest configuration owns concurrency, so
   * this value never throttles anything; it exists because `app.outbox_events`
   * has no lane column and the W9 alarms need to tell an operator's Slack action
   * apart from a nightly reconciliation sweep.
   */
  lane: OutboxWorkloadLane;
  schema: z.ZodType<OutboxEventEnvelope>;
  schemaVersion: 1;
}>;

export const outboxEventRegistry: Readonly<
  Record<OutboxEventName, OutboxEventRegistryEntry>
> = Object.freeze({
  "provena/campaign-copy.draft.requested.v1": Object.freeze({
    lane: "bulk",
    schema: campaignCopyDraftRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [candidateImportExecuteRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: candidateImportExecuteRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/company-brain.generate.requested.v1": Object.freeze({
    lane: "bulk",
    schema: companyBrainGenerationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/enrollment.resume.requested.v1": Object.freeze({
    lane: "interactive",
    schema: enrollmentControlRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/enrollment.stop.requested.v1": Object.freeze({
    lane: "interactive",
    schema: enrollmentControlRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [messageDraftGenerateRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: messageDraftGenerateRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/outbox.scan.requested.v1": Object.freeze({
    lane: "recovery",
    schema: outboxEventEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/provider-command.execute.requested.v1": Object.freeze({
    lane: "interactive",
    schema: outboxEventEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/provider-campaign.launch.requested.v1": Object.freeze({
    lane: "interactive",
    schema: providerCampaignLaunchRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/provider.reconcile.requested.v1": Object.freeze({
    lane: "integration",
    schema: outboxEventEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/publication.enrich.requested.v1": Object.freeze({
    lane: "integration",
    schema: publicationEnrichmentRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/reply.classify.requested.v1": Object.freeze({
    lane: "interactive",
    schema: replyClassificationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/role-brain.diff.requested.v1": Object.freeze({
    lane: "bulk",
    schema: roleBrainDiffRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/role-brain.generate.requested.v1": Object.freeze({
    lane: "bulk",
    schema: roleBrainGenerationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/role-sending.mailbox.requested.v1": Object.freeze({
    lane: "interactive",
    schema: roleSendingMailboxRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/role-sending.setup.requested.v1": Object.freeze({
    lane: "interactive",
    schema: roleSendingSetupRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sending.reconcile.requested.v1": Object.freeze({
    lane: "integration",
    schema: sendingReconcileRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [sourcingRunEnrichRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: sourcingRunEnrichRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [sourcingRunExecuteRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: sourcingRunExecuteRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [strategyExpansionGenerateRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: strategyExpansionGenerateRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [strategyFeedbackReviewGenerateRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: strategyFeedbackReviewGenerateRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/strategy-agent.respond.requested.v1": Object.freeze({
    lane: "interactive",
    schema: strategyAgentRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/strategy.generate.requested.v1": Object.freeze({
    lane: "bulk",
    schema: strategyGenerationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [triageClassificationRunRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: triageClassificationRunRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [triageReplySendRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: triageReplySendRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/webhook.process.requested.v1": Object.freeze({
    lane: "interactive",
    schema: webhookProcessRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
});

export const outboxEventNames: readonly OutboxEventName[] = Object.freeze(
  Object.keys(outboxEventRegistry).sort() as OutboxEventName[],
);

/** Event ownership stays explicit so production dispatchers cannot overlap. */
export const a2OutboxEventNames = Object.freeze([
  "provena/role-brain.diff.requested.v1",
  "provena/role-brain.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

export const a3CompanyBrainOutboxEventNames = Object.freeze([
  "provena/company-brain.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

export const a4StrategyOutboxEventNames = Object.freeze([
  "provena/strategy-agent.respond.requested.v1",
  "provena/strategy.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

export const a5SourcingOutboxEventNames = Object.freeze([
  candidateImportExecuteRequestedEventName,
  sourcingRunEnrichRequestedEventName,
  sourcingRunExecuteRequestedEventName,
  strategyExpansionGenerateRequestedEventName,
  strategyFeedbackReviewGenerateRequestedEventName,
] as const satisfies readonly OutboxEventName[]);

const separatelyOwnedEventNames = new Set<OutboxEventName>([
  ...a2OutboxEventNames,
  ...a3CompanyBrainOutboxEventNames,
  ...a4StrategyOutboxEventNames,
  ...a5SourcingOutboxEventNames,
]);

export const genericOutboxEventNames: readonly OutboxEventName[] =
  Object.freeze(
    outboxEventNames.filter((name) => !separatelyOwnedEventNames.has(name)),
  );

export function isOutboxEventName(value: string): value is OutboxEventName {
  return Object.hasOwn(outboxEventRegistry, value);
}

export type OutboxEventValidationError = Readonly<{
  code:
    | "event_payload_contains_personal_data"
    | "invalid_event_payload"
    | "unknown_event_type"
    | "unsupported_schema_version";
  kind: "validation";
  /**
   * Dotted paths only. A rejected payload is the last place to start quoting
   * values, because the reason it was rejected may be that it holds personal
   * data.
   */
  paths: readonly string[];
}>;

export type OutboxEventValidationResult =
  | Readonly<{
      ok: true;
      value: Readonly<{
        envelope: OutboxEventEnvelope;
        eventName: OutboxEventName;
        lane: OutboxWorkloadLane;
      }>;
    }>
  | Readonly<{ error: OutboxEventValidationError; ok: false }>;

function validationError(
  code: OutboxEventValidationError["code"],
  paths: readonly string[] = [],
): OutboxEventValidationResult {
  return Object.freeze({
    error: Object.freeze({
      code,
      kind: "validation",
      paths: Object.freeze(paths),
    }),
    ok: false,
  });
}

/**
 * Validate one stored outbox row before it is published.
 *
 * Every failure here is permanent: an unknown name, an unsupported version, and
 * a payload that no longer parses are all states a retry cannot improve. The
 * dispatcher dead-letters them and raises an operator task rather than spending
 * the retry budget.
 */
export function validateOutboxEvent(
  eventType: string,
  schemaVersion: number,
  payload: unknown,
): OutboxEventValidationResult {
  if (!isOutboxEventName(eventType)) {
    return validationError("unknown_event_type");
  }

  const entry = outboxEventRegistry[eventType];
  if (schemaVersion !== entry.schemaVersion) {
    return validationError("unsupported_schema_version");
  }

  // Scanned before parsing, and only when the payload is a JSON object: strict
  // parsing would reject an extra field carrying an address as a plain shape
  // error, which is true but hides the reason that matters.
  if (
    typeof payload === "object" &&
    payload !== null &&
    !Array.isArray(payload)
  ) {
    const unsafe = findUnsafeEventValues(payload);
    if (unsafe.length > 0) {
      return validationError(
        "event_payload_contains_personal_data",
        unsafe.map(({ path }) => path),
      );
    }
  }

  const parsed = entry.schema.safeParse(payload);
  if (!parsed.success) {
    return validationError(
      "invalid_event_payload",
      parsed.error.issues.map((issue) => issue.path.join(".")),
    );
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      envelope: parsed.data,
      eventName: eventType,
      lane: entry.lane,
    }),
  });
}
