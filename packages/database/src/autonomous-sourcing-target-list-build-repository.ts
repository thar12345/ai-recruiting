import {
  autonomousTargetCompanyBrainSections,
  type AutonomousSourcingPendingProposal,
  type AutonomousSourcingTargetListBuildFailureCode,
  type AutonomousSourcingTargetListBuildWorkerPort,
  type AutonomousSourcingTargetListProviderFailureCode,
  type AutonomousTargetCompanyContext,
  type BeginAutonomousSourcingProposalLookupCommand,
  type BeginAutonomousSourcingProposalLookupPortResult,
  type BeginAutonomousSourcingTargetListResearchPortResult,
  type ClaimAutonomousSourcingTargetListBuildPortResult,
  type CompleteAutonomousSourcingTargetListBuildPortResult,
  type DeadLetterAutonomousSourcingTargetListBuildPortResult,
  type FailAutonomousSourcingTargetListBuildPortResult,
  type NoteAutonomousSourcingTargetListAnswerCommand,
  type NoteAutonomousSourcingTargetListAnswerPortResult,
  type RecordAutonomousSourcingTargetListProposalsCommand,
  type RecordAutonomousSourcingTargetListProposalsPortResult,
  type ReleaseAutonomousSourcingTargetListBuildPortResult,
} from "@provena/application";
import {
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingTargetListBuildCycleStartOutcomes,
  autonomousSourcingTargetListBuildErrorCodes,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingTargetListBuildQueryExecutor =
  TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company name, a reason and the Brain text are free text. This
 * package does not import `@provena/contracts`, so the shapes are checked here.
 */

function fail(): never {
  throw new Error(
    "Invalid autonomous sourcing target list build database result.",
  );
}

const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const claimedStatuses = ["researching", "confirming"] as const;
const researchStates = ["not_begun", "interrupted", "settled"] as const;
const beginResearchOutcomes = [
  "admitted",
  "not_enabled",
  "role_inactive",
  "prompt_unavailable",
  "monthly_cap_reached",
  "already_begun",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const recordOutcomes = [
  "recorded",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const beginLookupOutcomes = [
  "admitted",
  "skipped",
  "already_dispatched",
  "stale",
  "invalid_request",
  "not_found",
  "company_excluded",
  "not_enabled",
  "role_inactive",
  "monthly_cap_reached",
] as const;
const completeOutcomes = [
  "completed",
  "replayed",
  "stale",
  "invalid_state",
  "not_found",
] as const;
const failOutcomes = [
  "failed",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const deadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const recordedOutcomesOfAgent = [
  "succeeded",
  "output_invalid",
  "protected_attribute",
  "provider_failed",
  "agent_unavailable",
] as const;
const providerFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
  "search_missing",
] as const satisfies readonly AutonomousSourcingTargetListProviderFailureCode[];
const agentUnavailableCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const;
const failureCodes = autonomousSourcingTargetListBuildErrorCodes.filter(
  (code): code is AutonomousSourcingTargetListBuildFailureCode =>
    code !== "workflow_retries_exhausted",
);

const maximumQueryLength = 200;
const maximumNameLength = 200;
// A target company's stored name may be up to 300 code points, which an approved company sends as it is.
const maximumApprovedNameLength = 300;
const maximumDomainLength = 253;
const maximumItemLength = 1_256;
const maximumJobDescriptionLength = 12_256;
const maximumItemsPerSection = 20;
const maximumCompanyBrainItems = 40;
const maximumPendingProposals = 40;
const maximumApprovedCompanies = 20;
const maximumApprovals = 1_000_000;
const maximumTokenCount = 2_000_000_000;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumCount = 1_000;

const claimKeys = [
  "outcome",
  "roleId",
  "claimToken",
  "leaseExpiresAt",
  "buildStatus",
  "researchState",
  "pendingProposalsJson",
] as const;
const pendingKeys = ["proposalId", "name", "domain", "queryText"] as const;
const beginResearchKeys = [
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
  "roleTitle",
  "client",
  "roleBrain",
  "companyBrain",
  "jobDescription",
  "approvedCompanies",
  "learnings",
] as const;
const approvedCompanyKeys = ["name", "domain", "approvedCount"] as const;
const clientKeys = ["name", "domain"] as const;
const roleBrainKeys = [
  "antiPatterns",
  "locationRule",
  "mustHaves",
  "niceToHaves",
  "seniority",
  "targetBackgrounds",
  "targetCompanies",
] as const;
const textItemKeys = ["text"] as const;
const antiPatternKeys = ["stableKey", "text"] as const;
const companyBrainKeys = ["section", "text"] as const;
const recordKeys = [
  "outcome",
  "recommendedCount",
  "exclusionsAdded",
  "exclusionsSkipped",
] as const;
const beginLookupKeys = ["outcome", "lookupId"] as const;
const completeKeys = [
  "outcome",
  "cycleStartOutcome",
  "addedCount",
  "mergedCount",
  "notConfirmedCount",
  "notCheckedCount",
] as const;
const failKeys = ["outcome", "cycleStartOutcome"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;

/** A length as the database counts it, in code points and not in UTF-16 units. */
function codePointCount(value: string): number {
  return [...value].length;
}

function readTexts(value: unknown): readonly Readonly<{ text: string }>[] {
  if (!Array.isArray(value) || value.length > maximumItemsPerSection) fail();
  return Object.freeze(
    value.map((item) => {
      const record = readRecord(item, textItemKeys);
      const text = readNonEmptyString(record.text);
      if (codePointCount(text) > maximumItemLength) fail();
      return Object.freeze({ text });
    }),
  );
}

function readApprovedCompanies(
  value: unknown,
): AutonomousTargetCompanyContext["approvedCompanies"] {
  if (!Array.isArray(value) || value.length > maximumApprovedCompanies) fail();
  return Object.freeze(
    value.map((item: unknown) => {
      const entry = readRecord(item, approvedCompanyKeys);
      const name = readNonEmptyString(entry.name);
      const domain = readNullableString(entry.domain);
      if (
        codePointCount(name) > maximumApprovedNameLength ||
        (domain !== null &&
          (domain === "" || codePointCount(domain) > maximumDomainLength))
      ) {
        fail();
      }
      return Object.freeze({
        approvedCount: readInteger(entry.approvedCount, 1, maximumApprovals),
        domain,
        name,
      });
    }),
  );
}

function readLearnings(value: unknown): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length > autonomousSourcingLearningLinesCeiling
  ) {
    fail();
  }
  return Object.freeze(
    value.map((line: unknown) => {
      const text = readNonEmptyString(line);
      if (codePointCount(text) > autonomousSourcingLearningLineMaxLength)
        fail();
      return text;
    }),
  );
}

function readContext(value: unknown): AutonomousTargetCompanyContext {
  const record = readRecord(value, contextKeys);
  const client = readRecord(record.client, clientKeys);
  const domain = readNullableString(client.domain);
  if (domain === "") fail();
  const brain = readRecord(record.roleBrain, roleBrainKeys);
  if (
    !Array.isArray(brain.antiPatterns) ||
    brain.antiPatterns.length > maximumItemsPerSection ||
    !Array.isArray(record.companyBrain) ||
    record.companyBrain.length > maximumCompanyBrainItems
  ) {
    fail();
  }
  const jobDescription = readNullableString(record.jobDescription);
  if (
    jobDescription !== null &&
    (jobDescription.trim() === "" ||
      codePointCount(jobDescription) > maximumJobDescriptionLength)
  ) {
    fail();
  }
  return Object.freeze({
    approvedCompanies: readApprovedCompanies(record.approvedCompanies),
    client: Object.freeze({
      domain,
      name: readNonEmptyString(client.name),
    }),
    companyBrain: Object.freeze(
      record.companyBrain.map((item: unknown) => {
        const entry = readRecord(item, companyBrainKeys);
        const text = readNonEmptyString(entry.text);
        if (codePointCount(text) > maximumItemLength) fail();
        return Object.freeze({
          section: readMember(
            entry.section,
            autonomousTargetCompanyBrainSections,
          ),
          text,
        });
      }),
    ),
    jobDescription,
    learnings: readLearnings(record.learnings),
    roleBrain: Object.freeze({
      antiPatterns: Object.freeze(
        brain.antiPatterns.map((item: unknown) => {
          const entry = readRecord(item, antiPatternKeys);
          const text = readNonEmptyString(entry.text);
          const stableKey = readNonEmptyString(entry.stableKey);
          if (
            codePointCount(text) > maximumItemLength ||
            codePointCount(stableKey) > 128
          )
            fail();
          return Object.freeze({ stableKey, text });
        }),
      ),
      locationRule: readTexts(brain.locationRule),
      mustHaves: readTexts(brain.mustHaves),
      niceToHaves: readTexts(brain.niceToHaves),
      seniority: readTexts(brain.seniority),
      targetBackgrounds: readTexts(brain.targetBackgrounds),
      targetCompanies: readTexts(brain.targetCompanies),
    }),
    roleTitle: readNonEmptyString(record.roleTitle),
  });
}

function readPending(
  value: unknown,
): readonly AutonomousSourcingPendingProposal[] {
  if (!Array.isArray(value) || value.length > maximumPendingProposals) fail();
  return Object.freeze(
    value.map((item) => {
      const record = readRecord(item, pendingKeys);
      const name = readNonEmptyString(record.name);
      const domain = readNullableString(record.domain);
      const queryText = readNonEmptyString(record.queryText);
      if (
        codePointCount(name) > maximumNameLength ||
        (domain !== null &&
          (domain === "" || codePointCount(domain) > maximumDomainLength)) ||
        codePointCount(queryText) > maximumQueryLength
      ) {
        fail();
      }
      return Object.freeze({
        domain,
        name,
        proposalId: readUuid(record.proposalId),
        queryText,
      });
    }),
  );
}

function readClaim(
  value: unknown,
): ClaimAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    return Object.freeze({
      buildStatus: readMember(row.buildStatus, claimedStatuses),
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pendingProposals: readPending(row.pendingProposalsJson),
      researchState: readMember(row.researchState, researchStates),
      roleId: readUuid(row.roleId),
    });
  }
  if (
    row.claimToken !== null ||
    row.researchState !== null ||
    row.pendingProposalsJson !== null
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

function readBeginResearch(
  value: unknown,
): BeginAutonomousSourcingTargetListResearchPortResult {
  const row = readSingleRow(value, beginResearchKeys);
  const outcome = readMember(row.outcome, beginResearchOutcomes);
  if (outcome !== "admitted") {
    for (const key of beginResearchKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    fail();
  }
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    context: readContext(row.contextJson),
    outcome,
    prompt: Object.freeze({
      jsonSchema: schema,
      model: readNonEmptyString(row.model),
      promptTemplate: readNonEmptyString(row.promptTemplate),
      reasoningEffort: readNullableMember(
        row.reasoningEffort,
        reasoningEfforts,
      ),
    }),
    promptVersionId: readUuid(row.promptVersionId),
  });
}

function readRecordResult(
  value: unknown,
): RecordAutonomousSourcingTargetListProposalsPortResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, recordOutcomes);
  if (outcome === "recorded") {
    return Object.freeze({
      exclusionsAdded: readInteger(row.exclusionsAdded, 0, maximumCount),
      exclusionsSkipped: readInteger(row.exclusionsSkipped, 0, maximumCount),
      outcome,
      recommendedCount: readInteger(row.recommendedCount, 0, maximumCount),
    });
  }
  if (
    row.recommendedCount !== null ||
    row.exclusionsAdded !== null ||
    row.exclusionsSkipped !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readBeginLookup(
  value: unknown,
): BeginAutonomousSourcingProposalLookupPortResult {
  const row = readSingleRow(value, beginLookupKeys);
  const outcome = readMember(row.outcome, beginLookupOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ lookupId: readUuid(row.lookupId), outcome });
  }
  if (row.lookupId !== null) fail();
  return Object.freeze({ outcome });
}

function readNote(
  value: unknown,
): NoteAutonomousSourcingTargetListAnswerPortResult {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({
    outcome: readMember(row.outcome, [
      "recorded",
      "replayed",
      "invalid_request",
      "not_found",
    ] as const),
  });
}

function readRelease(
  value: unknown,
): ReleaseAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, ["outcome"]);
  return Object.freeze({
    outcome: readMember(row.outcome, ["released", "stale"] as const),
  });
}

function readComplete(
  value: unknown,
): CompleteAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, completeKeys);
  const outcome = readMember(row.outcome, completeOutcomes);
  if (outcome === "completed") {
    return Object.freeze({
      addedCount: readInteger(row.addedCount, 0, maximumCount),
      cycleStartOutcome: readNullableMember(
        row.cycleStartOutcome,
        autonomousSourcingTargetListBuildCycleStartOutcomes,
      ),
      mergedCount: readInteger(row.mergedCount, 0, maximumCount),
      notCheckedCount: readInteger(row.notCheckedCount, 0, maximumCount),
      notConfirmedCount: readInteger(row.notConfirmedCount, 0, maximumCount),
      outcome,
    });
  }
  if (
    row.addedCount !== null ||
    row.mergedCount !== null ||
    row.notCheckedCount !== null ||
    row.notConfirmedCount !== null
  ) {
    fail();
  }
  if (outcome === "replayed") {
    return Object.freeze({
      cycleStartOutcome: readNullableMember(
        row.cycleStartOutcome,
        autonomousSourcingTargetListBuildCycleStartOutcomes,
      ),
      outcome,
    });
  }
  if (row.cycleStartOutcome !== null) fail();
  return Object.freeze({ outcome });
}

function readFail(
  value: unknown,
): FailAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, failKeys);
  const outcome = readMember(row.outcome, failOutcomes);
  if (outcome === "failed" || outcome === "replayed") {
    return Object.freeze({
      cycleStartOutcome: readNullableMember(
        row.cycleStartOutcome,
        autonomousSourcingTargetListBuildCycleStartOutcomes,
      ),
      outcome,
    });
  }
  if (row.cycleStartOutcome !== null) fail();
  return Object.freeze({ outcome });
}

function readDeadLetter(
  value: unknown,
): DeadLetterAutonomousSourcingTargetListBuildPortResult {
  const row = readSingleRow(value, deadLetterKeys);
  const outcome = readMember(row.outcome, deadLetterOutcomes);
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

function requireCount(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error();
  }
  return value;
}

/** The operands of one record, checked before anything is sent. */
function recordOperands(
  command: RecordAutonomousSourcingTargetListProposalsCommand,
) {
  const outcome = requireMember(command.outcome, recordedOutcomesOfAgent);
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(command.errorCode, providerFailureCodes);
  // An answer goes with a success, and a provider code with a provider failure or
  // an agent that is not available, so the door never has to guess which one a
  // caller meant.
  if ((command.answer !== null) !== (outcome === "succeeded"))
    throw new Error();
  if (
    (errorCode !== null) !==
    (outcome === "provider_failed" || outcome === "agent_unavailable")
  ) {
    throw new Error();
  }
  if (
    outcome === "agent_unavailable" &&
    !(agentUnavailableCodes as readonly string[]).includes(errorCode ?? "")
  ) {
    throw new Error();
  }
  const cost = command.cost;
  const costStatus = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson: command.answer === null ? null : JSON.stringify(command.answer),
    buildId: requireUuid(command.buildId),
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus,
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
  };
}

/**
 * The worker doors of a target list build: claim, begin research, record the
 * proposals, begin a proposal's lookup, release, complete, fail and dead-letter.
 * The record of a paid lookup is the cycle's own door, which the client composes
 * in.
 */
export function createAutonomousSourcingTargetListBuildWorkerRepository(
  execute: AutonomousSourcingTargetListBuildQueryExecutor,
  createError: TriageErrorFactory,
): Omit<
  AutonomousSourcingTargetListBuildWorkerPort,
  "recordAutonomousSourcingTargetLookup"
> {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingTargetListBuild: (buildId: string) =>
      run(async () => {
        const id = requireUuid(buildId);
        const rows = await execute`
          select claimed.outcome, claimed.role_id as "roleId",
            claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.build_status as "buildStatus",
            claimed.research_state as "researchState",
            claimed.pending_proposals_json as "pendingProposalsJson"
          from private.claim_autonomous_sourcing_target_list_build(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    beginAutonomousSourcingTargetListResearch: (
      command: Readonly<{ buildId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select begun.outcome, begun.ai_run_id as "aiRunId",
            begun.prompt_version_id as "promptVersionId", begun.model,
            begun.prompt_template as "promptTemplate",
            begun.output_schema_json as "outputSchemaJson",
            begun.reasoning_effort as "reasoningEffort",
            begun.context_json as "contextJson"
          from private.begin_autonomous_sourcing_target_list_research_v2(
            ${buildId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as begun
        `;
        return readBeginResearch(rows);
      }),
    recordAutonomousSourcingTargetListProposals: (
      command: RecordAutonomousSourcingTargetListProposalsCommand,
    ) =>
      run(async () => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome,
            recorded.recommended_count as "recommendedCount",
            recorded.exclusions_added as "exclusionsAdded",
            recorded.exclusions_skipped as "exclusionsSkipped"
          from private.record_autonomous_sourcing_target_list_proposals(
            ${operands.buildId}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.answerJson}::pg_catalog.jsonb,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as recorded
        `;
        return readRecordResult(rows);
      }),
    noteAutonomousSourcingTargetListAnswer: (
      command: NoteAutonomousSourcingTargetListAnswerCommand,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const aiRunId = requireUuid(command.aiRunId);
        const rows = await execute`
          select noted.outcome
          from private.note_autonomous_sourcing_target_list_answer(
            ${buildId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${JSON.stringify(command.detail)}::pg_catalog.jsonb) as noted
        `;
        return readNote(rows);
      }),
    beginAutonomousSourcingProposalLookup: (
      command: BeginAutonomousSourcingProposalLookupCommand,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const claimToken = requireUuid(command.claimToken);
        const proposalId = requireUuid(command.proposalId);
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(command.skipReason, ["query_refused"] as const);
        const rows = await execute`
          select begun.outcome, begun.lookup_id as "lookupId"
          from private.begin_autonomous_sourcing_proposal_lookup(
            ${buildId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${proposalId}::pg_catalog.uuid, ${skipReason}::pg_catalog.text) as begun
        `;
        return readBeginLookup(rows);
      }),
    releaseAutonomousSourcingTargetListBuild: (
      command: Readonly<{ buildId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select released.outcome
          from private.release_autonomous_sourcing_target_list_build(
            ${buildId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as released
        `;
        return readRelease(rows);
      }),
    completeAutonomousSourcingTargetListBuild: (
      command: Readonly<{ buildId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select completed.outcome,
            completed.cycle_start_outcome as "cycleStartOutcome",
            completed.added_count as "addedCount",
            completed.merged_count as "mergedCount",
            completed.not_confirmed_count as "notConfirmedCount",
            completed.not_checked_count as "notCheckedCount"
          from private.complete_autonomous_sourcing_target_list_build_v2(
            ${buildId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as completed
        `;
        return readComplete(rows);
      }),
    failAutonomousSourcingTargetListBuild: (
      command: Readonly<{
        buildId: string;
        claimToken: string;
        errorCode: AutonomousSourcingTargetListBuildFailureCode;
      }>,
    ) =>
      run(async () => {
        const buildId = requireUuid(command.buildId);
        const claimToken = requireUuid(command.claimToken);
        const errorCode = requireMember(command.errorCode, failureCodes);
        const rows = await execute`
          select failed.outcome, failed.cycle_start_outcome as "cycleStartOutcome"
          from private.fail_autonomous_sourcing_target_list_build_v2(
            ${buildId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${errorCode}::pg_catalog.text) as failed
        `;
        return readFail(rows);
      }),
    deadLetterAutonomousSourcingTargetListBuild: (buildId: string) =>
      run(async () => {
        const id = requireUuid(buildId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_target_list_build(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
  });
}
