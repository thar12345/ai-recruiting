import type {
  AutonomousSourcingActor,
  AutonomousSourcingCycleStatus,
  AutonomousSourcingPendingPersona,
  AutonomousSourcingPersonaAttemptOutcome,
  AutonomousSourcingPersonaBrainItem,
  AutonomousSourcingPersonaFailureCode,
  AutonomousSourcingPersonaInput,
  AutonomousSourcingPersonaPrevious,
  AutonomousSourcingPersonaRejectCluster,
  AutonomousSourcingPersonaRowStatus,
  AutonomousSourcingPersonaSkipReason,
  AutonomousSourcingPersonaWorkerPort,
  AutonomousSourcingSearchesCompany,
  AutonomousSourcingSearchesCycle,
  AutonomousSourcingSearchesPersona,
  AutonomousSourcingSearchesPort,
  AutonomousSourcingSearchesView,
  AutonomousSourcingStopReason,
  BeginAutonomousSourcingPersonaCommand,
  BeginAutonomousSourcingPersonaPortResult,
  CheckAutonomousSourcingPersonaPromptPortResult,
  ClaimAutonomousSourcingPersonaStagePortResult,
  CompleteAutonomousSourcingPersonaCommand,
  CompleteAutonomousSourcingPersonaPortResult,
  LoadAutonomousSourcingSearchesPortResult,
} from "@provena/application";
import {
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingPersonaEmployments,
  autonomousSourcingPersonaLimits,
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingPersonaSchemaVersion,
  autonomousSourcingPersonaSourceGroups,
  isValidRoleBrainSeniorityBand,
  type AutonomousSourcingPersonaSourceGroup,
  type AutonomousSourcingStoredPersona,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingPersonaQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a persona and a Role Brain item are free text. This package does
 * not import `@provena/contracts` (the dependency-cruiser package boundary), so
 * the stored persona is read with a strict reader of its own against the domain's
 * limits instead of the contracts schema.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing persona database result.");
}

const limits = autonomousSourcingPersonaLimits;

const cycleStatuses = [
  "queued",
  "planning",
  "searching",
  "judging",
  "reviewing",
  "completed",
  "failed",
] as const satisfies readonly AutonomousSourcingCycleStatus[];
const stopReasons = [
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "provider_rate_limited",
  "provider_unavailable",
  "lookup_budget_exhausted",
  "persona_prompt_unavailable",
  "persona_agent_unavailable",
  "persona_budget_exhausted",
  "sourcing_search_active",
  "search_budget_exhausted",
  "judge_prompt_unavailable",
  "judge_unavailable",
  "judge_budget_exhausted",
] as const satisfies readonly AutonomousSourcingStopReason[];
const rowStatuses = [
  "pending",
  "drafting",
  "ready",
  "skipped",
  "not_reached",
] as const satisfies readonly AutonomousSourcingPersonaRowStatus[];
const skipReasons = [
  "output_invalid",
  "protected_attribute",
  "provider_failed",
  "interrupted",
] as const satisfies readonly AutonomousSourcingPersonaSkipReason[];
const origins = ["agent", "human_edit"] as const;
const attemptOutcomes = [
  "succeeded",
  "output_invalid",
  "protected_attribute",
  "provider_failed",
  "agent_unavailable",
] as const satisfies readonly AutonomousSourcingPersonaAttemptOutcome[];
type DoorFailureCode = Exclude<
  AutonomousSourcingPersonaFailureCode,
  "persona_output_invalid"
>;
const doorFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const satisfies readonly DoorFailureCode[];
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

/** The Searches read lists at most this many companies; the door sets `truncated` beyond it. */
const maximumCompanies = 200;
/** A cycle plans at most this many companies. */
const maximumPending = 200;
const maximumItemsPerSection = 20;
const maximumItemTextLength = 1_000;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;

// ---------------------------------------------------------------------------
// The stored persona
// ---------------------------------------------------------------------------

const personaKeys = [
  "schemaVersion",
  "company",
  "employment",
  "titles",
  "locations",
  "experienceYears",
  "minTenureMonths",
  "education",
  "sourceGroup",
  "rationale",
] as const;

/** A length as the database counts it, in code points and not in UTF-16 units. */
function codePointCount(value: string): number {
  return [...value].length;
}

function readLine(value: unknown, maximum: number): string {
  const text = readNonEmptyString(value);
  if (
    codePointCount(text) > maximum ||
    text !== text.trim() ||
    /[\r\n]/u.test(text)
  ) {
    fail();
  }
  return text;
}

function readLines(
  value: unknown,
  minimum: number,
  maximumCount: number,
  maximumLength: number,
): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length < minimum ||
    value.length > maximumCount
  ) {
    fail();
  }
  return Object.freeze(value.map((entry) => readLine(entry, maximumLength)));
}

export function readStoredPersona(
  value: unknown,
): AutonomousSourcingStoredPersona {
  const record = readRecord(value, personaKeys);
  if (record.schemaVersion !== autonomousSourcingPersonaSchemaVersion) fail();
  const company = readRecord(record.company, [
    "targetCompanyId",
    "providerCompanyId",
  ]);
  const years = readRecord(record.experienceYears, ["min", "max"]);
  const min = readInteger(years.min, 0, limits.experienceYearsMaximum);
  const max = readNullableInteger(
    years.max,
    min,
    limits.experienceYearsMaximum,
  );
  const education = readNullableString(record.education);
  if (education !== null) readLine(education, limits.educationLength);
  const rationale = readNonEmptyString(record.rationale);
  if (
    codePointCount(rationale) > limits.rationaleLength ||
    /[\r\n]/u.test(rationale)
  ) {
    fail();
  }
  const providerCompanyId = readNonEmptyString(company.providerCompanyId);
  if (codePointCount(providerCompanyId) > 64) fail();
  return Object.freeze({
    company: Object.freeze({
      providerCompanyId,
      targetCompanyId: readUuid(company.targetCompanyId),
    }),
    education,
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYears: Object.freeze({ max, min }),
    locations: readLines(
      record.locations,
      0,
      limits.locationsMaximum,
      limits.locationLength,
    ),
    minTenureMonths: readInteger(
      record.minTenureMonths,
      0,
      limits.minTenureMonthsMaximum,
    ),
    rationale,
    schemaVersion: autonomousSourcingPersonaSchemaVersion,
    sourceGroup: readMember(
      record.sourceGroup,
      autonomousSourcingPersonaSourceGroups,
    ),
    titles: readLines(
      record.titles,
      limits.titlesMinimum,
      limits.titlesMaximum,
      limits.titleLength,
    ),
  });
}

// ---------------------------------------------------------------------------
// Web: the Searches section
// ---------------------------------------------------------------------------

const searchesKeys = [
  "outcome",
  "cycleJson",
  "personasJson",
  "promptAvailable",
  "truncated",
] as const;
const searchesCycleKeys = [
  "cycleId",
  "cycleNumber",
  "status",
  "stopReason",
  "personasPlannedAt",
] as const;
const companyKeys = [
  "cyclePersonaId",
  "targetCompanyId",
  "companyName",
  "companyDomain",
  "sourceGroup",
  "status",
  "skipReason",
  "attemptCount",
  "reused",
  "versionCount",
  "persona",
] as const;
const personaVersionKeys = [
  "personaVersionId",
  "versionNumber",
  "origin",
  "createdAt",
  "cycleNumber",
  "personaJson",
] as const;

function readSearchesCycle(value: unknown): AutonomousSourcingSearchesCycle {
  const record = readRecord(value, searchesCycleKeys);
  const status = readMember(record.status, cycleStatuses);
  const stopReason = readNullableMember(record.stopReason, stopReasons);
  // The tables allow a stop reason on a completed cycle only.
  if (stopReason !== null && status !== "completed") fail();
  const plannedAt =
    record.personasPlannedAt === null
      ? null
      : new Date(readTimestampText(record.personasPlannedAt));
  // A queued cycle has not built its target list, so it has planned nothing.
  if (plannedAt !== null && status === "queued") fail();
  return Object.freeze({
    cycleId: readUuid(record.cycleId),
    cycleNumber: readInteger(record.cycleNumber, 1),
    personasPlannedAt: plannedAt,
    status,
    stopReason,
  });
}

function readSearchesPersona(
  value: unknown,
): AutonomousSourcingSearchesPersona {
  const record = readRecord(value, personaVersionKeys);
  return Object.freeze({
    createdAt: new Date(readTimestampText(record.createdAt)),
    cycleNumber: readNullableInteger(record.cycleNumber, 1),
    origin: readMember(record.origin, origins),
    persona: readStoredPersona(record.personaJson),
    personaVersionId: readUuid(record.personaVersionId),
    versionNumber: readInteger(record.versionNumber, 1),
  });
}

function readSearchesCompany(
  value: unknown,
): AutonomousSourcingSearchesCompany {
  const record = readRecord(value, companyKeys);
  const status = readMember(record.status, rowStatuses);
  const skipReason = readNullableMember(record.skipReason, skipReasons);
  const attemptCount = readInteger(record.attemptCount, 0, 2);
  const reused = readBoolean(record.reused);
  const versionCount = readInteger(record.versionCount, 0, 100_000);
  const companyDomain = readNullableString(record.companyDomain);
  if (companyDomain === "") fail();
  const targetCompanyId = readUuid(record.targetCompanyId);
  const sourceGroup: AutonomousSourcingPersonaSourceGroup = readMember(
    record.sourceGroup,
    autonomousSourcingPersonaSourceGroups,
  );
  // The table pairs a skip reason with a skipped company, a persona with a ready
  // one, and a reused persona with a ready company that made no attempt.
  if ((skipReason !== null) !== (status === "skipped")) fail();
  if (reused && (status !== "ready" || attemptCount !== 0)) fail();
  const persona =
    record.persona === null ? null : readSearchesPersona(record.persona);
  if ((persona !== null) !== (status === "ready")) fail();
  if (persona !== null) {
    // A persona is shown only for the company it was written for, and a company
    // with one has at least that many versions.
    if (
      persona.persona.company.targetCompanyId !== targetCompanyId ||
      persona.persona.sourceGroup !== sourceGroup ||
      persona.versionNumber > versionCount
    ) {
      fail();
    }
  }
  return Object.freeze({
    attemptCount,
    companyDomain,
    companyName: readNonEmptyString(record.companyName),
    cyclePersonaId: readUuid(record.cyclePersonaId),
    persona,
    reused,
    skipReason,
    sourceGroup,
    status,
    targetCompanyId,
    versionCount,
  });
}

function readSearchesView(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingSearchesView {
  if (!Array.isArray(row.personasJson)) fail();
  if (row.personasJson.length > maximumCompanies) fail();
  const companies = row.personasJson.map(readSearchesCompany);
  if (
    new Set(companies.map((company) => company.cyclePersonaId)).size !==
      companies.length ||
    new Set(companies.map((company) => company.targetCompanyId)).size !==
      companies.length
  ) {
    fail();
  }
  const cycle =
    row.cycleJson === null ? null : readSearchesCycle(row.cycleJson);
  // The list belongs to a cycle, so it is empty without one.
  if (cycle === null && companies.length > 0) fail();
  const truncated = readBoolean(row.truncated);
  if (truncated && companies.length !== maximumCompanies) fail();
  return Object.freeze({
    companies: Object.freeze(companies),
    cycle,
    promptAvailable: readBoolean(row.promptAvailable),
    truncated,
  });
}

/** The web door: read one Role's Searches. */
export function createAutonomousSourcingSearchesRepository(
  execute: AutonomousSourcingPersonaQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingSearchesPort {
  return Object.freeze({
    async loadAutonomousSourcingSearches(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingSearchesPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.cycle_json as "cycleJson",
            loaded.personas_json as "personasJson",
            loaded.prompt_available as "promptAvailable",
            loaded.truncated as "truncated"
          from private.load_autonomous_sourcing_searches(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, searchesKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (
            row.cycleJson !== null ||
            row.personasJson !== null ||
            row.promptAvailable !== null ||
            row.truncated !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readSearchesView(row),
        });
      } catch {
        throw createError();
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Worker: the doors around the gate, the claim, the paid attempt and its cost
// ---------------------------------------------------------------------------

const gateKeys = ["outcome", "promptVersionId"] as const;
const gateOutcomes = [
  "available",
  "unavailable",
  "stale",
  "not_found",
] as const;
const claimKeys = [
  "outcome",
  "cycleId",
  "claimToken",
  "leaseExpiresAt",
  "pendingJson",
] as const;
const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const pendingKeys = [
  "cyclePersonaId",
  "targetCompanyId",
  "attemptCount",
] as const;
const beginKeys = [
  "outcome",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "inputJson",
  "targetJson",
  "seniorityBand",
] as const;
const beginRefusals = [
  "invalid_request",
  "stale",
  "not_found",
  "already_settled",
  "not_enabled",
  "role_inactive",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const;
const inputKeys = [
  "roleTitle",
  "targetCompany",
  "roleBrain",
  "feedback",
] as const;
const feedbackKeys = [
  "previousPersona",
  "rejectClusters",
  "learnings",
] as const;
const previousPersonaKeys = [
  "employment",
  "titles",
  "locations",
  "experienceYears",
  "minTenureMonths",
  "education",
] as const;
const rejectClusterKeys = ["reason", "rejects", "ofRejects"] as const;
/** A persona has one cluster for each quick pick it can act on, at most. */
const maximumRejectClusters =
  autonomousSourcingPersonaRewriteReasonCodes.length;
const maximumRejects = 1_000_000;
const companyInputKeys = ["name", "domain"] as const;
const brainKeys = [
  "seniority",
  "locationRule",
  "targetBackground",
  "mustHave",
] as const;
const itemKeys = ["itemId", "text"] as const;
const targetKeys = [
  "targetCompanyId",
  "providerCompanyId",
  "sourceGroup",
] as const;
const completeKeys = [
  "outcome",
  "personaVersionId",
  "versionNumber",
  "rowStatus",
] as const;
const completeOutcomes = [
  "recorded",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;

function readGate(
  row: Readonly<Record<string, unknown>>,
): CheckAutonomousSourcingPersonaPromptPortResult {
  const outcome = readMember(row.outcome, gateOutcomes);
  if (outcome === "available") {
    return Object.freeze({
      outcome,
      promptVersionId: readUuid(row.promptVersionId),
    });
  }
  if (row.promptVersionId !== null) fail();
  return Object.freeze({ outcome });
}

function readPending(value: unknown): AutonomousSourcingPendingPersona {
  const record = readRecord(value, pendingKeys);
  return Object.freeze({
    attemptCount: readInteger(record.attemptCount, 0, 1),
    cyclePersonaId: readUuid(record.cyclePersonaId),
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingPersonaStagePortResult {
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    if (!Array.isArray(row.pendingJson)) fail();
    if (row.pendingJson.length > maximumPending) fail();
    const pending = row.pendingJson.map(readPending);
    if (
      new Set(pending.map((entry) => entry.cyclePersonaId)).size !==
        pending.length ||
      new Set(pending.map((entry) => entry.targetCompanyId)).size !==
        pending.length
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      cycleId: readUuid(row.cycleId),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pending: Object.freeze(pending),
    });
  }
  if (row.claimToken !== null || row.pendingJson !== null) fail();
  if (outcome === "busy") {
    readUuid(row.cycleId);
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  if (outcome === "stale") {
    readUuid(row.cycleId);
    return Object.freeze({ outcome });
  }
  if (row.cycleId !== null) fail();
  return Object.freeze({ outcome });
}

function readItems(
  value: unknown,
): readonly AutonomousSourcingPersonaBrainItem[] {
  if (!Array.isArray(value) || value.length > maximumItemsPerSection) fail();
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, itemKeys);
      const text = readNonEmptyString(record.text);
      if (codePointCount(text) > maximumItemTextLength) fail();
      return Object.freeze({ itemId: readUuid(record.itemId), text });
    }),
  );
}

function readPreviousPersona(
  value: unknown,
): AutonomousSourcingPersonaPrevious | null {
  if (value === null) return null;
  const record = readRecord(value, previousPersonaKeys);
  const years = readRecord(record.experienceYears, ["min", "max"]);
  const min = readInteger(years.min, 0, limits.experienceYearsMaximum);
  const max = readNullableInteger(
    years.max,
    min,
    limits.experienceYearsMaximum,
  );
  const education = readNullableString(record.education);
  if (education !== null) readLine(education, limits.educationLength);
  return Object.freeze({
    education,
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYears: Object.freeze({ max, min }),
    locations: readLines(
      record.locations,
      0,
      limits.locationsMaximum,
      limits.locationLength,
    ),
    minTenureMonths: readInteger(
      record.minTenureMonths,
      0,
      limits.minTenureMonthsMaximum,
    ),
    titles: readLines(
      record.titles,
      limits.titlesMinimum,
      limits.titlesMaximum,
      limits.titleLength,
    ),
  });
}

function readRejectClusters(
  value: unknown,
): readonly AutonomousSourcingPersonaRejectCluster[] {
  if (!Array.isArray(value) || value.length > maximumRejectClusters) fail();
  const seen = new Set<string>();
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, rejectClusterKeys);
      const reason = readMember(
        record.reason,
        autonomousSourcingPersonaRewriteReasonCodes,
      );
      const rejects = readInteger(record.rejects, 1, maximumRejects);
      const ofRejects = readInteger(record.ofRejects, rejects, maximumRejects);
      if (seen.has(reason)) fail();
      seen.add(reason);
      return Object.freeze({ ofRejects, reason, rejects });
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
    value.map((entry) => {
      const line = readNonEmptyString(entry);
      if (codePointCount(line) > autonomousSourcingLearningLineMaxLength)
        fail();
      return line;
    }),
  );
}

function readFeedback(
  value: unknown,
): AutonomousSourcingPersonaInput["feedback"] {
  const record = readRecord(value, feedbackKeys);
  return Object.freeze({
    learnings: readLearnings(record.learnings),
    previousPersona: readPreviousPersona(record.previousPersona),
    rejectClusters: readRejectClusters(record.rejectClusters),
  });
}

function readInput(value: unknown): AutonomousSourcingPersonaInput {
  const record = readRecord(value, inputKeys);
  const company = readRecord(record.targetCompany, companyInputKeys);
  const domain = readNullableString(company.domain);
  if (domain === "") fail();
  const brain = readRecord(record.roleBrain, brainKeys);
  return Object.freeze({
    feedback: readFeedback(record.feedback),
    roleBrain: Object.freeze({
      locationRule: readItems(brain.locationRule),
      mustHave: readItems(brain.mustHave),
      seniority: readItems(brain.seniority),
      targetBackground: readItems(brain.targetBackground),
    }),
    roleTitle: readNonEmptyString(record.roleTitle),
    targetCompany: Object.freeze({
      domain,
      name: readNonEmptyString(company.name),
    }),
  });
}

/** Null for a Role Brain version with no band; a band must be exactly valid. */
function readSeniorityBand(value: unknown): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) fail();
  return Object.freeze({
    levelMax: value.levelMax,
    levelMin: value.levelMin,
    yearsMax: value.yearsMax,
    yearsMin: value.yearsMin,
  });
}

function readBegin(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousSourcingPersonaPortResult {
  if (row.outcome !== "admitted") {
    const outcome = readMember(row.outcome, beginRefusals);
    for (const key of beginKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    fail();
  }
  const target = readRecord(row.targetJson, targetKeys);
  const providerCompanyId = readNonEmptyString(target.providerCompanyId);
  if (codePointCount(providerCompanyId) > 64) fail();
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: readInteger(row.attemptNumber, 1, 2),
    input: readInput(row.inputJson),
    jsonSchema: schema,
    model: readNonEmptyString(row.model),
    outcome: "admitted" as const,
    promptTemplate: readNonEmptyString(row.promptTemplate),
    promptVersionId: readUuid(row.promptVersionId),
    reasoningEffort: readNullableMember(row.reasoningEffort, reasoningEfforts),
    seniorityBand: readSeniorityBand(row.seniorityBand),
    target: Object.freeze({
      providerCompanyId,
      sourceGroup: readMember(
        target.sourceGroup,
        autonomousSourcingPersonaSourceGroups,
      ),
      targetCompanyId: readUuid(target.targetCompanyId),
    }),
  });
}

function readComplete(
  row: Readonly<Record<string, unknown>>,
): CompleteAutonomousSourcingPersonaPortResult {
  const outcome = readMember(row.outcome, completeOutcomes);
  if (outcome === "recorded" || outcome === "replayed") {
    const personaVersionId =
      row.personaVersionId === null ? null : readUuid(row.personaVersionId);
    const versionNumber = readNullableInteger(row.versionNumber, 1);
    // A version number goes with the version it numbers.
    if ((personaVersionId === null) !== (versionNumber === null)) fail();
    return Object.freeze({
      outcome,
      personaVersionId,
      rowStatus: readNullableMember(row.rowStatus, rowStatuses),
      versionNumber,
    });
  }
  if (
    row.personaVersionId !== null ||
    row.versionNumber !== null ||
    row.rowStatus !== null
  ) {
    fail();
  }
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

/** The operands of one completion, checked before anything is sent. */
function completeOperands(command: CompleteAutonomousSourcingPersonaCommand) {
  const outcome = requireMember(command.outcome, attemptOutcomes);
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(command.errorCode, doorFailureCodes);
  // A persona goes with a success and a provider code with a provider failure,
  // so the door never has to guess which one a caller meant.
  if ((command.persona !== null) !== (outcome === "succeeded")) {
    throw new Error();
  }
  if (
    (errorCode !== null) !==
    (outcome === "provider_failed" || outcome === "agent_unavailable")
  ) {
    throw new Error();
  }
  const cost = command.cost;
  const costStatus = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  const costMicroUsd =
    cost.status === "calculated"
      ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
      : null;
  return {
    aiRunId: requireUuid(command.aiRunId),
    costMicroUsd,
    costStatus,
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    personaJson:
      command.persona === null ? null : JSON.stringify(command.persona),
  };
}

/** The worker doors around the gate, the claim, the paid attempt and its cost. */
export function createAutonomousSourcingPersonaWorkerRepository(
  execute: AutonomousSourcingPersonaQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingPersonaWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    checkAutonomousSourcingPersonaPrompt: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select checked.outcome, checked.prompt_version_id as "promptVersionId"
          from private.check_autonomous_sourcing_persona_prompt(
            ${id}::pg_catalog.uuid) as checked
        `;
        return readGate(readSingleRow(rows, gateKeys));
      }),
    claimAutonomousSourcingPersonaStage: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select claimed.outcome, claimed.cycle_id as "cycleId",
            claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_persona_stage(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    beginAutonomousSourcingPersona: (
      command: BeginAutonomousSourcingPersonaCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const cyclePersonaId = requireUuid(command.cyclePersonaId);
        const rows = await execute`
          select begun.outcome, begun.ai_run_id as "aiRunId",
            begun.attempt_number as "attemptNumber",
            begun.prompt_version_id as "promptVersionId", begun.model,
            begun.prompt_template as "promptTemplate",
            begun.output_schema_json as "outputSchemaJson",
            begun.reasoning_effort as "reasoningEffort",
            begun.input_json as "inputJson", begun.target_json as "targetJson",
            begun.seniority_band_json as "seniorityBand"
          from private.begin_autonomous_sourcing_persona_v3(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${cyclePersonaId}::pg_catalog.uuid) as begun
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    completeAutonomousSourcingPersona: (
      command: CompleteAutonomousSourcingPersonaCommand,
    ) =>
      run(async () => {
        const operands = completeOperands(command);
        const rows = await execute`
          select completed.outcome,
            completed.persona_version_id as "personaVersionId",
            completed.version_number as "versionNumber",
            completed.row_status as "rowStatus"
          from private.complete_autonomous_sourcing_persona(
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.personaJson}::pg_catalog.jsonb,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as completed
        `;
        return readComplete(readSingleRow(rows, completeKeys));
      }),
  });
}
