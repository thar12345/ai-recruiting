import {
  findUnsafeEventValues,
  type OutboxWorkloadLane,
} from "@provena/domain";
import { z } from "zod";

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

export const candidateCompensationRequestedEventName =
  "provena/candidate-compensation.estimate.requested.v1" as const;
export const candidateCompensationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({ candidacyId: z.null(), outboxEventId: z.uuid() })
    .strict();

export const linkedInAdmissionRequestedEventName =
  "provena/linkedin.admission.requested.v1" as const;
export const linkedInEnrollmentAdmittedEventName =
  "provena/linkedin.enrollment.admitted.v1" as const;
export const linkedInStagePrepareRequestedEventName =
  "provena/linkedin.stage.prepare.requested.v1" as const;

/**
 * Admission wakes name one membership or the Role whose eligible pool must be
 * rechecked. Candidate profiles, copy and sender credentials stay in PostgreSQL.
 */
export const linkedInAdmissionRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      companyId: z.uuid(),
      membershipId: z.uuid().nullable(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict()
    .refine(
      (value) => value.recordId === (value.membershipId ?? value.roleId),
      {
        message: "recordId must identify the admission membership or Role",
        path: ["recordId"],
      },
    );

/** A committed enrollment wakes downstream preparation by its immutable ID. */
export const linkedInEnrollmentAdmittedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.uuid(),
      companyId: z.uuid(),
      enrollmentId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict()
    .refine((value) => value.recordId === value.enrollmentId, {
      message: "recordId must identify the admitted enrollment",
      path: ["recordId"],
    });

/** Stage configuration is reloaded under the durable stage ID before I/O. */
export const linkedInStagePrepareRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
      stageId: z.uuid(),
    })
    .strict()
    .refine((value) => value.recordId === value.stageId, {
      message: "recordId must identify the provider stage",
      path: ["recordId"],
    });

export type LinkedInAdmissionRequestedEnvelope = z.infer<
  typeof linkedInAdmissionRequestedEnvelopeSchema
>;
export type LinkedInEnrollmentAdmittedEnvelope = z.infer<
  typeof linkedInEnrollmentAdmittedEnvelopeSchema
>;
export type LinkedInStagePrepareRequestedEnvelope = z.infer<
  typeof linkedInStagePrepareRequestedEnvelopeSchema
>;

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

/**
 * A sourcing chat message. `recordId` is the pending `respond-sourcing-chat-v1`
 * job run id; the message text, the base version and every Brain source stay
 * off this envelope and are reloaded in the claim.
 */
export const sourcingChatTurnRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type SourcingChatTurnRequestedEnvelope = z.infer<
  typeof sourcingChatTurnRequestedEnvelopeSchema
>;

/**
 * `private.request_sourcing_run` is the producer for this event. `recordId`
 * is the pending `execute-sourcing-run-v1` job run id; the compiled filter
 * tree, the batch size and every pinned Brain/strategy version stay off this
 * envelope and are reloaded from the pinned run row in the claim.
 */
export const sourcingRunRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type SourcingRunRequestedEnvelope = z.infer<
  typeof sourcingRunRequestedEnvelopeSchema
>;

/**
 * F13 (PRO-263). `private.complete_sourcing_run` is the producer, appended in
 * the same transaction that moves a run to `evaluating`. `recordId` is the
 * pending `evaluate-sourcing-run-v1` job run id; every profile, criterion and
 * signal score stays off this envelope and is reloaded from the pinned run
 * and its persisted results inside each worker step.
 */
export const sourcingRunEvaluationRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type SourcingRunEvaluationRequestedEnvelope = z.infer<
  typeof sourcingRunEvaluationRequestedEnvelopeSchema
>;

/**
 * S2 (PRO-301). `private.request_sourcing_run`'s checklist branch is the
 * producer for this event instead of `sourcing-run.requested.v1`. `recordId`
 * is the pending `execute-sourcing-scan-v1` job run id; the compiled filter
 * tree, requested match count, credit cap and every pinned Brain/strategy
 * version stay off this envelope and are reloaded from the pinned run row by
 * each page claim.
 */
export const sourcingScanRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type SourcingScanRequestedEnvelope = z.infer<
  typeof sourcingScanRequestedEnvelopeSchema
>;

/**
 * PRO-462. `private.request_linkedin_import` is the producer. `recordId` is
 * the pending `import-linkedin-profiles-v1` job run id. The URLs, the pinned
 * checklist version and every profile stay off this envelope: the worker
 * reloads each import row from PostgreSQL inside its own claim.
 */
export const linkedinImportRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type LinkedinImportRequestedEnvelope = z.infer<
  typeof linkedinImportRequestedEnvelopeSchema
>;

/**
 * S5a (PRO-303). `private.request_sourcing_checklist_rescore` -- called only
 * from `save_sourcing_checklist_tuning`'s own transaction -- is the sole
 * producer. `recordId` is the pending `rescore-sourcing-run-v1` job run id;
 * the pinned parent run, tuned strategy version and every parent row it
 * re-checks stay off this envelope and are reloaded by the worker's own
 * claim/load doors.
 */
export const sourcingRunRescoreRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type SourcingRunRescoreRequestedEnvelope = z.infer<
  typeof sourcingRunRescoreRequestedEnvelopeSchema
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

export const contextItemExtractionRequestedEventName =
  "provena/context-item.extraction.requested.v1" as const;

/**
 * A context item completing, through `private.accept_context_item_part`, is the
 * producer for this event, and extraction is its consumer. `recordId` is the
 * `app.context_items.id`. The text is read inside the step that uses it, never
 * carried here. Produced by MC-07; consumed by MC-14.
 *
 * `roleId` is the Role the item is about, or null for a Company-wide item.
 * `companyId` is always set because the door derives it from the connection.
 */
export const contextItemExtractionRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid().nullable(),
    })
    .strict();

export type ContextItemExtractionRequestedEnvelope = z.infer<
  typeof contextItemExtractionRequestedEnvelopeSchema
>;

export const contextBrainBuildRequestedEventName =
  "provena/context-brain.build.requested.v1" as const;

/**
 * The extraction of a context item finishing with facts, through
 * `private.complete_context_item_extraction`, is the producer for this event: one event for the
 * Company Brain when a Company fact was kept and one for each Role Brain with a Role fact. The
 * build that composes a Brain from checked facts is its consumer. `recordId` is the
 * `app.context_item_extractions.id`, so the build reads the facts of that extraction and nothing
 * else here carries them. Produced by MC-14; consumed by `build-context-brain-v1`, which builds
 * the Company Brain (MC-15) or, when `roleId` is set, that Role's Brain (MC-16).
 *
 * `roleId` is the Role whose Brain is to be built, or null for the Company Brain.
 */
export const contextBrainBuildRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid().nullable(),
    })
    .strict();

export type ContextBrainBuildRequestedEnvelope = z.infer<
  typeof contextBrainBuildRequestedEnvelopeSchema
>;

export const contextBrainComposeRequestedEventName =
  "provena/context-brain.compose.requested.v1" as const;

/**
 * One queued Company or Role Brain build asking for its run. The producers are the context sweep, which
 * queues a build when the research version changed or an extraction finished after the last build,
 * the Member door that asks for a rebuild, and the settle door when a stale Brain ends a build and
 * a new one is queued, all through `private.queue_context_brain_build`. `recordId` is the
 * `app.context_brain_builds.id`, so the consumer reads nothing from the event but ids.
 * Consumed by `build-context-brain-v1`.
 *
 * `roleId` is the Role whose Brain the build makes, or null for a Company Brain build.
 */
export const contextBrainComposeRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid().nullable(),
    })
    .strict();

export type ContextBrainComposeRequestedEnvelope = z.infer<
  typeof contextBrainComposeRequestedEnvelopeSchema
>;

export const contextItemRemovedEventName =
  "provena/context-item.removed.v1" as const;

/**
 * A Member removing a Member or imported context item, through
 * `private.remove_member_context_item`, is the producer for this event. The
 * Brain builds that must forget the item's text are its consumers. `recordId`
 * is the `app.context_items.id`, whose text is already cleared by the time the
 * event exists. Produced by MC-10; consumed by `build-context-brain-v1`, which queues the Brain the
 * item belongs to: the Company Brain for a Company-wide item (MC-15), that Role's Brain for a Role
 * item (MC-16).
 *
 * `roleId` is the Role the item was about, or null for a Company-wide item.
 */
export const contextItemRemovedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid().nullable(),
  })
  .strict();

export type ContextItemRemovedEnvelope = z.infer<
  typeof contextItemRemovedEnvelopeSchema
>;

export const contextRequestQueuedEventName =
  "provena/context-request.queued.v1" as const;

/**
 * Queueing a context request, through `private.queue_context_request`, is the
 * producer for this event, and the bell is its consumer. `recordId` is the
 * `app.context_requests.id`. The request's asks are read by the consumer, never
 * carried here. Produced by MC-08 (a client connecting, a Member's door and the
 * sweep); consumed by MC-21.
 *
 * `roleId` is the Role a Role request is about, or null for a Company request.
 */
export const contextRequestQueuedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid().nullable(),
  })
  .strict();

export type ContextRequestQueuedEnvelope = z.infer<
  typeof contextRequestQueuedEnvelopeSchema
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
 * reloaded from PostgreSQL by the consumer.
 *
 * Triage's `accept-reply-v1` consumes it through `private.accept_reply_handoff`.
 * Publishing is not delivery: `app.reply_classification_handoffs` stays
 * `pending` until that command acknowledges the exact dispatch generation, and
 * publishing this event never advances it.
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

export const autonomousSourcingCycleRequestedEventName =
  "provena/autonomous-sourcing-cycle.requested.v1" as const;

/**
 * `private.request_autonomous_sourcing_cycle` is the producer for this event.
 * `recordId` is the `app.autonomous_sourcing_cycles.id`; the Role Brain version,
 * the policy and every company name stay off this envelope and are reloaded from
 * the pinned cycle row in the claim.
 */
export const autonomousSourcingCycleRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingCycleRequestedEnvelope = z.infer<
  typeof autonomousSourcingCycleRequestedEnvelopeSchema
>;

export const autonomousSourcingTargetCompanyConfirmRequestedEventName =
  "provena/autonomous-sourcing-target-company.confirm.requested.v1" as const;

/**
 * `private.add_autonomous_sourcing_target_company` is the producer for this
 * event. `recordId` is the `app.job_runs.id` of the company check; the company
 * name and website a Member typed stay off this envelope and are reloaded from
 * the target company row in the claim.
 */
export const autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingTargetCompanyConfirmRequestedEnvelope = z.infer<
  typeof autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema
>;

export const autonomousSourcingTargetListBuildRequestedEventName =
  "provena/autonomous-sourcing-target-list.build.requested.v1" as const;

/**
 * `private.queue_autonomous_sourcing_target_list_build` is the producer for this
 * event, for a switch-on, a Refresh and a change of the Role's inputs. `recordId`
 * is the `app.autonomous_sourcing_target_list_builds.id`; the Role Brain, the
 * Company Brain, the job description and every company name stay off this
 * envelope and are reloaded from the pinned build row in the claim.
 */
export const autonomousSourcingTargetListBuildRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingTargetListBuildRequestedEnvelope = z.infer<
  typeof autonomousSourcingTargetListBuildRequestedEnvelopeSchema
>;

export const autonomousSourcingJudgeReplayRequestedEventName =
  "provena/autonomous-sourcing-judge-replay.requested.v1" as const;

/**
 * `private.request_autonomous_sourcing_judge_replay` is the producer for this event,
 * when an operator asks for a replay of a judge prompt that is not a dry run.
 * `recordId` is the `app.autonomous_sourcing_judge_replays.id`. A replay covers one
 * Role or every Role, so the envelope names neither a Company nor a Role; the
 * decisions, profiles, Role Brain text and prompt stay off it and are reloaded from
 * the pinned replay in the claim.
 */
export const autonomousSourcingJudgeReplayRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type AutonomousSourcingJudgeReplayRequestedEnvelope = z.infer<
  typeof autonomousSourcingJudgeReplayRequestedEnvelopeSchema
>;

export const autonomousSourcingFitJudgeReplayRequestedEventName =
  "provena/autonomous-sourcing-fit-judge-replay.requested.v1" as const;

/**
 * `private.request_autonomous_sourcing_fit_judge_replay` is the producer for this event, when an
 * operator asks for a replay of the fit judge that is not a dry run. `recordId` is the
 * `app.autonomous_sourcing_judge_replays.id`. Like the batch judge's replay, the envelope names
 * neither a Company nor a Role: the Role, the decisions, the brief and the prompt stay off it and
 * are reloaded from the pinned replay in the claim.
 */
export const autonomousSourcingFitJudgeReplayRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type AutonomousSourcingFitJudgeReplayRequestedEnvelope = z.infer<
  typeof autonomousSourcingFitJudgeReplayRequestedEnvelopeSchema
>;

export const autonomousSourcingLearningsUpdateRequestedEventName =
  "provena/autonomous-sourcing-learnings.update.requested.v1" as const;

/**
 * `private.enqueue_due_autonomous_sourcing_learning_runs` is the producer for
 * this event, for a Role whose Members decided enough new results, or whose last
 * ended cycle is decided enough. `recordId` is the
 * `app.autonomous_sourcing_learning_runs.id`; the decisions, notes, learnings and
 * Role Brain text stay off this envelope and are reloaded from the pinned run in
 * the claim.
 */
export const autonomousSourcingLearningsUpdateRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingLearningsUpdateRequestedEnvelope = z.infer<
  typeof autonomousSourcingLearningsUpdateRequestedEnvelopeSchema
>;

export const autonomousSourcingPersonaAdvanceRequestedEventName =
  "provena/autonomous-sourcing-persona-advance.requested.v1" as const;

/**
 * `private.resume_autonomous_sourcing_v2` and `private.request_autonomous_sourcing_extra_round` are
 * the producers for this event, for an enabled Role in the role_personas persona mode whose Member
 * lifted a pause or asked for one more round, so the next round does not wait for the five-minute
 * sweep. `recordId` is the Role id. Nothing else travels: the visit reads every rule from
 * PostgreSQL.
 */
export const autonomousSourcingPersonaAdvanceRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingPersonaAdvanceRequestedEnvelope = z.infer<
  typeof autonomousSourcingPersonaAdvanceRequestedEnvelopeSchema
>;

export const autonomousSourcingPersonaCycleRequestedEventName =
  "provena/autonomous-sourcing-persona-cycle.requested.v1" as const;

/**
 * `private.open_autonomous_sourcing_persona_cycle` is the producer for this event, for a round of a
 * Role in the role_personas persona mode. `recordId` is the `app.autonomous_sourcing_cycles.id`; the
 * brief, the policy, the lessons version, every persona and every company stay off this envelope and
 * are reloaded from the pinned cycle row in each claim.
 */
export const autonomousSourcingPersonaCycleRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingPersonaCycleRequestedEnvelope = z.infer<
  typeof autonomousSourcingPersonaCycleRequestedEnvelopeSchema
>;

export const autonomousSourcingRolePersonasWriteRequestedEventName =
  "provena/autonomous-sourcing-role-personas.write.requested.v1" as const;

/**
 * `private.request_autonomous_sourcing_persona_writing` is the producer for this event, for a
 * round that needs its Role's personas written. `recordId` is the
 * `app.autonomous_sourcing_persona_runs.id`; the brief, the companies, the lessons and the
 * personas stay off this envelope and are reloaded from the pinned run in the claim.
 */
export const autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type AutonomousSourcingRolePersonasWriteRequestedEnvelope = z.infer<
  typeof autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema
>;

export const marketHeadcountBackfillRequestedEventName =
  "provena/market-headcount.backfill.requested.v1" as const;

/**
 * `private.prepare_market_headcount_backfill` and
 * `private.queue_market_headcount_backfill_runs` are the producers for this event.
 * `recordId` is the pending `backfill-market-headcount-v1` job run id, and
 * `causationId` names the outbox event of the job the continuation follows, which is
 * null for the first job of a request. A company name, an industry, a headcount point
 * and the credits spent stay off this envelope and are reloaded from the request, its
 * fetches and the market tables in the claim.
 */
export const marketHeadcountBackfillRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.uuid().nullable(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type MarketHeadcountBackfillRequestedEnvelope = z.infer<
  typeof marketHeadcountBackfillRequestedEnvelopeSchema
>;

export const marketCompanyRefreshRequestedEventName =
  "provena/market-company.refresh.requested.v1" as const;

/**
 * `private.enqueue_market_data_refresh` is the producer for this event, once for each
 * tracked market company the day's cap pays for, and `private.queue_market_refresh_snapshots`
 * is a second producer with the identical payload, once for each company a manual run
 * queues. `recordId` is the pending
 * `refresh-market-company-v1` job run id. The company is the job's subject, so its name,
 * domain, Exa id and every figure Exa returns stay off this envelope and are reloaded
 * from the market tables in the claim.
 */
export const marketCompanyRefreshRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type MarketCompanyRefreshRequestedEnvelope = z.infer<
  typeof marketCompanyRefreshRequestedEnvelopeSchema
>;

export const marketCompanyTrackRequestedEventName =
  "provena/market-company.track.requested.v1" as const;

/**
 * `private.queue_market_tracking_request` is the producer for this event, called by
 * `private.request_market_company_tracking` for a Member and by
 * `private.request_market_company_peer_tracking` for a job. `recordId` is the pending
 * `track-market-company-v1` job run id. The request is the job's subject, so the company's
 * name and domain, a peer's Crustdata id and every Exa answer stay off this envelope and are
 * reloaded from the tracking request in the claim.
 */
export const marketCompanyTrackRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type MarketCompanyTrackRequestedEnvelope = z.infer<
  typeof marketCompanyTrackRequestedEnvelopeSchema
>;

export const personProfileRefreshRequestedEventName =
  "provena/person-profile-refresh.requested.v1" as const;

/**
 * `private.queue_person_profile_refresh` is the producer for this event, called by
 * `private.request_person_profile_refresh` for a Member and by
 * `private.request_person_profile_refresh_for_pool_match` for the talent pool; the hourly Ready pool queue
 * writes no event, because the function's own cron claims its requests. `recordId` is the pending
 * `app.person_profile_refreshes` id. The person, the Role and every profile stay off this envelope and
 * are reloaded by the claim and the begin door, so the event only wakes the function.
 */
export const personProfileRefreshRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type PersonProfileRefreshRequestedEnvelope = z.infer<
  typeof personProfileRefreshRequestedEnvelopeSchema
>;

export const roleTalentStudyRequestedEventName =
  "provena/role-talent-study.requested.v1" as const;

/**
 * `private.queue_role_talent_study` is the producer for this event, called by
 * `private.request_role_talent_study_for_member` for a Member; the worker's sweep writes no event, because
 * the function's own cron claims its studies. `recordId` is the queued `app.role_talent_studies` id. The
 * brief, the companies compared with and every figure of a study stay in PostgreSQL and are reloaded by the
 * claim, so the event only wakes the function.
 */
export const roleTalentStudyRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type RoleTalentStudyRequestedEnvelope = z.infer<
  typeof roleTalentStudyRequestedEnvelopeSchema
>;

export const roleTargetRankingRequestedEventName =
  "provena/role-target-ranking.requested.v1" as const;

/**
 * `private.queue_role_target_ranking_request` is the producer for this event, called by the worker door
 * and the Member door that request a ranking. `recordId` is the `app.role_target_ranking_requests` id.
 * The brief, the study and every figure of a ranking stay in PostgreSQL and are read by the run, which
 * also settles every request it finds pending, so the event only wakes the function.
 */
export const roleTargetRankingRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type RoleTargetRankingRequestedEnvelope = z.infer<
  typeof roleTargetRankingRequestedEnvelopeSchema
>;

export const marketNewsResearchRequestedEventName =
  "provena/market-news.research.requested.v1" as const;

/**
 * `private.enqueue_market_news_research` is the producer for this event, once for each industry
 * or company the day's research covers. `recordId` is the pending `research-market-news-v1` job
 * run id. The subject is the task the job belongs to, so the industry label, the company's name
 * and domain and everything the research model returns stay off this envelope and are reloaded
 * from the market tables in the claim.
 */
export const marketNewsResearchRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type MarketNewsResearchRequestedEnvelope = z.infer<
  typeof marketNewsResearchRequestedEnvelopeSchema
>;

export const marketRefreshRequestedEventName =
  "provena/market-refresh.requested.v1" as const;

/**
 * `private.queue_market_refresh_request_job` is the producer for this event, called by
 * `private.request_market_refresh` for a Member's manual run and by
 * `private.open_scheduled_market_refresh` for the day's scheduled run. `recordId` is the
 * pending `run-market-refresh-request-v1` job run id. The run is the job's subject, so the
 * Member who asked, the estimate, the counts and every company stay off this envelope and are
 * reloaded from the market refresh request in the claim.
 */
export const marketRefreshRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.null(),
    outboxEventId: z.uuid(),
    roleId: z.null(),
  })
  .strict();

export type MarketRefreshRequestedEnvelope = z.infer<
  typeof marketRefreshRequestedEnvelopeSchema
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

/**
 * `recordId` is the `app.message_draft_jobs.id`, for a reply draft or a
 * submission note. The `app.message_drafts` row is written only when the job
 * completes, because a draft cannot exist without its text.
 */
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

export const calcomConnectionSetupRequestedEventName =
  "provena/calcom.connection.setup.requested.v1" as const;

/**
 * Written by the booking connect doors (`private.request_booking_connection_setup`
 * and `private.request_booking_teardown`) whenever a hiring manager's booking
 * connection, of any provider, has setup or teardown work to do. The event keeps
 * its cal.com name until the cal.com wrappers are dropped. `recordId` is the
 * `app.provider_connections.id`; the worker claims the work and reads the
 * encrypted credential inside the step that calls cal.com, so the event
 * carries only the owning Company.
 */
export const calcomConnectionSetupRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type CalcomConnectionSetupRequestedEnvelope = z.infer<
  typeof calcomConnectionSetupRequestedEnvelopeSchema
>;

export const bookingSyncRequestedEventName =
  "provena/booking.sync.requested.v1" as const;

/**
 * Written by `private.request_booking_sync` when an authenticated Google
 * Calendar push ping says a connected calendar changed, at most once while
 * that account's `sync_requested_at` is set, and by
 * `private.request_due_google_calendar_syncs` for a connection due a sync.
 * `recordId` is the `app.provider_connections.id`; the worker claims the sync
 * and reads the encrypted token and the event list inside its own steps, so
 * the event carries only the owning Company.
 */
export const bookingSyncRequestedEnvelopeSchema = outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.null(),
  })
  .strict();

export type BookingSyncRequestedEnvelope = z.infer<
  typeof bookingSyncRequestedEnvelopeSchema
>;

export const landingSearchNotifyRequestedEventName =
  "provena/landing-search.notify.requested.v1" as const;

/** The intake door enqueues only the request row id. Contact details stay in PostgreSQL. */
export const landingSearchNotifyRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.null(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export const calcomBookingAlertRequestedEventName =
  "provena/calcom.booking.alert.requested.v1" as const;

/**
 * Written by `private.request_meeting_booking_alert` when a kept booking is
 * booked or cancelled. `recordId` is the `app.meeting_booking_alerts.id`; the
 * candidate's name and the meeting time are read inside the worker's claim.
 */
export const calcomBookingAlertRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type CalcomBookingAlertRequestedEnvelope = z.infer<
  typeof calcomBookingAlertRequestedEnvelopeSchema
>;

export type LinkedInReplySendRequestedEnvelope = z.infer<
  typeof linkedInReplySendRequestedEnvelopeSchema
>;

export const linkedInReplySendRequestedEventName =
  "provena/linkedin-reply.send.requested.v1" as const;
/**
 * `recordId` is the `app.linkedin_triage_replies.id`. The Member's text, the
 * original sender account and the provider conversation are frozen on that row
 * before the event exists; the event carries none of them.
 */
export const linkedInReplySendRequestedEnvelopeSchema =
  triageClassificationRunRequestedEnvelopeSchema;
export const interestedReplyNotifyRequestedEventName =
  "provena/interested-reply.notify.requested.v1" as const;

/**
 * Written by `private.request_interested_reply_notification` when the
 * classifier first labels a conversation interested. `recordId` is the
 * `app.interested_reply_notifications.id`. The candidate's name, LinkedIn,
 * Company, Role, step and reply text are read inside the worker's claim; the
 * event carries only the owning Company; the worker keys concurrency on
 * `recordId`.
 */
export const interestedReplyNotifyRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      causationId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.null(),
    })
    .strict();

export type InterestedReplyNotifyRequestedEnvelope = z.infer<
  typeof interestedReplyNotifyRequestedEnvelopeSchema
>;

export type ReplyClassificationRequestedEnvelope = z.infer<
  typeof replyClassificationRequestedEnvelopeSchema
>;

export const slackChannelProvisionRequestedEventName =
  "provena/slack-channel.provision.requested.v1" as const;

export const slackChannelInviteRequestedEventName =
  "provena/slack-channel.invite.requested.v1" as const;

export const slackChannelCheckRequestedEventName =
  "provena/slack-channel.check.requested.v1" as const;

export const submissionDeliveryRequestedEventName =
  "provena/submission.delivery.requested.v1" as const;

export const submissionCardUpdateRequestedEventName =
  "provena/submission.card.update.requested.v1" as const;

/**
 * A Slack channel belongs to a Company, so the Company is required and the
 * Role that asked for it is optional. `recordId` is the
 * `app.slack_channel_requests.id`; the channel name and every person to invite
 * are reloaded from that row inside the claim.
 */
export const slackChannelProvisionRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.null(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid().nullable(),
    })
    .strict();

export type SlackChannelProvisionRequestedEnvelope = z.infer<
  typeof slackChannelProvisionRequestedEnvelopeSchema
>;

/**
 * `recordId` is the `app.slack_channels.id`. `inviteKind` says whether the
 * consumer is inviting by address or by Slack user id and nothing more: the
 * address is personal data and the user ids are reloaded from the channel.
 */
export const slackChannelInviteRequestedEnvelopeSchema =
  slackChannelProvisionRequestedEnvelopeSchema
    .extend({
      inviteKind: z.enum(["email", "user"]),
    })
    .strict();

export type SlackChannelInviteRequestedEnvelope = z.infer<
  typeof slackChannelInviteRequestedEnvelopeSchema
>;

/** A channel health check names the `app.slack_channels.id` and nothing else. */
export const slackChannelCheckRequestedEnvelopeSchema =
  slackChannelProvisionRequestedEnvelopeSchema;

export type SlackChannelCheckRequestedEnvelope = z.infer<
  typeof slackChannelCheckRequestedEnvelopeSchema
>;

/**
 * A submission is a candidacy put in front of a client, so all three owner
 * identifiers are required. `recordId` is the `app.submissions.id`; the card's
 * copy, the candidate's name and the transcript are reloaded inside the claim.
 */
export const submissionDeliveryRequestedEnvelopeSchema =
  outboxEventEnvelopeSchema
    .extend({
      candidacyId: z.uuid(),
      companyId: z.uuid(),
      outboxEventId: z.uuid(),
      roleId: z.uuid(),
    })
    .strict();

export type SubmissionDeliveryRequestedEnvelope = z.infer<
  typeof submissionDeliveryRequestedEnvelopeSchema
>;

/**
 * `reason` is why the posted card must be rewritten: a client decided, or
 * Provena withdrew. The decision itself, and who made it, are on the row.
 */
export const submissionCardUpdateRequestedEnvelopeSchema =
  submissionDeliveryRequestedEnvelopeSchema
    .extend({
      reason: z.enum(["decision", "withdrawn"]),
    })
    .strict();

export type SubmissionCardUpdateRequestedEnvelope = z.infer<
  typeof submissionCardUpdateRequestedEnvelopeSchema
>;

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

/**
 * The registry literal, before it is frozen and published.
 *
 * `satisfies` rather than an annotation, because an annotation would erase the
 * key literals this file needs: `OutboxEventName` is derived from these keys,
 * so registering an event is the only way to add one and the two cannot drift.
 * The previous shape annotated the frozen object with
 * `Record<OutboxEventName, …>`, which checks nothing: excess-property checking
 * applies to fresh object literals, and `Object.freeze`'s return value is not
 * fresh, so two registered Triage names sat outside the union unnoticed.
 */
const outboxEventRegistrySource = {
  [candidateCompensationRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: candidateCompensationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingCycleRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingCycleRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingFitJudgeReplayRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingFitJudgeReplayRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingJudgeReplayRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingJudgeReplayRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingLearningsUpdateRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingLearningsUpdateRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingPersonaAdvanceRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingPersonaAdvanceRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingPersonaCycleRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingPersonaCycleRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingRolePersonasWriteRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingTargetCompanyConfirmRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [autonomousSourcingTargetListBuildRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: autonomousSourcingTargetListBuildRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [landingSearchNotifyRequestedEventName]: Object.freeze({
    lane: "integration",
    schema: landingSearchNotifyRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [bookingSyncRequestedEventName]: Object.freeze({
    lane: "integration",
    schema: bookingSyncRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/calcom.booking.alert.requested.v1": Object.freeze({
    lane: "integration",
    schema: calcomBookingAlertRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/calcom.connection.setup.requested.v1": Object.freeze({
    lane: "integration",
    schema: calcomConnectionSetupRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/campaign-copy.draft.requested.v1": Object.freeze({
    lane: "bulk",
    schema: campaignCopyDraftRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/company-brain.generate.requested.v1": Object.freeze({
    lane: "bulk",
    schema: companyBrainGenerationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [contextBrainBuildRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: contextBrainBuildRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [contextBrainComposeRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: contextBrainComposeRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [contextItemExtractionRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: contextItemExtractionRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [contextItemRemovedEventName]: Object.freeze({
    lane: "interactive",
    schema: contextItemRemovedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [contextRequestQueuedEventName]: Object.freeze({
    lane: "interactive",
    schema: contextRequestQueuedEnvelopeSchema,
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
  [interestedReplyNotifyRequestedEventName]: Object.freeze({
    lane: "integration",
    schema: interestedReplyNotifyRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/linkedin-import.requested.v1": Object.freeze({
    lane: "bulk",
    schema: linkedinImportRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [linkedInAdmissionRequestedEventName]: Object.freeze({
    lane: "integration",
    schema: linkedInAdmissionRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [linkedInEnrollmentAdmittedEventName]: Object.freeze({
    lane: "integration",
    schema: linkedInEnrollmentAdmittedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [linkedInReplySendRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: linkedInReplySendRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [linkedInStagePrepareRequestedEventName]: Object.freeze({
    lane: "integration",
    schema: linkedInStagePrepareRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [marketCompanyRefreshRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: marketCompanyRefreshRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [marketCompanyTrackRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: marketCompanyTrackRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [marketHeadcountBackfillRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: marketHeadcountBackfillRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [marketNewsResearchRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: marketNewsResearchRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [marketRefreshRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: marketRefreshRequestedEnvelopeSchema,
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
  [personProfileRefreshRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: personProfileRefreshRequestedEnvelopeSchema,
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
  [roleTalentStudyRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: roleTalentStudyRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [roleTargetRankingRequestedEventName]: Object.freeze({
    lane: "bulk",
    schema: roleTargetRankingRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sending.reconcile.requested.v1": Object.freeze({
    lane: "integration",
    schema: sendingReconcileRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [slackChannelCheckRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: slackChannelCheckRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [slackChannelInviteRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: slackChannelInviteRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [slackChannelProvisionRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: slackChannelProvisionRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sourcing-chat.turn.requested.v1": Object.freeze({
    lane: "interactive",
    schema: sourcingChatTurnRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sourcing-run.evaluation.requested.v1": Object.freeze({
    lane: "bulk",
    schema: sourcingRunEvaluationRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sourcing-run.requested.v1": Object.freeze({
    lane: "bulk",
    schema: sourcingRunRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sourcing-run.rescore.requested.v1": Object.freeze({
    lane: "bulk",
    schema: sourcingRunRescoreRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  "provena/sourcing-scan.requested.v1": Object.freeze({
    lane: "bulk",
    schema: sourcingScanRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [submissionCardUpdateRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: submissionCardUpdateRequestedEnvelopeSchema,
    schemaVersion: 1,
  }),
  [submissionDeliveryRequestedEventName]: Object.freeze({
    lane: "interactive",
    schema: submissionDeliveryRequestedEnvelopeSchema,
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
} satisfies Readonly<Record<string, OutboxEventRegistryEntry>>;

export type OutboxEventName = keyof typeof outboxEventRegistrySource;

export const outboxEventRegistry: Readonly<
  Record<OutboxEventName, OutboxEventRegistryEntry>
> = Object.freeze(outboxEventRegistrySource);

/**
 * `Object.keys` erases the key union. Filtering through the same membership
 * test the dispatcher uses recovers it without a cast, so this list cannot
 * assert a union member the registry does not hold.
 */
export const outboxEventNames: readonly OutboxEventName[] = Object.freeze(
  Object.keys(outboxEventRegistry).filter(isOutboxEventName).sort(),
);

/** Event ownership stays explicit so production dispatchers cannot overlap. */
export const a2OutboxEventNames = Object.freeze([
  "provena/role-brain.diff.requested.v1",
  "provena/role-brain.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

export const a3CompanyBrainOutboxEventNames = Object.freeze([
  "provena/company-brain.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

const separatelyOwnedEventNames = new Set<OutboxEventName>([
  ...a2OutboxEventNames,
  ...a3CompanyBrainOutboxEventNames,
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
