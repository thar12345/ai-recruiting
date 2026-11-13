import {
  messageDraftErrorCodes,
  messageDraftJobStatuses,
  messageDraftTriggerKinds,
  type ClaimMessageDraftPortResult,
  type CompleteMessageDraftCommand,
  type CompleteMessageDraftPortResult,
  type DiscardMessageDraftCommand,
  discardMessageDraftOutcomes,
  type DeadLetterMessageDraftPortResult,
  type FailMessageDraftCommand,
  type FailMessageDraftPortResult,
  type LoadMessageDraftStateQuery,
  type MessageDraftFailureCode,
  type MessageDraftRegeneration,
  type MessageDraftSource,
  type MessageDraftStatePort,
  type MessageDraftStateResult,
  type MessageDraftStorePort,
  type MessageDraftView,
  type RequestMessageDraftCommand,
  type RequestMessageDraftPortResult,
  type SubmissionNoteDraftInput,
  type CandidateReplyDraftInput,
} from "@provena/application";
import {
  replyMessageDirections,
  replyMessageSenderKinds,
  triageMessageDraftKinds,
  triageReplyDraftComplaints,
  triageSubmissionNoteComplaints,
  type ReplyClassificationInputMessage,
  type TriageMessageDraftKind,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNull,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type TriageDraftQueryExecutor = TriageQueryExecutor;

export type TriageDraftRepository = MessageDraftStatePort &
  MessageDraftStorePort;

/** `complete_message_draft` raises on a longer or blank note. */
const maximumDraftTextLength = 4_000;

/**
 * The failure allow-list, restated where a value is sent rather than trusted
 * from a caller's type. `fail_message_draft` raises `22023` on anything else.
 */
const failureCodes = messageDraftErrorCodes.filter(
  (code): code is MessageDraftFailureCode =>
    code !== "workflow_retries_exhausted",
);

const requestRefusals = [
  "actor_forbidden",
  "content_unavailable",
  "draft_in_progress",
  "idempotency_conflict",
  "invalid_request",
  "no_profile_snapshot",
  "not_found",
  "prompt_unavailable",
  "thread_closed",
  "thread_unmatched",
] as const;

const requestKeys = [
  "aiRunId",
  "feedbackEventId",
  "jobId",
  "outboxEventId",
  "outcome",
  "wasReplayed",
] as const;

function mapRequest(
  value: unknown,
  regenerate: boolean,
): RequestMessageDraftPortResult {
  const row = readSingleRow(value, requestKeys);
  if (row.outcome === "created" || row.outcome === "replayed") {
    if (readBoolean(row.wasReplayed) !== (row.outcome === "replayed")) fail();
    const feedbackEventId = readNullableUuid(row.feedbackEventId);
    // Only a regenerate records a complaint.
    if ((feedbackEventId !== null) !== regenerate) fail();
    return Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      feedbackEventId,
      jobId: readUuid(row.jobId),
      outboxEventId: readUuid(row.outboxEventId),
      outcome: row.outcome,
    });
  }
  const outcome = readMember(row.outcome, requestRefusals);
  if (
    row.aiRunId !== null ||
    row.feedbackEventId !== null ||
    row.jobId !== null ||
    row.outboxEventId !== null ||
    row.wasReplayed !== false
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

const claimKeys = [
  "aiRunId",
  "antiPatterns",
  "claimToken",
  "conversationId",
  "draftKind",
  "input",
  "jobId",
  "leaseExpiresAt",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
] as const;

const submissionNoteInputKeys = [
  "candidateMessages",
  "companyName",
  "draftKind",
  "profileSnapshotText",
  "regeneration",
  "roleTitle",
] as const;

function readStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(value.map(readString));
}

function readRegeneration(
  value: unknown,
  draftKind: TriageMessageDraftKind,
): MessageDraftRegeneration | null {
  if (value === null) return null;
  const regeneration = readRecord(value, ["complaint", "previousDraftText"]);
  const complaint = readRecord(regeneration.complaint, [
    "structuredFeedback",
    "text",
  ]);
  const feedback = readRecord(complaint.structuredFeedback, [
    "complaints",
    "draftKind",
    "wantedInstead",
  ]);
  // The complaint is about a draft of the kind being regenerated, and uses
  // that kind's chips only.
  if (feedback.draftKind !== draftKind) fail();
  const codes = readStringArray(feedback.complaints);
  const complaints =
    draftKind === "candidate_reply"
      ? codes.map((code) => readMember(code, triageReplyDraftComplaints))
      : codes.map((code) => readMember(code, triageSubmissionNoteComplaints));
  const text = readNullableString(complaint.text);
  // The request refused a complaint with neither a chip nor text.
  if (
    new Set(complaints).size !== complaints.length ||
    (complaints.length === 0 && text === null)
  ) {
    fail();
  }
  return Object.freeze({
    complaint: Object.freeze({
      structuredFeedback: Object.freeze({
        complaints: Object.freeze(complaints),
        draftKind,
        wantedInstead: readNullableString(feedback.wantedInstead),
      }),
      text,
    }),
    previousDraftText: readNonEmptyString(regeneration.previousDraftText),
  });
}

/**
 * Original queued notes keep their input shape. New notes include the approved
 * Role Brain separately so its requirements are not mistaken for candidate facts.
 */
function readSubmissionNoteInput(value: unknown): SubmissionNoteDraftInput {
  const hasRoleBrain = isRecord(value) && "roleBrainText" in value;
  const input = readRecord(
    value,
    hasRoleBrain
      ? [...submissionNoteInputKeys, "roleBrainText"]
      : submissionNoteInputKeys,
  );
  if (input.draftKind !== "submission_note") fail();
  return Object.freeze({
    candidateMessages: readStringArray(input.candidateMessages),
    companyName: readString(input.companyName),
    draftKind: "submission_note",
    profileSnapshotText: readNonEmptyString(input.profileSnapshotText),
    regeneration: readRegeneration(input.regeneration, "submission_note"),
    ...(hasRoleBrain
      ? { roleBrainText: readNullableString(input.roleBrainText) }
      : {}),
    roleTitle: readString(input.roleTitle),
  });
}

const candidateReplyInputKeys = [
  "companyBrainSummary",
  "companyDomain",
  "companyName",
  "draftKind",
  "messages",
  "regeneration",
  "roleBrainSellingPoints",
  "roleTitle",
  "schedulingUrl",
  "sender",
] as const;

const replyInputMessageKeys = [
  "body",
  "direction",
  "isLatestReply",
  "occurredAt",
  "senderKind",
] as const;

/**
 * The reply drafter is grounded in the thread as it stood at request time,
 * the approved Role Brain's selling points, what the Company does and the
 * person the mailbox is. Only messages whose body had arrived are sources, so
 * the reply the request was made on is marked at most once.
 */
function readCandidateReplyInput(value: unknown): CandidateReplyDraftInput {
  const input = readRecord(value, candidateReplyInputKeys);
  if (input.draftKind !== "candidate_reply" || !Array.isArray(input.messages)) {
    fail();
  }
  const messages = input.messages.map(
    (candidate): ReplyClassificationInputMessage => {
      const message = readRecord(candidate, replyInputMessageKeys);
      const direction = readMember(message.direction, replyMessageDirections);
      const senderKind = readMember(
        message.senderKind,
        replyMessageSenderKinds,
      );
      if ((direction === "inbound") !== (senderKind === "candidate")) fail();
      return Object.freeze({
        body: readNonEmptyString(message.body),
        direction,
        isLatestReply: readBoolean(message.isLatestReply),
        occurredAt: readTimestampText(message.occurredAt),
        senderKind,
      });
    },
  );
  if (
    messages.filter((message) => message.isLatestReply).length > 1 ||
    messages.some(
      (message) => message.isLatestReply && message.direction !== "inbound",
    )
  ) {
    fail();
  }
  const sender = readRecord(input.sender, ["firstName", "lastName", "title"]);
  return Object.freeze({
    companyBrainSummary: readNullableString(input.companyBrainSummary),
    companyDomain: readNullableString(input.companyDomain),
    companyName: readString(input.companyName),
    draftKind: "candidate_reply",
    messages: Object.freeze(messages),
    regeneration: readRegeneration(input.regeneration, "candidate_reply"),
    roleBrainSellingPoints: readStringArray(input.roleBrainSellingPoints),
    roleTitle: readString(input.roleTitle),
    schedulingUrl: readNullableString(input.schedulingUrl),
    sender: Object.freeze({
      firstName: readNonEmptyString(sender.firstName),
      lastName: readNonEmptyString(sender.lastName),
      title: readNonEmptyString(sender.title),
    }),
  });
}

function mapClaim(value: unknown): ClaimMessageDraftPortResult {
  const row = readSingleRow(value, claimKeys);
  if (
    row.outcome === "input_unavailable" ||
    row.outcome === "not_found" ||
    row.outcome === "stale"
  ) {
    if (row.leaseExpiresAt !== null || row.claimToken !== null) fail();
    return Object.freeze({ outcome: row.outcome });
  }
  if (row.outcome === "busy") {
    if (row.claimToken !== null) fail();
    return Object.freeze({
      outcome: "busy",
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.outcome !== "claimed" || !isRecord(row.outputSchema)) fail();
  const draftKind = readMember(row.draftKind, triageMessageDraftKinds);
  const antiPatterns = readStringArray(row.antiPatterns);
  // Anti-patterns come from the Role Brain, which only grounds a reply.
  if (draftKind === "submission_note" && antiPatterns.length !== 0) fail();
  return Object.freeze({
    claim: Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      antiPatterns,
      claimToken: readUuid(row.claimToken),
      conversationId: readUuid(row.conversationId),
      draftKind,
      input:
        draftKind === "candidate_reply"
          ? readCandidateReplyInput(row.input)
          : readSubmissionNoteInput(row.input),
      jobId: readUuid(row.jobId),
      jsonSchema: row.outputSchema,
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      model: readNonEmptyString(row.model),
      promptTemplate: readNonEmptyString(row.promptTemplate),
      promptVersionId: readUuid(row.promptVersionId),
    }),
    outcome: "claimed",
  });
}

function mapComplete(value: unknown): CompleteMessageDraftPortResult {
  const row = readSingleRow(value, ["draftId", "outcome"]);
  if (row.outcome === "completed") {
    return Object.freeze({
      draftId: readUuid(row.draftId),
      outcome: "completed",
    });
  }
  if (row.outcome === "replayed") {
    return Object.freeze({
      draftId: readNullableUuid(row.draftId),
      outcome: "replayed",
    });
  }
  const outcome = readMember(row.outcome, [
    "not_found",
    "recoverable",
    "stale",
  ] as const);
  readNull(row.draftId);
  return Object.freeze({ draftId: null, outcome });
}

function mapDeadLetter(value: unknown): DeadLetterMessageDraftPortResult {
  const row = readSingleRow(value, ["outcome", "retryAt"]);
  if (row.outcome === "busy") {
    return Object.freeze({
      outcome: "busy",
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  const outcome = readMember(row.outcome, [
    "dead_lettered",
    "not_found",
    "replayed",
  ] as const);
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

/** Every read answers exactly one `result` column holding its document. */
function readDocument(value: unknown): Readonly<Record<string, unknown>> {
  if (!Array.isArray(value) || value.length !== 1) fail();
  const row = readRecord(value[0], ["result"]);
  if (!isRecord(row.result) || row.result.schemaVersion !== 1) fail();
  return row.result;
}

const jobStateKeys = [
  "attemptNumber",
  "createdAt",
  "errorCode",
  "jobId",
  "sourceReplyMessageId",
  "status",
  "triggerKind",
] as const;

const draftStateKeys = [
  "draftId",
  "regeneratedFromDraftId",
  "sourceReplyMessageId",
  "sources",
  "status",
  "text",
  "unverifiedProperNouns",
] as const;

const includedKeys = [
  "clientReviewEnabled",
  "linkedinUrl",
  "profileSnapshotAvailable",
  "transcriptMessageCount",
] as const;

function readSource(value: unknown): MessageDraftSource {
  const source = readRecord(value, ["label", "type"]);
  if (source.type === "profile_snapshot" && source.label === "profile") {
    return Object.freeze({ label: "profile", type: "profile_snapshot" });
  }
  if (source.type === "message" && source.label === "reply") {
    return Object.freeze({ label: "reply", type: "message" });
  }
  if (source.type === "message" && source.label === "thread") {
    return Object.freeze({ label: "thread", type: "message" });
  }
  if (source.type === "role_brain_version" && source.label === "role_brain") {
    return Object.freeze({ label: "role_brain", type: "role_brain_version" });
  }
  if (
    source.type === "company_brain_version" &&
    source.label === "company_brain"
  ) {
    return Object.freeze({
      label: "company_brain",
      type: "company_brain_version",
    });
  }
  return fail();
}

function readDraftView(value: unknown): MessageDraftView | null {
  if (value === null) return null;
  const draft = readRecord(value, draftStateKeys);
  if (!Array.isArray(draft.sources)) fail();
  return Object.freeze({
    draftId: readUuid(draft.draftId),
    regeneratedFromDraftId: readNullableUuid(draft.regeneratedFromDraftId),
    sourceReplyMessageId: readUuid(draft.sourceReplyMessageId),
    sources: Object.freeze(draft.sources.map(readSource)),
    status: readMember(draft.status, [
      "approved",
      "edited",
      "sent",
      "suggested",
    ] as const),
    text: readNonEmptyString(draft.text),
    unverifiedProperNouns: readStringArray(draft.unverifiedProperNouns),
  });
}

function mapDraftState(value: unknown): MessageDraftStateResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    readRecord(document, ["outcome", "schemaVersion"]);
    return Object.freeze({
      outcome: readMember(document.outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
        "thread_unmatched",
      ] as const),
    });
  }
  readRecord(document, [
    "draft",
    "generatedAt",
    "included",
    "job",
    "outcome",
    "schemaVersion",
  ]);
  let job = null;
  if (document.job !== null) {
    const row = readRecord(document.job, jobStateKeys);
    const status = readMember(row.status, messageDraftJobStatuses);
    const errorCode = readNullableMember(row.errorCode, messageDraftErrorCodes);
    // The job table's own rule: a code exactly when it failed, and the retry
    // budget's code exactly when it was dead-lettered.
    if (
      (status === "failed" &&
        (errorCode === null || errorCode === "workflow_retries_exhausted")) ||
      (status === "dead_lettered" &&
        errorCode !== "workflow_retries_exhausted") ||
      (status !== "failed" && status !== "dead_lettered" && errorCode !== null)
    ) {
      fail();
    }
    job = Object.freeze({
      attemptNumber: readInteger(row.attemptNumber, 1),
      createdAt: readTimestampText(row.createdAt),
      errorCode,
      jobId: readUuid(row.jobId),
      sourceReplyMessageId: readUuid(row.sourceReplyMessageId),
      status,
      triggerKind: readMember(row.triggerKind, messageDraftTriggerKinds),
    });
  }
  const included = readRecord(document.included, includedKeys);
  return Object.freeze({
    draft: readDraftView(document.draft),
    generatedAt: readTimestampText(document.generatedAt),
    included: Object.freeze({
      clientReviewEnabled: readBoolean(included.clientReviewEnabled),
      linkedinUrl: readNullableString(included.linkedinUrl),
      profileSnapshotAvailable: readBoolean(included.profileSnapshotAvailable),
      transcriptMessageCount: readInteger(included.transcriptMessageCount, 0),
    }),
    job,
    outcome: "loaded",
  });
}

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

const maximumInteger = 2_147_483_647;

export function createTriageDraftRepository(
  execute: TriageDraftQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage draft database unavailable."),
): TriageDraftRepository {
  return Object.freeze({
    async requestMessageDraft(command: RequestMessageDraftCommand) {
      try {
        const actor = readActor(command.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const conversationId = normalizeUuidInput(command.conversationId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        const previousDraftId =
          command.previousDraftId === null
            ? null
            : normalizeUuidInput(command.previousDraftId);
        const complaint = command.complaint;
        if (
          conversationId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !(triageMessageDraftKinds as readonly string[]).includes(
            command.draftKind,
          ) ||
          (command.previousDraftId !== null && previousDraftId === null) ||
          (previousDraftId === null) !== (complaint === null) ||
          (complaint !== null &&
            (complaint.structuredFeedback.draftKind !== command.draftKind ||
              !Array.isArray(complaint.structuredFeedback.complaints) ||
              (complaint.text !== null && typeof complaint.text !== "string") ||
              (complaint.structuredFeedback.wantedInstead !== null &&
                typeof complaint.structuredFeedback.wantedInstead !==
                  "string")))
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const chips =
          complaint === null
            ? null
            : JSON.stringify(complaint.structuredFeedback.complaints);
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            feedback_event_id as "feedbackEventId",
            outbox_event_id as "outboxEventId", was_replayed as "wasReplayed"
          from private.request_message_draft(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.draftKind}::pg_catalog.text,
            ${previousDraftId}::pg_catalog.uuid,
            ${chips}::pg_catalog.jsonb,
            ${complaint?.text ?? null}::pg_catalog.text,
            ${complaint?.structuredFeedback.wantedInstead ?? null}::pg_catalog.text
          )
        `;
        return mapRequest(rows, previousDraftId !== null);
      } catch {
        throw createError();
      }
    },

    async claimMessageDraft(command: Readonly<{ jobId: string }>) {
      try {
        const jobId = normalizeUuidInput(command.jobId);
        if (jobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            draft_kind as "draftKind", conversation_id as "conversationId",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema", input_json as "input",
            anti_patterns as "antiPatterns", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt"
          from private.claim_message_draft(${jobId}::pg_catalog.uuid)
        `;
        const result = mapClaim(rows);
        if (result.outcome === "claimed" && result.claim.jobId !== jobId) {
          fail();
        }
        return result;
      } catch {
        throw createError();
      }
    },

    async completeMessageDraft(command: CompleteMessageDraftCommand) {
      try {
        const cost = aiRunCostArguments(command.cost);
        const jobId = normalizeUuidInput(command.jobId);
        const aiRunId = normalizeUuidInput(command.aiRunId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          typeof command.text !== "string" ||
          command.text.trim() === "" ||
          [...command.text].length > maximumDraftTextLength ||
          !Array.isArray(command.unverifiedProperNouns) ||
          !command.unverifiedProperNouns.every(
            (noun) => typeof noun === "string",
          ) ||
          !isCount(command.inputTokenCount) ||
          command.inputTokenCount > maximumInteger ||
          !isCount(command.outputTokenCount) ||
          command.outputTokenCount > maximumInteger ||
          cost === null
        ) {
          return Object.freeze({ draftId: null, outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, draft_id as "draftId"
          from private.complete_message_draft(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.text}::pg_catalog.text,
            ${JSON.stringify(command.unverifiedProperNouns)}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },

    async failMessageDraft(command: FailMessageDraftCommand) {
      try {
        const jobId = normalizeUuidInput(command.jobId);
        const aiRunId = normalizeUuidInput(command.aiRunId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !(failureCodes as readonly string[]).includes(command.errorCode) ||
          typeof command.retryable !== "boolean"
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_message_draft(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool
          )
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, [
            "failed",
            "not_found",
            "recoverable",
            "replayed",
            "stale",
          ] as const),
        } satisfies FailMessageDraftPortResult);
      } catch {
        throw createError();
      }
    },

    async discardMessageDraft(command: DiscardMessageDraftCommand) {
      try {
        const actor = readActor(command.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const draftId = normalizeUuidInput(command.draftId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          draftId === null ||
          idempotencyKey === null ||
          correlationId === null
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, draft_id as "draftId", was_replayed as "wasReplayed"
          from private.discard_message_draft(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${draftId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        const row = readSingleRow(rows, ["draftId", "outcome", "wasReplayed"]);
        const outcome = readMember(row.outcome, discardMessageDraftOutcomes);
        readBoolean(row.wasReplayed);
        // Only a decided discard names its draft; a refusal wrote nothing.
        if (outcome === "discarded" || outcome === "already_discarded") {
          if (readUuid(row.draftId) !== draftId) fail();
        } else if (row.draftId !== null || row.wasReplayed !== false) {
          fail();
        }
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },

    async deadLetterMessageDraft(jobId: string) {
      try {
        const canonicalJobId = normalizeUuidInput(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, retry_at as "retryAt"
          from private.dead_letter_message_draft(
            ${canonicalJobId}::pg_catalog.uuid
          )
        `;
        return mapDeadLetter(rows);
      } catch {
        throw createError();
      }
    },

    async loadMessageDraftState(query: LoadMessageDraftStateQuery) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (
          !(triageMessageDraftKinds as readonly string[]).includes(
            query.draftKind,
          )
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const conversationId = normalizeUuidInput(query.conversationId);
        if (conversationId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select private.load_triage_message_draft_state(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${query.draftKind}::pg_catalog.text
          ) as result
        `;
        return mapDraftState(rows);
      } catch {
        throw createError();
      }
    },
  });
}
