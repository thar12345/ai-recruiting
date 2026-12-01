import type {
  BeginMarketNewsCompanyLookupCommand,
  BeginMarketNewsCompanyLookupPortResult,
  BeginMarketNewsResearchPortResult,
  ClaimMarketNewsResearchPortResult,
  DeadLetterMarketNewsResearchPortResult,
  EnqueueMarketNewsResearchPortResult,
  MarketNewsEnqueuePort,
  MarketNewsPendingCandidate,
  MarketNewsResearchContext,
  MarketNewsWorkerPort,
  RecordMarketNewsResearchCommand,
  RecordMarketNewsResearchPortResult,
  SettleMarketNewsCompanyLookupCommand,
  SettleMarketNewsCompanyLookupPortResult,
} from "@provena/application";
import {
  marketNewsBeginOutcomes,
  marketNewsClaimOutcomes,
  marketNewsCompleteOutcomes,
  marketNewsDeadLetterOutcomes,
  marketNewsEnqueueOutcomes,
  marketNewsFailOutcomes,
  marketNewsFailResultCodes,
  marketNewsFunctionKeys,
  marketNewsLookupBeginOutcomes,
  marketNewsLookupOutcomes,
  marketNewsLookupSettleOutcomes,
  marketNewsRecordResults,
  marketNewsReleaseOutcomes,
  marketNewsResearchFailureResultCodes,
  marketNewsResearchStates,
  marketNewsSignalInsertOutcomes,
  marketNewsTaskScopes,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type MarketNewsResearchQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read, and each outcome's fields are
 * checked against what that outcome carries. Identifiers are normalized before any query. Nothing
 * here logs or echoes a row: the industry label, a company's name and domain and the text sent to
 * Exa are the project's own data and the model's, and none of them leaves the step that handles
 * it. This package does not import `@provena/contracts`, so the shapes are checked here. The days
 * come back as text, which is how the database writes a date, so no driver converts one.
 */

function fail(): never {
  throw new Error("Invalid market news research database result.");
}

const maximumTasks = 600;
const maximumIndustryTasks = 100;
const maximumCompanyTasks = 500;
const maximumCandidates = 20;
const maximumName = 200;
const maximumCompanyName = 300;
const maximumDomain = 253;
const maximumQueryText = 200;
const maximumExaCompanyIdLength = 64;
const maximumCostMicroUsd = 1_000_000_000;
const maximumCompanies = 100_000;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;

/** The codes a caller may record for a lookup: the crash code is the database's own. */
const lookupErrorCodes = [
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
] as const;

const enqueueKeys = [
  "outcome",
  "runDate",
  "industryTasks",
  "companyTasks",
] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "taskId",
  "taskStatus",
  "researchState",
  "researchOn",
  "pendingCandidates",
  "recomputeCompanyIds",
] as const;
const beginKeys = [
  "outcome",
  "aiRunId",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "contextJson",
] as const;
const contextKeys = [
  "scope",
  "industryLabel",
  "company",
  "researchFrom",
  "researchTo",
  "rules",
  "lookbackDays",
  "dedupeDays",
  "confirmationsPerTask",
  "knownCompanies",
] as const;
const recordKeys = [
  "outcome",
  "signalsInserted",
  "duplicates",
  "candidatesQueued",
  "listedRecorded",
] as const;
const lookupBeginKeys = ["outcome", "candidateId"] as const;
const lookupSettleKeys = ["outcome", "signalOutcome"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

const claimedStatuses = ["queued", "confirming", "recorded"] as const;

function readDay(value: unknown): string {
  const day = readString(value);
  if (!dayPattern.test(day)) fail();
  return day;
}

function readEnqueue(value: unknown): EnqueueMarketNewsResearchPortResult {
  const row = readSingleRow(value, enqueueKeys);
  const outcome = readMember(row.outcome, marketNewsEnqueueOutcomes);
  const industryTasks = readInteger(row.industryTasks, 0, maximumIndustryTasks);
  const companyTasks = readInteger(row.companyTasks, 0, maximumCompanyTasks);
  if (outcome === "invalid_request") {
    if (row.runDate !== null || industryTasks !== 0 || companyTasks !== 0) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  if (
    (outcome !== "queued" && (industryTasks !== 0 || companyTasks !== 0)) ||
    industryTasks + companyTasks > maximumTasks
  ) {
    fail();
  }
  return Object.freeze({
    companyTasks,
    industryTasks,
    outcome,
    runDate: readDay(row.runDate),
  });
}

const pendingKeys = ["candidateId", "name", "domain", "queryText"] as const;

function readPending(value: unknown): readonly MarketNewsPendingCandidate[] {
  if (!Array.isArray(value) || value.length > maximumCandidates) fail();
  return Object.freeze(
    value.map((item) => {
      const record = readRecord(item, pendingKeys);
      const name = readNonEmptyString(record.name);
      const domain = readNullableString(record.domain);
      const queryText = readNonEmptyString(record.queryText);
      if (
        codePointCount(name) > maximumName ||
        (domain !== null &&
          (domain === "" || codePointCount(domain) > maximumDomain)) ||
        codePointCount(queryText) > maximumQueryText
      ) {
        fail();
      }
      return Object.freeze({
        candidateId: readUuid(record.candidateId),
        domain,
        name,
        queryText,
      });
    }),
  );
}

function readCompanyIds(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumCandidates) fail();
  return Object.freeze(value.map((item) => readUuid(item)));
}

function readClaim(value: unknown): ClaimMarketNewsResearchPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, marketNewsClaimOutcomes);
  if (outcome === "claimed") {
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pendingCandidates: readPending(row.pendingCandidates),
      recomputeCompanyIds: readCompanyIds(row.recomputeCompanyIds),
      researchOn: readDay(row.researchOn),
      researchState: readMember(row.researchState, marketNewsResearchStates),
      taskId: readUuid(row.taskId),
      taskStatus: readMember(row.taskStatus, claimedStatuses),
    });
  }
  if (
    row.claimToken !== null ||
    row.taskId !== null ||
    row.taskStatus !== null ||
    row.researchState !== null ||
    row.researchOn !== null ||
    row.pendingCandidates !== null ||
    row.recomputeCompanyIds !== null
  ) {
    fail();
  }
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

const companyKeys = ["id", "name", "domain"] as const;
const knownCompanyKeys = ["id", "name", "domain", "state"] as const;
const knownStates = ["tracked", "dormant"] as const;

function readContext(value: unknown): MarketNewsResearchContext {
  const record = readRecord(value, contextKeys);
  const scope = readMember(record.scope, marketNewsTaskScopes);
  const industryLabel = readNullableString(record.industryLabel);
  let company: MarketNewsResearchContext["company"] = null;
  if (record.company !== null) {
    const raw = readRecord(record.company, companyKeys);
    company = Object.freeze({
      domain: readNullableString(raw.domain),
      id: readUuid(raw.id),
      name: readNonEmptyString(raw.name),
    });
  }
  if (
    (scope === "industry") !== (industryLabel !== null) ||
    (scope === "company") !== (company !== null) ||
    (industryLabel !== null && codePointCount(industryLabel) > maximumName)
  ) {
    fail();
  }
  if (
    !Array.isArray(record.knownCompanies) ||
    record.knownCompanies.length > maximumCompanies ||
    (scope === "company" && record.knownCompanies.length !== 0)
  ) {
    fail();
  }
  const knownCompanies = record.knownCompanies.map((item) => {
    const raw = readRecord(item, knownCompanyKeys);
    const name = readNonEmptyString(raw.name);
    const domain = readNullableString(raw.domain);
    if (codePointCount(name) > maximumCompanyName) fail();
    if (
      domain !== null &&
      (domain === "" || codePointCount(domain) > maximumDomain)
    ) {
      fail();
    }
    return Object.freeze({
      domain,
      id: readUuid(raw.id),
      name,
      state: readMember(raw.state, knownStates),
    });
  });
  return Object.freeze({
    company,
    confirmationsPerTask: readInteger(record.confirmationsPerTask, 0, 20),
    dedupeDays: readInteger(record.dedupeDays, 0, 90),
    industryLabel,
    knownCompanies: Object.freeze(knownCompanies),
    lookbackDays: readInteger(record.lookbackDays, 1, 730),
    researchFrom: readDay(record.researchFrom),
    researchTo: readDay(record.researchTo),
    rules: record.rules,
    scope,
  });
}

function readBegin(value: unknown): BeginMarketNewsResearchPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, marketNewsBeginOutcomes);
  if (outcome === "admitted") {
    const jsonSchema = row.outputSchemaJson;
    if (
      typeof jsonSchema !== "object" ||
      jsonSchema === null ||
      Array.isArray(jsonSchema)
    ) {
      fail();
    }
    return Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      context: readContext(row.contextJson),
      outcome,
      prompt: Object.freeze({
        jsonSchema,
        model: readNonEmptyString(row.model),
        promptTemplate: readNonEmptyString(row.promptTemplate),
        reasoningEffort: readNullableString(row.reasoningEffort),
      }),
      promptVersionId: readUuid(row.promptVersionId),
    });
  }
  if (
    row.aiRunId !== null ||
    row.promptVersionId !== null ||
    row.model !== null ||
    row.promptTemplate !== null ||
    row.outputSchemaJson !== null ||
    row.reasoningEffort !== null ||
    row.contextJson !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readRecordResult(value: unknown): RecordMarketNewsResearchPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, marketNewsRecordResults);
  const result = Object.freeze({
    candidatesQueued: readInteger(row.candidatesQueued, 0, 20),
    duplicates: readInteger(row.duplicates, 0, 20),
    listedRecorded: readInteger(row.listedRecorded, 0, 20),
    outcome,
    signalsInserted: readInteger(row.signalsInserted, 0, 20),
  });
  if (
    outcome !== "recorded" &&
    (result.candidatesQueued !== 0 ||
      result.duplicates !== 0 ||
      result.listedRecorded !== 0 ||
      result.signalsInserted !== 0)
  ) {
    fail();
  }
  return result;
}

function readLookupBegin(
  value: unknown,
): BeginMarketNewsCompanyLookupPortResult {
  const row = readSingleRow(value, lookupBeginKeys);
  const outcome = readMember(row.outcome, marketNewsLookupBeginOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ candidateId: readUuid(row.candidateId), outcome });
  }
  if (readNullableUuid(row.candidateId) !== null) fail();
  return Object.freeze({ outcome });
}

function readLookupSettle(
  value: unknown,
): SettleMarketNewsCompanyLookupPortResult {
  const row = readSingleRow(value, lookupSettleKeys);
  const outcome = readMember(row.outcome, marketNewsLookupSettleOutcomes);
  const signalOutcome = readNullableMember(
    row.signalOutcome,
    marketNewsSignalInsertOutcomes,
  );
  if (outcome !== "recorded" && signalOutcome !== null) fail();
  return Object.freeze({ outcome, signalOutcome });
}

function readOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({ outcome: readMember(row.outcome, allowed) });
}

function readDeadLetter(
  value: unknown,
): DeadLetterMarketNewsResearchPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, marketNewsDeadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

function requireInteger(
  value: number,
  minimum: number,
  maximum: number,
): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error();
  }
  return value;
}

/** A length as the database counts it, in code points and not in UTF-16 units. */
function codePointCount(value: string): number {
  return [...value].length;
}

function requireText(value: string, minimum: number, maximum: number): string {
  if (typeof value !== "string") throw new Error();
  const length = codePointCount(value);
  if (length < minimum || length > maximum) throw new Error();
  return value;
}

function requireNullableText(
  value: string | null,
  maximum: number,
): string | null {
  return value === null ? null : requireText(value, 1, maximum);
}

function requireDay(value: string): string {
  if (typeof value !== "string" || !dayPattern.test(value)) throw new Error();
  return value;
}

/** The events, candidates and listings as the record door's documents. */
function recordDocuments(command: RecordMarketNewsResearchCommand) {
  if (command.outcome === "failed") {
    return {
      candidates: null,
      dropCounts: null,
      errorCode: requireMember(
        command.errorCode,
        marketNewsResearchFailureResultCodes,
      ),
      events: null,
      eventsReturned: 0,
      listings: null,
    };
  }
  return {
    candidates: JSON.stringify(
      command.candidates.map((candidate) => ({
        detail: candidate.detail,
        domain: candidate.domain,
        kind: candidate.kind,
        leaderRole: candidate.leaderRole,
        name: candidate.name,
        occurredOn: requireDay(candidate.occurredOn),
        publisher: candidate.publisher,
        sourceUrl: candidate.sourceUrl,
        strength: candidate.strength,
      })),
    ),
    dropCounts: JSON.stringify({
      ...command.dropCounts,
      company_unconfirmed: 0,
    }),
    errorCode: null,
    events: JSON.stringify(
      command.events.map((event) => ({
        detail: event.detail,
        functionKey:
          event.functionKey === null
            ? null
            : requireMember(event.functionKey, marketNewsFunctionKeys),
        kind: event.kind,
        leaderRole: event.leaderRole,
        marketCompanyId: requireUuid(event.marketCompanyId),
        occurredOn: requireDay(event.occurredOn),
        publisher: event.publisher,
        sourceUrl: event.sourceUrl,
        strength: event.strength,
      })),
    ),
    eventsReturned: requireInteger(command.eventsReturned, 0, 20),
    listings: JSON.stringify(
      command.listings.map((listing) => ({
        marketCompanyId: requireUuid(listing.marketCompanyId),
        occurredOn: requireDay(listing.occurredOn),
        publisher: listing.publisher,
        sourceUrl: listing.sourceUrl,
      })),
    ),
  };
}

/** The daily door that picks the day's subjects and queues one task for each. */
export function createMarketNewsEnqueueRepository(
  execute: MarketNewsResearchQueryExecutor,
  createError: TriageErrorFactory,
): MarketNewsEnqueuePort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };
  const port: MarketNewsEnqueuePort = {
    enqueueMarketNewsResearch: (command) =>
      run(async () => {
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select queued.outcome, queued.run_date::pg_catalog.text as "runDate",
            queued.industry_tasks as "industryTasks",
            queued.company_tasks as "companyTasks"
          from private.enqueue_market_news_research(
            ${correlationId}::pg_catalog.uuid) as queued
        `;
        return readEnqueue(rows);
      }),
  };
  return Object.freeze(port);
}

/** The worker doors of one task: claim, begin, record, lookups, release, complete, fail and dead-letter. */
export function createMarketNewsResearchWorkerRepository(
  execute: MarketNewsResearchQueryExecutor,
  createError: TriageErrorFactory,
): MarketNewsWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  const port: MarketNewsWorkerPort = {
    claimMarketNewsResearch: (jobRunId) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.task_id as "taskId", claimed.task_status as "taskStatus",
            claimed.research_state as "researchState",
            claimed.research_on::pg_catalog.text as "researchOn",
            claimed.pending_candidates as "pendingCandidates",
            pg_catalog.to_jsonb(claimed.recompute_company_ids) as "recomputeCompanyIds"
          from private.claim_market_news_research(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    beginMarketNewsResearch: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select begun.outcome, begun.ai_run_id as "aiRunId",
            begun.prompt_version_id as "promptVersionId", begun.model,
            begun.prompt_template as "promptTemplate",
            begun.output_schema_json as "outputSchemaJson",
            begun.reasoning_effort as "reasoningEffort",
            begun.context_json as "contextJson"
          from private.begin_market_news_research(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as begun
        `;
        return readBegin(rows);
      }),
    recordMarketNewsResearch: (command) =>
      run(async () => {
        const taskId = requireUuid(command.taskId);
        const aiRunId = requireUuid(command.aiRunId);
        const documents = recordDocuments(command);
        const inputTokens = requireInteger(
          command.inputTokenCount,
          0,
          Number.MAX_SAFE_INTEGER,
        );
        const outputTokens = requireInteger(
          command.outputTokenCount,
          0,
          Number.MAX_SAFE_INTEGER,
        );
        const toolCalls = requireInteger(command.toolCallCount, 0, 4);
        if (
          command.usageMeasurementStatus !== "reported" &&
          command.usageMeasurementStatus !== "unknown"
        ) {
          throw new Error();
        }
        const responseId =
          command.providerResponseId === null
            ? null
            : requireText(command.providerResponseId, 1, 255);
        const costMicroUsd =
          command.cost.status === "calculated"
            ? requireInteger(command.cost.costMicroUsd, 0, 1_000_000_000_000)
            : null;
        const rows = await execute`
          select recorded.outcome, recorded.signals_inserted as "signalsInserted",
            recorded.duplicates, recorded.candidates_queued as "candidatesQueued",
            recorded.listed_recorded as "listedRecorded"
          from private.record_market_news_research(
            ${taskId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${command.outcome}::pg_catalog.text,
            ${documents.events}::pg_catalog.jsonb,
            ${documents.candidates}::pg_catalog.jsonb,
            ${documents.listings}::pg_catalog.jsonb,
            ${documents.dropCounts}::pg_catalog.jsonb,
            ${documents.eventsReturned}::pg_catalog.int4,
            ${documents.errorCode}::pg_catalog.text,
            ${inputTokens}::pg_catalog.int4, ${outputTokens}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${toolCalls}::pg_catalog.int4, ${responseId}::pg_catalog.text,
            ${costMicroUsd}::pg_catalog.int8,
            ${command.cost.status}::pg_catalog.text) as recorded
        `;
        return readRecordResult(rows);
      }),
    beginMarketNewsCompanyLookup: (
      command: BeginMarketNewsCompanyLookupCommand,
    ) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const candidateId = requireUuid(command.candidateId);
        if (
          command.skipReason !== null &&
          command.skipReason !== "query_refused"
        ) {
          throw new Error();
        }
        const rows = await execute`
          select begun.outcome, begun.candidate_id as "candidateId"
          from private.begin_market_news_company_lookup(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${candidateId}::pg_catalog.uuid,
            ${command.skipReason}::pg_catalog.text) as begun
        `;
        return readLookupBegin(rows);
      }),
    settleMarketNewsCompanyLookup: (
      command: SettleMarketNewsCompanyLookupCommand,
    ) =>
      run(async () => {
        const candidateId = requireUuid(command.candidateId);
        const outcome = requireMember(
          command.outcome,
          marketNewsLookupOutcomes,
        );
        if (typeof command.costReported !== "boolean") throw new Error();
        const errorCode =
          command.errorCode === null
            ? null
            : requireMember(command.errorCode, lookupErrorCodes);
        const rows = await execute`
          select settled.outcome, settled.signal_outcome as "signalOutcome"
          from private.settle_market_news_company_lookup(
            ${candidateId}::pg_catalog.uuid, ${outcome}::pg_catalog.text,
            ${command.exaCompanyId === null ? null : requireText(command.exaCompanyId, 1, maximumExaCompanyIdLength)}::pg_catalog.text,
            ${requireNullableText(command.name, maximumCompanyName)}::pg_catalog.text,
            ${requireNullableText(command.domain, maximumDomain)}::pg_catalog.text,
            ${requireInteger(command.costMicroUsd, 0, maximumCostMicroUsd)}::pg_catalog.int8,
            ${command.costReported}::pg_catalog.bool,
            ${errorCode}::pg_catalog.text) as settled
        `;
        return readLookupSettle(rows);
      }),
    releaseMarketNewsResearch: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select released.outcome
          from private.release_market_news_research(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as released
        `;
        return readOutcomeOnly(rows, marketNewsReleaseOutcomes);
      }),
    completeMarketNewsResearch: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select completed.outcome
          from private.complete_market_news_research(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            'recorded'::pg_catalog.text) as completed
        `;
        return readOutcomeOnly(rows, marketNewsCompleteOutcomes);
      }),
    failMarketNewsResearch: (command) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const claimToken = requireUuid(command.claimToken);
        const resultCode = requireMember(
          command.resultCode,
          marketNewsFailResultCodes,
        );
        const rows = await execute`
          select failed.outcome
          from private.fail_market_news_research(
            ${jobRunId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${resultCode}::pg_catalog.text) as failed
        `;
        return readOutcomeOnly(rows, marketNewsFailOutcomes);
      }),
    deadLetterMarketNewsResearch: (jobRunId) =>
      run(async () => {
        const id = requireUuid(jobRunId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_market_news_research(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
  };
  return Object.freeze(port);
}
