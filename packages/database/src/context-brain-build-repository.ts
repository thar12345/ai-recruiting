import type {
  BeginContextBrainCompositionPortResult,
  ClaimContextBrainBuildPortResult,
  ContextBrainBuildFact,
  ContextBrainBuildPort,
  ContextBrainBuildRun,
  ContextBrainBuildSegment,
  ContextBrainBuildWebItem,
  DeadLetterContextBrainBuildPortResult,
  QueueContextBrainBuildForTriggerPortResult,
  QueueDueContextBrainBuildsResult,
  RequestContextBrainBuildResult,
  RoleContextBrainBuildFact,
  SettleContextBrainBuildCommand,
  SettleContextBrainBuildPortResult,
} from "@provena/application";
import {
  contextBrainBuildErrorCodes,
  contextBrainBuildStatuses,
  contextBrainCompanySections,
  contextBrainCompositionPaths,
  contextBrainRoleSections,
} from "@provena/domain";

import { readContextBrainVersionDocument } from "./context-brain-repository.ts";
import {
  fail,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const triggerBareOutcomes = [
  "company_archived",
  "role_archived",
  "not_found",
  "invalid_request",
] as const;
const claimBareOutcomes = ["not_found", "invalid_request"] as const;
const beginBareOutcomes = ["stale", "not_found", "invalid_request"] as const;
const settleBareOutcomes = [
  "superseded",
  "retry",
  "stale",
  "not_found",
  "invalid_request",
] as const;
const deadLetterBareOutcomes = ["not_eligible", "invalid_request"] as const;
const requestBareOutcomes = [
  "not_found",
  "company_archived",
  "role_archived",
  "invalid_request",
  "actor_forbidden",
] as const;
const subjects = ["organisation", "leadership"] as const;
const dayPattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;

/** Generous bounds: they keep a drifted answer from allocating without limit, and refuse nothing real. */
const factsMaximum = 100_000;
const quotesMaximum = 5;
const webItemsMaximum = 10_000;
const sourcesMaximum = 100;
const segmentsMaximum = 200_000;
const sellingPointsMaximum = 225;
const runsMaximum = 9;
const countMaximum = 1_000_000;

function outcomeOf(value: unknown): unknown {
  if (!isRecord(value) || !("outcome" in value)) fail();
  return value.outcome;
}

function bareOutcome<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, allowed),
  };
}

function array(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function identifier(value: unknown): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

function nullableIdentifier(value: unknown): string | null {
  return value === null ? null : identifier(value);
}

function runId(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 255 ||
    value.trim() !== value
  )
    fail();
  return value;
}

function nonNegative(value: unknown): number {
  return readInteger(value, 0, countMaximum);
}

function readDay(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !dayPattern.test(value)) fail();
  return value;
}

function triggerResult(
  value: unknown,
): QueueContextBrainBuildForTriggerPortResult {
  const outcome = outcomeOf(value);
  if (
    outcome === "queued" ||
    outcome === "coalesced" ||
    outcome === "already_settled"
  ) {
    const row = readRecord(value, ["outcome", "buildId"]);
    return { outcome, buildId: readUuid(row.buildId) };
  }
  return bareOutcome(value, triggerBareOutcomes);
}

function claimResult(value: unknown): ClaimContextBrainBuildPortResult {
  const outcome = outcomeOf(value);
  if (
    outcome === "claimed" ||
    outcome === "company_unavailable" ||
    outcome === "role_unavailable"
  ) {
    const row = readRecord(value, ["outcome", "buildId"]);
    return { outcome, buildId: readUuid(row.buildId) };
  }
  if (outcome === "busy" || outcome === "waiting") {
    const row = readRecord(value, ["outcome", "retryAt"]);
    return { outcome, retryAt: readTimestampText(row.retryAt) };
  }
  if (outcome === "already_settled") {
    const row = readRecord(value, ["outcome", "buildId", "status"]);
    return {
      outcome,
      buildId: readUuid(row.buildId),
      status: readMember(row.status, contextBrainBuildStatuses),
    };
  }
  return bareOutcome(value, claimBareOutcomes);
}

function readFact(
  value: unknown,
  sections: readonly string[] = contextBrainCompanySections,
): ContextBrainBuildFact {
  const row = readRecord(value, [
    "id",
    "sectionKey",
    "subject",
    "statement",
    "itemId",
    "itemKind",
    "sourceGroup",
    "datedOn",
    "quotes",
  ]);
  return {
    id: readUuid(row.id),
    sectionKey: readMember(
      row.sectionKey,
      sections,
    ) as ContextBrainBuildFact["sectionKey"],
    subject: readMember(row.subject, subjects),
    statement: readNonEmptyString(row.statement),
    itemId: readUuid(row.itemId),
    itemKind: readNonEmptyString(row.itemKind),
    sourceGroup: readNonEmptyString(row.sourceGroup),
    datedOn: readDay(row.datedOn),
    quotes: array(row.quotes, quotesMaximum).map((entry) => {
      const quote = readRecord(entry, ["segmentPosition", "quote"]);
      return {
        segmentPosition: readInteger(quote.segmentPosition, 1, countMaximum),
        quote: readNonEmptyString(quote.quote),
      };
    }),
  };
}

function readRoleFact(value: unknown): RoleContextBrainBuildFact {
  const fact = readFact(value, contextBrainRoleSections);
  return {
    ...fact,
    sectionKey: fact.sectionKey as RoleContextBrainBuildFact["sectionKey"],
  };
}

function readWebItem(value: unknown): ContextBrainBuildWebItem {
  const row = readRecord(value, [
    "id",
    "sectionKey",
    "text",
    "publishedOn",
    "sources",
  ]);
  return {
    id: readUuid(row.id),
    sectionKey: readMember(row.sectionKey, contextBrainCompanySections),
    text: readNonEmptyString(row.text),
    publishedOn: readDay(row.publishedOn),
    sources: array(row.sources, sourcesMaximum).map((entry) => {
      const source = readRecord(entry, ["url", "title", "publisher"]);
      return {
        url: readNonEmptyString(source.url),
        title: readString(source.title),
        publisher: readNullableString(source.publisher),
      };
    }),
  };
}

function readSegment(value: unknown): ContextBrainBuildSegment {
  const row = readRecord(value, ["contextItemId", "segmentPosition", "text"]);
  return {
    contextItemId: readUuid(row.contextItemId),
    segmentPosition: readInteger(row.segmentPosition, 1, countMaximum),
    text: readNullableString(row.text),
  };
}

function readBegunPrompt(value: unknown) {
  if (!isRecord(value)) fail();
  const prompt = readRecord(value, [
    "versionId",
    "model",
    "reasoningEffort",
    "template",
    "outputSchema",
  ]);
  if (!isRecord(prompt.outputSchema)) fail();
  return {
    versionId: readUuid(prompt.versionId),
    model: readNonEmptyString(prompt.model),
    reasoningEffort: readNullableString(prompt.reasoningEffort),
    template: readNonEmptyString(prompt.template),
    outputSchema: prompt.outputSchema,
  };
}

function readBegunRuns(value: unknown, sections: readonly string[]) {
  const runs = array(value, runsMaximum).map((entry) => {
    const run = readRecord(entry, ["aiRunId", "sectionKey"]);
    return {
      aiRunId: readUuid(run.aiRunId),
      sectionKey: readNullableMember(
        run.sectionKey,
        sections,
      ) as ContextBrainBuildRun["sectionKey"],
    };
  });
  if (runs.length < 1) fail();
  return runs;
}

function readPreviousVersion(value: unknown) {
  return value === null ? null : readContextBrainVersionDocument(value);
}

function beginResult(value: unknown): BeginContextBrainCompositionPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "begun" && isRecord(value) && "scope" in value) {
    // A Role build's answer names its scope and holds the selling points instead of web items; a
    // Company build's answer has neither key, so each shape is read exactly.
    const row = readRecord(value, [
      "outcome",
      "scope",
      "lockVersion",
      "path",
      "runs",
      "prompt",
      "facts",
      "sellingPoints",
      "previousVersion",
      "segments",
    ]);
    if (row.scope !== "role") fail();
    return {
      outcome,
      scope: "role",
      lockVersion: readInteger(row.lockVersion, 0, Number.MAX_SAFE_INTEGER),
      path: readMember(row.path, contextBrainCompositionPaths),
      runs: readBegunRuns(row.runs, contextBrainRoleSections),
      prompt: readBegunPrompt(row.prompt),
      facts: array(row.facts, factsMaximum).map(readRoleFact),
      sellingPoints: array(row.sellingPoints, sellingPointsMaximum).map(
        (entry) => ({
          text: readNonEmptyString(readRecord(entry, ["text"]).text),
        }),
      ),
      previousVersion: readPreviousVersion(row.previousVersion),
      segments: array(row.segments, segmentsMaximum).map(readSegment),
    };
  }
  if (outcome === "begun") {
    const row = readRecord(value, [
      "outcome",
      "lockVersion",
      "path",
      "runs",
      "prompt",
      "facts",
      "webItems",
      "previousVersion",
      "segments",
    ]);
    return {
      outcome,
      lockVersion: readInteger(row.lockVersion, 0, Number.MAX_SAFE_INTEGER),
      path: readMember(row.path, contextBrainCompositionPaths),
      runs: readBegunRuns(row.runs, contextBrainCompanySections),
      prompt: readBegunPrompt(row.prompt),
      facts: array(row.facts, factsMaximum).map((fact) => readFact(fact)),
      webItems: array(row.webItems, webItemsMaximum).map(readWebItem),
      previousVersion: readPreviousVersion(row.previousVersion),
      segments: array(row.segments, segmentsMaximum).map(readSegment),
    };
  }
  if (outcome === "unchanged") {
    const row = readRecord(value, ["outcome", "versionId", "versionNumber"]);
    return {
      outcome,
      versionId: readUuid(row.versionId),
      versionNumber: readInteger(row.versionNumber, 1, countMaximum),
    };
  }
  if (outcome === "failed") {
    const row = readRecord(value, ["outcome", "errorCode"]);
    return {
      outcome,
      errorCode: readMember(row.errorCode, contextBrainBuildErrorCodes),
    };
  }
  if (outcome === "nothing_to_build") {
    readRecord(value, ["outcome"]);
    return { outcome };
  }
  return bareOutcome(value, beginBareOutcomes);
}

function settleResult(value: unknown): SettleContextBrainBuildPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "published" || outcome === "unchanged") {
    const row = readRecord(value, ["outcome", "versionId", "versionNumber"]);
    return {
      outcome,
      versionId: readUuid(row.versionId),
      versionNumber: readInteger(row.versionNumber, 1, countMaximum),
    };
  }
  if (outcome === "failed") {
    const row = readRecord(value, ["outcome", "errorCode"]);
    return {
      outcome,
      errorCode: readMember(row.errorCode, contextBrainBuildErrorCodes),
    };
  }
  return bareOutcome(value, settleBareOutcomes);
}

function deadLetterResult(
  value: unknown,
): DeadLetterContextBrainBuildPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "dead_lettered" || outcome === "replayed") {
    const row = readRecord(value, ["outcome", "buildId"]);
    return { outcome, buildId: readUuid(row.buildId) };
  }
  return bareOutcome(value, deadLetterBareOutcomes);
}

function queueDueResult(value: unknown): QueueDueContextBrainBuildsResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued") {
    const row = readRecord(value, [
      "outcome",
      "queuedCount",
      "redispatchedCount",
      "expiredCount",
      "hasMore",
    ]);
    return {
      outcome,
      queuedCount: nonNegative(row.queuedCount),
      redispatchedCount: nonNegative(row.redispatchedCount),
      expiredCount: nonNegative(row.expiredCount),
      hasMore: readBoolean(row.hasMore),
    };
  }
  return bareOutcome(value, ["invalid_request"] as const);
}

function requestResult(value: unknown): RequestContextBrainBuildResult {
  const outcome = outcomeOf(value);
  if (outcome === "queued") {
    const row = readRecord(value, ["outcome", "buildId", "outboxEventId"]);
    return {
      outcome,
      buildId: readUuid(row.buildId),
      outboxEventId: readUuid(row.outboxEventId),
    };
  }
  if (outcome === "coalesced") {
    const row = readRecord(value, ["outcome", "buildId"]);
    return { outcome, buildId: readUuid(row.buildId) };
  }
  return bareOutcome(value, requestBareOutcomes);
}

function settleParameters(command: SettleContextBrainBuildCommand) {
  if (command.runs.length < 1 || command.runs.length > runsMaximum) fail();
  const runs = JSON.stringify(
    command.runs.map((entry) => {
      if (
        !Number.isSafeInteger(entry.inputTokenCount) ||
        entry.inputTokenCount < 0 ||
        !Number.isSafeInteger(entry.outputTokenCount) ||
        entry.outputTokenCount < 0
      )
        fail();
      const costMicroUsd =
        entry.cost.status === "calculated" ? entry.cost.costMicroUsd : null;
      if (costMicroUsd !== null && !Number.isSafeInteger(costMicroUsd)) fail();
      return {
        aiRunId: identifier(entry.aiRunId),
        costCalculationStatus: entry.cost.status,
        costMicroUsd,
        errorCode: entry.errorCode,
        inputTokenCount: entry.inputTokenCount,
        outcome: entry.outcome,
        outputTokenCount: entry.outputTokenCount,
        providerResponseId: entry.providerResponseId,
        usageMeasurementStatus: entry.usageMeasurementStatus,
      };
    }),
  );
  if (command.result.outcome === "failed")
    return {
      runs,
      outcome: "failed",
      errorCode: command.result.errorCode,
      retryable: command.result.retryable,
      counts: null,
      sections: null,
      items: null,
      seniorityBand: null,
    };
  const counts = command.result.counts;
  for (const count of [
    counts.proposed,
    counts.kept,
    counts.dropped,
    counts.refused,
    counts.conflicts,
  ])
    if (!Number.isSafeInteger(count) || count < 0 || count > 999_999) fail();
  return {
    runs,
    outcome: "composed",
    errorCode: null,
    retryable: null,
    seniorityBand:
      command.result.seniorityBand === null
        ? null
        : JSON.stringify({
            levelMax: command.result.seniorityBand.levelMax,
            levelMin: command.result.seniorityBand.levelMin,
            yearsMax: command.result.seniorityBand.yearsMax,
            yearsMin: command.result.seniorityBand.yearsMin,
          }),
    counts: JSON.stringify({
      conflicts: counts.conflicts,
      dropped: counts.dropped,
      kept: counts.kept,
      proposed: counts.proposed,
      refused: counts.refused,
    }),
    sections:
      command.result.sections === null
        ? null
        : JSON.stringify(
            command.result.sections.map((section) => ({
              sectionKey: section.sectionKey,
              coverage: section.coverage,
            })),
          ),
    items:
      command.result.items === null
        ? null
        : JSON.stringify(
            command.result.items.map((item) => ({
              sectionKey: item.sectionKey,
              position: item.position,
              text: item.text,
              origin: item.origin,
              stableKey: item.stableKey,
              pinned: item.pinned,
              evidence: item.evidence.map((row) => ({
                position: row.position,
                kind: row.kind,
                contextItemId: row.contextItemId,
                segmentPosition: row.segmentPosition,
                quote: row.quote,
                webUrl: row.webUrl,
                webTitle: row.webTitle,
                webPublisher: row.webPublisher,
                memberId: row.memberId,
              })),
            })),
          ),
  };
}

/**
 * The build doors of the Company and Role Brains: the worker queues a build for a trigger, claims
 * it, begins the composition, settles it (publishing in the same transaction, with the seniority
 * band of a Role), dead-letters it and sweeps for builds that are due; the web runtime asks for a
 * rebuild for a Member. The begin answer carries facts, web text or selling points and the live
 * version, and nothing else here returns any. Every reader checks each key, so an unknown
 * outcome or a drifted shape fails closed, and every failure, whatever PostgreSQL said, becomes the
 * caller's fixed error with no cause attached, because a constraint failure can quote the row it
 * refused.
 */
export function createContextBrainBuildRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ContextBrainBuildPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    queueContextBrainBuildForTrigger: (command) =>
      run(async () =>
        triggerResult(
          readSingleRow(
            await execute`select private.queue_context_brain_build_for_trigger(${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid, ${readMember(command.trigger, ["extraction_finished", "item_removed", "compose_requested"] as const)}::text, ${identifier(command.recordId)}::uuid, ${identifier(command.outboxEventId)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    claimContextBrainBuild: (command) =>
      run(async () =>
        claimResult(
          readSingleRow(
            await execute`select private.claim_context_brain_build(${identifier(command.buildId)}::uuid, ${runId(command.workflowRunId)}::text)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    beginContextBrainComposition: (command) =>
      run(async () =>
        beginResult(
          readSingleRow(
            await execute`select private.begin_context_brain_composition(${identifier(command.buildId)}::uuid, ${runId(command.workflowRunId)}::text)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    settleContextBrainBuild: (command) =>
      run(async () => {
        const parameters = settleParameters(command);
        return settleResult(
          readSingleRow(
            await execute`select private.settle_context_brain_build(${identifier(command.buildId)}::uuid, ${runId(command.workflowRunId)}::text, ${parameters.runs}::jsonb, ${parameters.outcome}::text, ${parameters.errorCode}::text, ${parameters.retryable}::boolean, ${parameters.counts}::jsonb, ${parameters.sections}::jsonb, ${parameters.items}::jsonb, ${parameters.seniorityBand}::jsonb, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    deadLetterContextBrainBuild: (command) =>
      run(async () =>
        deadLetterResult(
          readSingleRow(
            await execute`select private.dead_letter_context_brain_build(${identifier(command.outboxEventId)}::uuid, ${runId(command.workflowRunId)}::text)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    queueDueContextBrainBuilds: (command) =>
      run(async () => {
        if (
          !Number.isInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 25
        )
          fail();
        return queueDueResult(
          readSingleRow(
            await execute`select private.queue_due_context_brain_builds(${command.limit}::integer, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    requestContextBrainBuild: (actor, command) =>
      run(async () =>
        requestResult(
          readSingleRow(
            await execute`select private.request_context_brain_build(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
  };
}
