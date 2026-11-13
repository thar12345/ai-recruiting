import {
  describeSourcingChatTurnFailure,
  readRecentTurnComponents,
  sourcingChatTurnProgressLabels,
} from "@provena/application";
import type {
  AdmitSourcingChatLookupCommand,
  AdmitSourcingChatLookupPortResult,
  ClaimSourcingChatTurnPortResult,
  CompleteSourcingChatTurnCommand,
  CompleteSourcingChatTurnPortResult,
  RecordSourcingChatTurnProgressCommand,
  RecordSourcingChatTurnProgressPortResult,
  RequestSourcingChatTurnCommand,
  RequestSourcingChatTurnPortResult,
  SourcingChatOptionQuestion,
  SourcingChatQuestion,
  SourcingChatRecentTurn,
  SourcingChatResolvedAnswer,
  SourcingChatTurnClaim,
  SourcingChatTurnEnvelopeCompletion,
  SourcingChatTurnEnvelopeStore,
  SourcingChatTurnFailureCode,
  SourcingChatTurnFailureDetail,
  SourcingChatTurnPort,
  SourcingChatTurnSourceLine,
  SourcingChatTurnThreadContext,
  StopSourcingChatTurnCommand,
  StopSourcingChatTurnPortResult,
} from "@provena/application";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type {
  ClaimSourcingChatTurnV2Result,
  SourcingChatTurnEnvelopeCompletion,
  SourcingChatTurnEnvelopeStore,
  SourcingChatTurnIntent,
  SourcingChatTurnThreadContext,
} from "@provena/application";

/**
 * Adapt the guarded chat-turn doors in `private` to the application port,
 * following `campaign-copy-draft-repository.ts`. The claim returns one row
 * per Brain source line; this adapter regroups them and refuses a result it
 * cannot verify.
 */

export type SourcingChatTurnQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const failureCodes: ReadonlySet<string> = new Set([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "sourcing_chat_output_invalid",
]);

const sourceKinds: ReadonlySet<string> = new Set([
  "company_brain",
  "role_brain",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== expected.length ||
      Object.keys(row)
        .sort()
        .some((key, index) => key !== expected[index])
    ) {
      return null;
    }
  }
  return value as Record<string, unknown>[];
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  if (value === null) return null;
  return readUuid(value) ?? undefined;
}

const reasoningEfforts: ReadonlySet<string> = new Set([
  "high",
  "low",
  "medium",
  "minimal",
]);

function readReasoningEffort(
  value: unknown,
): "high" | "low" | "medium" | "minimal" | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && reasoningEfforts.has(value)
    ? (value as "high" | "low" | "medium" | "minimal")
    : undefined;
}

function readTimestamp(value: unknown): Date | null | undefined {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    return undefined;
  }
  return value;
}

const requestKeys = [
  "aiRunId",
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "strategyId",
  "turnId",
  "wasReplayed",
] as const;

const requestRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "answers_invalid",
  "idempotency_conflict",
  "invalid_request",
  "prompt_unavailable",
  "question_turn_stale",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "strategy_empty",
  "strategy_not_checklist",
  "thread_archived",
  "thread_not_found",
  "thread_required",
  "turn_in_flight",
]);

function mapRequest(
  value: unknown,
  command: RequestSourcingChatTurnCommand,
): RequestSourcingChatTurnPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing chat turn request result.");
  }
  const row = rows[0]!;
  if (typeof row.outcome === "string" && requestRefusals.has(row.outcome)) {
    if (row.wasReplayed !== false) {
      throw new Error("Invalid sourcing chat turn request result.");
    }
    return Object.freeze({
      outcome: row.outcome as Exclude<
        RequestSourcingChatTurnPortResult["outcome"],
        "created" | "replayed"
      >,
    });
  }

  const turnId = readUuid(row.turnId);
  const jobId = readUuid(row.jobId);
  const aiRunId = readUuid(row.aiRunId);
  const outboxEventId = readUuid(row.outboxEventId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const strategyId = readUuid(row.strategyId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    turnId === null ||
    jobId === null ||
    aiRunId === null ||
    outboxEventId === null ||
    roleId === null ||
    companyId === null ||
    strategyId === null ||
    roleId !== command.roleId.toLowerCase() ||
    strategyId !== command.strategyId.toLowerCase() ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid sourcing chat turn request result.");
  }
  return Object.freeze({
    aiRunId,
    companyId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    strategyId,
    turnId,
    wasReplayed: row.wasReplayed,
  });
}

const stopKeys = ["memberMessage", "outcome", "strategyId", "turnId"] as const;

const stopRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "already_settled",
  "invalid_request",
  "role_locked",
  "role_not_found",
  "thread_not_found",
  "turn_not_found",
]);

function mapStop(
  value: unknown,
  command: StopSourcingChatTurnCommand,
): StopSourcingChatTurnPortResult {
  const rows = exactRows(value, stopKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing chat turn stop result.");
  }
  const row = rows[0]!;
  if (typeof row.outcome === "string" && stopRefusals.has(row.outcome)) {
    if (row.memberMessage !== null) {
      throw new Error("Invalid sourcing chat turn stop result.");
    }
    return Object.freeze({
      outcome: row.outcome as Exclude<
        StopSourcingChatTurnPortResult["outcome"],
        "already_stopped" | "stopped"
      >,
    });
  }

  const turnId = readUuid(row.turnId);
  const strategyId = readUuid(row.strategyId);
  if (
    (row.outcome !== "stopped" && row.outcome !== "already_stopped") ||
    turnId === null ||
    strategyId === null ||
    turnId !== command.turnId.toLowerCase() ||
    strategyId !== command.strategyId.toLowerCase() ||
    (row.memberMessage !== null && typeof row.memberMessage !== "string")
  ) {
    throw new Error("Invalid sourcing chat turn stop result.");
  }
  return Object.freeze({
    memberMessage: row.memberMessage,
    outcome: row.outcome,
    turnId,
  });
}

const claimKeys = [
  "aiRunId",
  "answersJson",
  "baseEstimate",
  "baseSpec",
  "baseVersionEstimated",
  "baseVersionId",
  "claimToken",
  "companyId",
  "companyName",
  "jobId",
  "leaseExpiresAt",
  "memberMessage",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
  "reasoningEffort",
  "recentTurnsJson",
  "roleId",
  "roleTitle",
  "schemaVersion",
  "sourceKind",
  "sourceOrdinal",
  "sourceSection",
  "sourceText",
  "strategyId",
  "turnId",
  "turnKind",
] as const;

/**
 * The stored resolved-answer shape -- `{questionId, prompt, optionId, label}`
 * for a chosen option, with `text` set instead (and no option or label) for a
 * free-text answer (PRO-484). Answers stored before free text existed carry no
 * `text` key. Read locally rather than through the shared schema, following
 * `mapClaim`'s own convention of hand-rolled runtime checks over this file's
 * raw jsonb rather than importing zod for one shape.
 */
function readResolvedAnswers(
  value: unknown,
): readonly SourcingChatResolvedAnswer[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) {
    throw new Error("Invalid sourcing chat turn claim result.");
  }
  return Object.freeze(
    value.map((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.questionId !== "string" ||
        typeof entry.prompt !== "string"
      ) {
        throw new Error("Invalid sourcing chat turn claim result.");
      }
      const optionId = entry.optionId ?? null;
      const label = entry.label ?? null;
      const text = entry.text ?? null;
      const chosen = typeof optionId === "string" && typeof label === "string";
      const typed = typeof text === "string";
      if (
        chosen === typed ||
        (!chosen && (optionId !== null || label !== null)) ||
        (!typed && text !== null)
      ) {
        throw new Error("Invalid sourcing chat turn claim result.");
      }
      return Object.freeze({
        label: chosen ? label : null,
        optionId: chosen ? optionId : null,
        prompt: entry.prompt,
        questionId: entry.questionId,
        text: typed ? text : null,
      });
    }),
  );
}

/**
 * The stored question-bundle shape, mirroring `sourcingChatQuestionSchema` and
 * the search-provider `sourcingChatOptionQuestionSchema` structurally without
 * importing either, following `readResolvedAnswers`'s own hand-rolled-check
 * precedent in this file. A question stored before free text existed has a
 * default and no `allowFreeText`; a search-provider question may have no
 * default and says whether the Member may answer in their own words.
 */
function readQuestions(
  value: unknown,
): readonly (SourcingChatOptionQuestion | SourcingChatQuestion)[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) {
    throw new Error("Invalid sourcing chat turn claim result.");
  }
  return Object.freeze(
    value.map((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.prompt !== "string" ||
        (entry.defaultOptionId !== null &&
          typeof entry.defaultOptionId !== "string") ||
        (entry.allowFreeText !== undefined &&
          typeof entry.allowFreeText !== "boolean") ||
        !Array.isArray(entry.options)
      ) {
        throw new Error("Invalid sourcing chat turn claim result.");
      }
      const options = entry.options.map((option) => {
        if (
          !isRecord(option) ||
          typeof option.id !== "string" ||
          typeof option.label !== "string"
        ) {
          throw new Error("Invalid sourcing chat turn claim result.");
        }
        return { id: option.id, label: option.label };
      });
      if (entry.allowFreeText === undefined) {
        if (typeof entry.defaultOptionId !== "string") {
          throw new Error("Invalid sourcing chat turn claim result.");
        }
        return {
          defaultOptionId: entry.defaultOptionId,
          id: entry.id,
          options,
          prompt: entry.prompt,
        };
      }
      return {
        allowFreeText: entry.allowFreeText,
        defaultOptionId: entry.defaultOptionId,
        id: entry.id,
        options,
        prompt: entry.prompt,
      };
    }),
  );
}

function readRecentTurns(value: unknown): readonly SourcingChatRecentTurn[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid sourcing chat turn claim result.");
  }
  return Object.freeze(
    value.map((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.memberMessage !== "string" ||
        typeof entry.agentReply !== "string"
      ) {
        throw new Error("Invalid sourcing chat turn claim result.");
      }
      const components = readRecentTurnComponents(entry.components);
      return Object.freeze({
        agentReply: entry.agentReply,
        answers: readResolvedAnswers(entry.answers ?? null),
        ...(components === null ? {} : { components }),
        memberMessage: entry.memberMessage,
        questions: readQuestions(entry.questions),
      });
    }),
  );
}

/** Whether the claim's envelope version is one its turn can have: an analysis
 * answers in its own envelope (1); a message in the search-provider envelope (6)
 * or, for a turn requested under the earlier prompt and still pinned to it, the
 * previous message envelope (5). The claim reports the version of the turn's
 * pinned prompt, so a turn pinned to v23 stays answerable after v24 activates. */
function isEnvelopeVersionOf(turnKind: unknown, schemaVersion: unknown) {
  return turnKind === "analysis"
    ? schemaVersion === 1
    : schemaVersion === 5 || schemaVersion === 6;
}

function mapClaim(value: unknown): ClaimSourcingChatTurnPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null) {
    throw new Error("Invalid sourcing chat turn claim result.");
  }
  const first = rows[0]!;
  if (
    first.outcome === "already_completed" ||
    first.outcome === "not_found" ||
    first.outcome === "stale"
  ) {
    if (rows.length !== 1 || first.leaseExpiresAt !== null) {
      throw new Error("Invalid sourcing chat turn claim result.");
    }
    return Object.freeze({ outcome: first.outcome });
  }
  if (first.outcome === "busy") {
    const leaseExpiresAt = readTimestamp(first.leaseExpiresAt);
    if (rows.length !== 1 || !(leaseExpiresAt instanceof Date)) {
      throw new Error("Invalid sourcing chat turn claim result.");
    }
    return Object.freeze({
      outcome: "busy" as const,
      retryAt: leaseExpiresAt.toISOString(),
    });
  }
  if (first.outcome !== "claimed") {
    throw new Error("Invalid sourcing chat turn claim result.");
  }

  const jobId = readUuid(first.jobId);
  const turnId = readUuid(first.turnId);
  const aiRunId = readUuid(first.aiRunId);
  const claimToken = readUuid(first.claimToken);
  const roleId = readUuid(first.roleId);
  const companyId = readUuid(first.companyId);
  const promptVersionId = readUuid(first.promptVersionId);
  const strategyId = readNullableUuid(first.strategyId);
  const baseVersionId = readNullableUuid(first.baseVersionId);
  const reasoningEffort = readReasoningEffort(first.reasoningEffort);
  if (
    jobId === null ||
    turnId === null ||
    aiRunId === null ||
    claimToken === null ||
    roleId === null ||
    companyId === null ||
    promptVersionId === null ||
    strategyId === undefined ||
    baseVersionId === undefined ||
    reasoningEffort === undefined ||
    typeof first.memberMessage !== "string" ||
    first.memberMessage === "" ||
    typeof first.model !== "string" ||
    first.model === "" ||
    typeof first.promptTemplate !== "string" ||
    first.promptTemplate === "" ||
    !isRecord(first.outputSchema) ||
    !isEnvelopeVersionOf(first.turnKind, first.schemaVersion) ||
    typeof first.roleTitle !== "string" ||
    typeof first.companyName !== "string" ||
    typeof first.baseVersionEstimated !== "boolean" ||
    (first.turnKind !== "message" && first.turnKind !== "analysis") ||
    (first.baseEstimate !== null && !isRecord(first.baseEstimate))
  ) {
    throw new Error("Invalid sourcing chat turn claim result.");
  }

  const answers = readResolvedAnswers(first.answersJson ?? null);
  const recentTurns = readRecentTurns(first.recentTurnsJson);

  const sources: SourcingChatTurnSourceLine[] = [];
  for (const row of rows) {
    if (
      row.outcome !== "claimed" ||
      row.jobId !== first.jobId ||
      row.turnId !== first.turnId ||
      row.aiRunId !== first.aiRunId ||
      row.claimToken !== first.claimToken ||
      row.roleId !== first.roleId ||
      row.companyId !== first.companyId ||
      row.promptVersionId !== first.promptVersionId ||
      row.model !== first.model ||
      row.promptTemplate !== first.promptTemplate ||
      row.memberMessage !== first.memberMessage ||
      row.turnKind !== first.turnKind ||
      row.reasoningEffort !== first.reasoningEffort ||
      row.schemaVersion !== first.schemaVersion
    ) {
      throw new Error("Invalid sourcing chat turn claim result.");
    }
    // A Role with no Brain items claims with a single all-null source row.
    if (row.sourceKind === null && row.sourceText === null) continue;
    if (
      typeof row.sourceKind !== "string" ||
      !sourceKinds.has(row.sourceKind) ||
      !Number.isSafeInteger(row.sourceOrdinal) ||
      typeof row.sourceSection !== "string" ||
      typeof row.sourceText !== "string"
    ) {
      throw new Error("Invalid sourcing chat turn claim result.");
    }
    sources.push(
      Object.freeze({
        kind: row.sourceKind as SourcingChatTurnSourceLine["kind"],
        ordinal: row.sourceOrdinal as number,
        section: row.sourceSection,
        text: row.sourceText,
      }),
    );
  }

  const claim: SourcingChatTurnClaim = Object.freeze({
    aiRunId,
    answers,
    baseEstimate: first.baseEstimate,
    baseSpec: first.baseSpec,
    baseVersionEstimated: first.baseVersionEstimated,
    baseVersionId,
    claimToken,
    companyId,
    companyName: first.companyName,
    jobId,
    kind: first.turnKind,
    memberMessage: first.memberMessage,
    model: first.model,
    outputSchema: first.outputSchema,
    promptTemplate: first.promptTemplate,
    promptVersionId,
    reasoningEffort,
    recentTurns,
    roleId,
    roleTitle: first.roleTitle,
    schemaVersion: first.schemaVersion as number,
    sources: Object.freeze(sources),
    strategyId,
    turnId,
  });
  return Object.freeze({ claim, outcome: "claimed" });
}

const completeKeys = [
  "outcome",
  "resultVersionId",
  "strategyId",
  "turnId",
  "versionNumber",
] as const;

const completeOutcomes: ReadonlySet<string> = new Set([
  "completed",
  "not_found",
  "recoverable",
  "replayed",
  "stale",
  "unchanged",
]);

function mapComplete(value: unknown): CompleteSourcingChatTurnPortResult {
  const rows = exactRows(value, completeKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing chat turn completion result.");
  }
  const row = rows[0]!;
  if (typeof row.outcome !== "string" || !completeOutcomes.has(row.outcome)) {
    throw new Error("Invalid sourcing chat turn completion result.");
  }
  const turnId = readNullableUuid(row.turnId);
  const strategyId = readNullableUuid(row.strategyId);
  const resultVersionId = readNullableUuid(row.resultVersionId);
  if (
    turnId === undefined ||
    strategyId === undefined ||
    resultVersionId === undefined ||
    (row.versionNumber !== null && !Number.isSafeInteger(row.versionNumber))
  ) {
    throw new Error("Invalid sourcing chat turn completion result.");
  }
  return Object.freeze({
    outcome: row.outcome as CompleteSourcingChatTurnPortResult["outcome"],
    resultVersionId,
    strategyId,
    ...(turnId === null ? {} : { turnId }),
    versionNumber: row.versionNumber as number | null,
  });
}

function mapOutcomeOnly(value: unknown, accepted: readonly string[]): string {
  const rows = exactRows(value, ["outcome"]);
  if (
    rows === null ||
    rows.length !== 1 ||
    typeof rows[0]!.outcome !== "string" ||
    !accepted.includes(rows[0]!.outcome)
  ) {
    throw new Error("Invalid sourcing chat turn result.");
  }
  return rows[0]!.outcome as string;
}

const lookupAdmissionOutcomes: ReadonlySet<string> = new Set([
  "admitted",
  "not_found",
  "stale",
  "waiting",
]);

/** Every label a worker may write; `queued` is the request's own. */
const progressLabels: ReadonlySet<string> = new Set(
  sourcingChatTurnProgressLabels.filter((label) => label !== "queued"),
);

const progressWriteOutcomes: ReadonlySet<string> = new Set([
  "not_found",
  "recorded",
  "stale",
]);

export function createSourcingChatTurnRepository(
  execute: SourcingChatTurnQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing chat turn database unavailable."),
): SourcingChatTurnPort {
  return Object.freeze({
    async admitSourcingChatLookup(
      command: AdmitSourcingChatLookupCommand,
    ): Promise<AdmitSourcingChatLookupPortResult> {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          (command.endpoint !== "autocomplete" &&
            command.endpoint !== "identify" &&
            command.endpoint !== "search")
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, next_eligible_at as "nextEligibleAt"
          from private.admit_sourcing_chat_lookup(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.endpoint}::pg_catalog.text
          )
        `;
        const parsed = exactRows(rows, ["nextEligibleAt", "outcome"]);
        if (
          parsed === null ||
          parsed.length !== 1 ||
          typeof parsed[0]!.outcome !== "string" ||
          !lookupAdmissionOutcomes.has(parsed[0]!.outcome)
        ) {
          throw new Error("Invalid sourcing chat lookup admission result.");
        }
        return Object.freeze({
          outcome: parsed[0]!
            .outcome as AdmitSourcingChatLookupPortResult["outcome"],
        });
      } catch {
        throw createError();
      }
    },
    async recordSourcingChatTurnProgress(
      command: RecordSourcingChatTurnProgressCommand,
    ): Promise<RecordSourcingChatTurnProgressPortResult> {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          !progressLabels.has(command.progressLabel) ||
          !Number.isSafeInteger(command.toolCallCount) ||
          command.toolCallCount < 0 ||
          !Number.isSafeInteger(command.creditsUsedMilli) ||
          command.creditsUsedMilli < 0
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.record_sourcing_chat_turn_progress(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.progressLabel}::pg_catalog.text,
            ${command.progressDetail}::pg_catalog.text,
            ${command.toolCallCount}::pg_catalog.int4,
            ${command.creditsUsedMilli}::pg_catalog.int4
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            ...progressWriteOutcomes,
          ]) as RecordSourcingChatTurnProgressPortResult["outcome"],
        });
      } catch {
        throw createError();
      }
    },
    async requestSourcingChatTurn(command: RequestSourcingChatTurnCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.correlationId,
          command.strategyId,
        ].map(normalizeUuid);
        const questionTurnId =
          command.questionTurnId === undefined ||
          command.questionTurnId === null
            ? null
            : normalizeUuid(command.questionTurnId);
        const answers = command.answers ?? null;
        const kind = command.kind ?? "message";
        if (
          identifiers.some((value) => value === null) ||
          (kind !== "message" && kind !== "analysis") ||
          (kind === "analysis" &&
            (questionTurnId !== null ||
              answers !== null ||
              command.message.trim() !== "")) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > 200 ||
          command.message.length > 4000 ||
          (command.questionTurnId !== undefined &&
            command.questionTurnId !== null &&
            questionTurnId === null) ||
          (questionTurnId === null) !== (answers === null) ||
          (answers !== null && (answers.length < 1 || answers.length > 3)) ||
          (kind === "message" &&
            questionTurnId === null &&
            command.message.trim() === "")
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, turn_id as "turnId", job_id as "jobId",
            ai_run_id as "aiRunId", outbox_event_id as "outboxEventId",
            strategy_id as "strategyId", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed"
          from private.request_sourcing_chat_turn(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${command.message}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.text,
            ${identifiers[3]}::pg_catalog.uuid,
            ${questionTurnId}::pg_catalog.uuid,
            ${answers === null ? null : JSON.stringify(answers)}::pg_catalog.jsonb,
            ${identifiers[4]}::pg_catalog.uuid,
            ${kind}::pg_catalog.text
          )
        `;
        return mapRequest(rows, command);
      } catch {
        throw createError();
      }
    },
    async stopSourcingChatTurn(command: StopSourcingChatTurnCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.strategyId,
          command.turnId,
          command.correlationId,
        ].map(normalizeUuid);
        if (identifiers.some((value) => value === null)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, turn_id as "turnId", strategy_id as "strategyId",
            member_message as "memberMessage"
          from private.stop_sourcing_chat_turn(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${identifiers[4]}::pg_catalog.uuid,
            ${identifiers[5]}::pg_catalog.uuid
          )
        `;
        return mapStop(rows, command);
      } catch {
        throw createError();
      }
    },
    async claimSourcingChatTurn(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", turn_id as "turnId",
            ai_run_id as "aiRunId", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt", role_id as "roleId",
            company_id as "companyId", strategy_id as "strategyId",
            member_message as "memberMessage",
            base_version_id as "baseVersionId", base_spec as "baseSpec",
            role_title as "roleTitle", company_name as "companyName",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema",
            reasoning_effort as "reasoningEffort",
            schema_version as "schemaVersion",
            recent_turns_json as "recentTurnsJson",
            answers_json as "answersJson",
            base_version_estimated as "baseVersionEstimated",
            base_estimate_json as "baseEstimate", turn_kind as "turnKind",
            source_kind as "sourceKind", source_ordinal as "sourceOrdinal",
            source_section as "sourceSection", source_text as "sourceText"
          from private.claim_sourcing_chat_turn(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async completeSourcingChatTurn(command: CompleteSourcingChatTurnCommand) {
      try {
        const cost = aiRunCostArguments(command.aiCost);
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          cost === null
        ) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, turn_id as "turnId", strategy_id as "strategyId",
            result_version_id as "resultVersionId",
            version_number as "versionNumber"
          from private.complete_sourcing_chat_turn(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.spec === null ? null : JSON.stringify(command.spec)}::pg_catalog.jsonb,
            ${command.agentReply}::pg_catalog.text,
            ${command.filtersDisplayText}::pg_catalog.text,
            ${command.criteriaDisplayText}::pg_catalog.text,
            ${JSON.stringify([...command.assumptions])}::pg_catalog.jsonb,
            ${JSON.stringify(command.output)}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text,
            ${command.preview === null ? null : JSON.stringify(command.preview)}::pg_catalog.jsonb,
            ${JSON.stringify(command.webSources)}::pg_catalog.jsonb,
            ${command.questions === null ? null : JSON.stringify(command.questions)}::pg_catalog.jsonb,
            ${command.estimate === null ? null : JSON.stringify(command.estimate)}::pg_catalog.jsonb,
            ${command.analysis === null ? null : JSON.stringify(command.analysis)}::pg_catalog.jsonb,
            null::pg_catalog.text, null::pg_catalog.int4, null::pg_catalog.jsonb,
            null::pg_catalog.text, null::pg_catalog.jsonb, 0::pg_catalog.int8
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async failSourcingChatTurn(
      command: Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: SourcingChatTurnFailureCode;
        errorDetail: SourcingChatTurnFailureDetail | null;
        jobId: string;
        output: unknown;
        retryable: boolean;
      }>,
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !failureCodes.has(command.errorCode)
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const errorDetailText =
          command.errorDetail === null
            ? null
            : describeSourcingChatTurnFailure(command.errorDetail);
        const rows = await execute`
          select outcome from private.fail_sourcing_chat_turn(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.errorCode satisfies SourcingChatTurnFailureCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool,
            ${errorDetailText}::pg_catalog.text,
            ${command.output === null ? null : JSON.stringify(command.output)}::pg_catalog.jsonb
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            "failed",
            "not_found",
            "recoverable",
            "replayed",
            "stale",
          ]) as "failed" | "not_found" | "recoverable" | "replayed" | "stale",
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterSourcingChatTurn(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_sourcing_chat_turn(${canonicalJobId}::pg_catalog.uuid)
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error("Invalid sourcing chat turn dead-letter result.");
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error("Invalid sourcing chat turn dead-letter result.");
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.leaseExpiresAt !== null ||
          !["dead_lettered", "not_found", "replayed"].includes(
            row.outcome as string,
          )
        ) {
          throw new Error("Invalid sourcing chat turn dead-letter result.");
        }
        return Object.freeze({
          outcome: row.outcome as "dead_lettered" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
  });
}

const claimV2ExtraKeys = [
  "jobDescriptionText",
  "locked",
  "newestRunSource",
  "promptText",
  "queryPlan",
] as const;

const newestRunSources: ReadonlySet<unknown> = new Set([
  "crust_search",
  "exa_search",
]);

function mapThreadContext(
  row: Record<string, unknown>,
): SourcingChatTurnThreadContext {
  if (
    (row.jobDescriptionText !== null &&
      typeof row.jobDescriptionText !== "string") ||
    typeof row.locked !== "boolean" ||
    (row.newestRunSource !== null &&
      !newestRunSources.has(row.newestRunSource)) ||
    (row.promptText !== null && typeof row.promptText !== "string") ||
    (row.queryPlan !== null && !isRecord(row.queryPlan))
  ) {
    throw new Error("Invalid sourcing chat turn thread context.");
  }
  return Object.freeze({
    jobDescriptionText: row.jobDescriptionText,
    locked: row.locked,
    newestRunSource: row.newestRunSource as
      "crust_search" | "exa_search" | null,
    promptText: row.promptText,
    queryPlan: row.queryPlan,
  });
}

/** The most one company lookup can add to a turn's spend: the spend door's own
 * bound, ten dollars in micro-USD. */
const maximumSpendMicroUsd = 10_000_000;

export function createSourcingChatTurnEnvelopeRepository(
  execute: SourcingChatTurnQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing chat turn database unavailable."),
): SourcingChatTurnEnvelopeStore {
  return Object.freeze({
    async claimSourcingChatTurnV2(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({
            claim: Object.freeze({ outcome: "not_found" as const }),
            thread: null,
          });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", turn_id as "turnId",
            ai_run_id as "aiRunId", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt", role_id as "roleId",
            company_id as "companyId", strategy_id as "strategyId",
            member_message as "memberMessage",
            base_version_id as "baseVersionId", base_spec as "baseSpec",
            role_title as "roleTitle", company_name as "companyName",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema",
            reasoning_effort as "reasoningEffort",
            schema_version as "schemaVersion",
            recent_turns_json as "recentTurnsJson",
            answers_json as "answersJson",
            base_version_estimated as "baseVersionEstimated",
            base_estimate_json as "baseEstimate", turn_kind as "turnKind",
            source_kind as "sourceKind", source_ordinal as "sourceOrdinal",
            source_section as "sourceSection", source_text as "sourceText",
            job_description_text as "jobDescriptionText",
            prompt_text as "promptText", query_plan_json as "queryPlan",
            locked, newest_run_source as "newestRunSource"
          from private.claim_sourcing_chat_turn_v2(${canonicalJobId}::pg_catalog.uuid)
        `;
        const withExtras = exactRows(rows, [...claimKeys, ...claimV2ExtraKeys]);
        if (withExtras === null) {
          throw new Error("Invalid sourcing chat turn claim result.");
        }
        const claimRows = withExtras.map((row) => {
          const rest: Record<string, unknown> = { ...row };
          for (const key of claimV2ExtraKeys) delete rest[key];
          return rest;
        });
        const claim = mapClaim(claimRows);
        if (claim.outcome !== "claimed") {
          return Object.freeze({ claim, thread: null });
        }
        // Every row of one claim carries the same thread context.
        const first = withExtras[0]!;
        const thread = mapThreadContext(first);
        for (const row of withExtras) {
          if (
            row.jobDescriptionText !== first.jobDescriptionText ||
            row.promptText !== first.promptText ||
            row.locked !== first.locked ||
            row.newestRunSource !== first.newestRunSource
          ) {
            throw new Error("Invalid sourcing chat turn thread context.");
          }
        }
        return Object.freeze({ claim, thread });
      } catch {
        throw createError();
      }
    },

    async completeSourcingChatTurnEnvelope(
      command: SourcingChatTurnEnvelopeCompletion,
    ) {
      try {
        const cost = aiRunCostArguments(command.aiCost);
        const jobId = normalizeUuid(command.jobId);
        const aiRunId = normalizeUuid(command.aiRunId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          cost === null ||
          !Number.isSafeInteger(command.costMicroUsd) ||
          command.costMicroUsd < 0 ||
          (command.envelopeVersion !== null &&
            (!Number.isSafeInteger(command.envelopeVersion) ||
              command.envelopeVersion < 1))
        ) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, turn_id as "turnId", strategy_id as "strategyId",
            result_version_id as "resultVersionId",
            version_number as "versionNumber"
          from private.complete_sourcing_chat_turn(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.spec === null ? null : JSON.stringify(command.spec)}::pg_catalog.jsonb,
            ${command.agentReply}::pg_catalog.text,
            ${command.filtersDisplayText}::pg_catalog.text,
            ${command.criteriaDisplayText}::pg_catalog.text,
            ${JSON.stringify([...command.assumptions])}::pg_catalog.jsonb,
            ${JSON.stringify(command.output)}::pg_catalog.jsonb,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text,
            ${command.preview === null ? null : JSON.stringify(command.preview)}::pg_catalog.jsonb,
            ${JSON.stringify(command.webSources)}::pg_catalog.jsonb,
            ${command.questions === null ? null : JSON.stringify(command.questions)}::pg_catalog.jsonb,
            ${command.estimate === null ? null : JSON.stringify(command.estimate)}::pg_catalog.jsonb,
            ${command.analysis === null ? null : JSON.stringify(command.analysis)}::pg_catalog.jsonb,
            ${command.turnIntent}::pg_catalog.text,
            ${command.envelopeVersion}::pg_catalog.int4,
            ${command.components === null ? null : JSON.stringify(command.components)}::pg_catalog.jsonb,
            ${command.promptText}::pg_catalog.text,
            ${command.queryPlan === null || command.queryPlan === undefined ? null : JSON.stringify(command.queryPlan)}::pg_catalog.jsonb,
            ${command.costMicroUsd}::pg_catalog.int8
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },

    async recordSourcingChatTurnSpend(
      command: Parameters<
        SourcingChatTurnEnvelopeStore["recordSourcingChatTurnSpend"]
      >[0],
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        if (
          jobId === null ||
          !Number.isSafeInteger(command.costMicroUsd) ||
          command.costMicroUsd < 0 ||
          command.costMicroUsd > maximumSpendMicroUsd
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.record_sourcing_chat_turn_spend(
            ${jobId}::pg_catalog.uuid, ${command.costMicroUsd}::pg_catalog.int8
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, ["not_found", "recorded"]) as
            "not_found" | "recorded",
        });
      } catch {
        throw createError();
      }
    },

    async recordSourcingSystemTurn(
      command: Parameters<
        SourcingChatTurnEnvelopeStore["recordSourcingSystemTurn"]
      >[0],
    ) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const runId = normalizeUuid(command.runId);
        if (jobId === null || claimToken === null || runId === null) {
          return null;
        }
        const rows = await execute`
          select private.record_sourcing_system_turn(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${runId}::pg_catalog.uuid,
            ${JSON.stringify(command.components)}::pg_catalog.jsonb
          ) as "turnId"
        `;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sourcing system turn result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          Object.keys(row).length !== 1 ||
          !("turnId" in row)
        ) {
          throw new Error("Invalid sourcing system turn result.");
        }
        if (row.turnId === null) return null;
        const turnId = readUuid(row.turnId);
        if (turnId === null) {
          throw new Error("Invalid sourcing system turn result.");
        }
        return turnId;
      } catch {
        throw createError();
      }
    },
  });
}
