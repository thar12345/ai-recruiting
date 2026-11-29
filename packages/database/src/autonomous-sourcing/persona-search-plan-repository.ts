import type {
  AutonomousSourcingPersonaSearchPlanInputs,
  AutonomousSourcingPersonaSearchPlanPersonaInputs,
  AutonomousSourcingPersonaSearchPlanPort,
  AutonomousSourcingPersonaSearchPlanSourceCompany,
  AutonomousSourcingPersonaSearchPlanSummary,
  LoadAutonomousSourcingPersonaSearchPlanInputsResult,
  SaveAutonomousSourcingPersonaSearchPlanCommand,
  SaveAutonomousSourcingPersonaSearchPlanResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingPersonaSearchCompanySkipReasons,
  autonomousSourcingPersonaSearchPlanLimits,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingPersonaSearchPlanRefusals,
  autonomousSourcingPersonaSearchPlanSaveOutcomes,
  autonomousSourcingPersonaSearchPlanStops,
  autonomousSourcingRolePersonaLimits,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingPersonaSearchPlanQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const loadKeys = ["outcome", "inputsJson", "summaryJson"] as const;
const saveKeys = [
  "outcome",
  "refusalCode",
  "plannedCount",
  "notSentCount",
  "stopReason",
  "exhaustedPersonaIds",
] as const;
const inputsKeys = [
  "cycleId",
  "roleId",
  "limits",
  "numResults",
  "reserveMicroUsd",
  "headroom",
  "exhaustedFingerprints",
  "personas",
] as const;
const limitsKeys = [
  "searchesMax",
  "marketSearchesPerPersona",
  "marketSpendShareMaxPercent",
] as const;
const headroomKeys = ["cycleMicroUsd", "monthMicroUsd"] as const;
const personaKeys = [
  "personaId",
  "versionId",
  "approvedCount",
  "rejectedCount",
  "createdAt",
  "exhausted",
  "titles",
  "employment",
  "locations",
  "sourceCompanies",
] as const;
const companyKeys = [
  "targetCompanyId",
  "name",
  "domain",
  "listPosition",
  "skipReason",
] as const;
const summaryKeys = [
  "plannedCount",
  "notSentCount",
  "stopReason",
  "exhaustedPersonaIds",
] as const;

const limits = autonomousSourcingRolePersonaLimits;
const rowsMaximum = autonomousSourcingPersonaSearchPlanLimits.rowsMaximum;
const personasMaximum =
  autonomousSourcingPersonaSearchPlanLimits.personasMaximum;
/** A persona version names at most fifty source companies, the ceiling of the store's check. */
const sourceCompaniesMaximum = 50;
const exhaustedFingerprintsMaximum = 100_000;
const countMaximum = 2_147_483_647;
const fingerprintPattern = /^[0-9a-f]{64}$/u;
/** A UTC time of fixed width, so that text order is time order. */
const createdAtPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

function readUniqueUuids(value: unknown, maximum: number): readonly string[] {
  const ids = readArray(value, maximum).map(readUuid);
  if (new Set(ids).size !== ids.length) fail();
  return Object.freeze(ids);
}

function readTextList(
  value: unknown,
  minimum: number,
  maximum: number,
): readonly string[] {
  const entries = readArray(value, maximum);
  if (entries.length < minimum) fail();
  return Object.freeze(entries.map(readNonEmptyString));
}

function readSourceCompany(
  value: unknown,
): AutonomousSourcingPersonaSearchPlanSourceCompany {
  const record = readRecord(value, companyKeys);
  return Object.freeze({
    domain: readNullableString(record.domain),
    listPosition: readInteger(record.listPosition, 1, countMaximum),
    name: readNonEmptyString(record.name),
    skipReason: readNullableMember(
      record.skipReason,
      autonomousSourcingPersonaSearchCompanySkipReasons,
    ),
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readPersona(
  value: unknown,
): AutonomousSourcingPersonaSearchPlanPersonaInputs {
  const record = readRecord(value, personaKeys);
  const createdAt = readNonEmptyString(record.createdAt);
  if (!createdAtPattern.test(createdAt)) fail();
  const sourceCompanies = readArray(
    record.sourceCompanies,
    sourceCompaniesMaximum,
  ).map(readSourceCompany);
  if (
    new Set(sourceCompanies.map(({ targetCompanyId }) => targetCompanyId))
      .size !== sourceCompanies.length
  ) {
    fail();
  }
  return Object.freeze({
    approvedCount: readInteger(record.approvedCount, 0, countMaximum),
    createdAt,
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    exhausted: readBoolean(record.exhausted),
    locations: Object.freeze(
      readArray(record.locations, limits.locationsMaximum).map(
        readNonEmptyString,
      ),
    ),
    personaId: readUuid(record.personaId),
    rejectedCount: readInteger(record.rejectedCount, 0, countMaximum),
    sourceCompanies: Object.freeze(sourceCompanies),
    titles: readTextList(
      record.titles,
      limits.titlesMinimum,
      limits.titlesMaximum,
    ),
    versionId: readUuid(record.versionId),
  });
}

/** The planner's inputs, read key by key; anything but exactly the documented keys is refused. */
export function readAutonomousSourcingPersonaSearchPlanInputs(
  value: unknown,
  cycleId: string,
): AutonomousSourcingPersonaSearchPlanInputs {
  const record = readRecord(value, inputsKeys);
  if (readUuid(record.cycleId) !== cycleId) fail();
  const limitsRecord = readRecord(record.limits, limitsKeys);
  const headroomRecord = readRecord(record.headroom, headroomKeys);
  const exhaustedFingerprints = readArray(
    record.exhaustedFingerprints,
    exhaustedFingerprintsMaximum,
  ).map((entry) => {
    const fingerprint = readNonEmptyString(entry);
    if (!fingerprintPattern.test(fingerprint)) fail();
    return fingerprint;
  });
  if (new Set(exhaustedFingerprints).size !== exhaustedFingerprints.length) {
    fail();
  }
  const personas = readArray(record.personas, personasMaximum).map(readPersona);
  if (
    new Set(personas.map(({ personaId }) => personaId)).size !==
      personas.length ||
    new Set(personas.map(({ versionId }) => versionId)).size !== personas.length
  ) {
    fail();
  }
  return Object.freeze({
    cycleId,
    exhaustedFingerprints: Object.freeze(exhaustedFingerprints),
    headroom: Object.freeze({
      cycleMicroUsd: readInteger(
        headroomRecord.cycleMicroUsd,
        Number.MIN_SAFE_INTEGER,
      ),
      monthMicroUsd: readInteger(
        headroomRecord.monthMicroUsd,
        Number.MIN_SAFE_INTEGER,
      ),
    }),
    limits: Object.freeze({
      marketSearchesPerPersona: readInteger(
        limitsRecord.marketSearchesPerPersona,
        0,
        5,
      ),
      marketSpendShareMaxPercent: readInteger(
        limitsRecord.marketSpendShareMaxPercent,
        0,
        100,
      ),
      searchesMax: readInteger(limitsRecord.searchesMax, 1, 200),
    }),
    numResults: readInteger(record.numResults, 1, 100),
    personas: Object.freeze(personas),
    reserveMicroUsd: readInteger(record.reserveMicroUsd, 0),
    roleId: readUuid(record.roleId),
  });
}

function readSummary(
  record: Readonly<Record<string, unknown>>,
): AutonomousSourcingPersonaSearchPlanSummary {
  return Object.freeze({
    exhaustedPersonaIds: readUniqueUuids(
      record.exhaustedPersonaIds,
      personasMaximum,
    ),
    notSentCount: readInteger(record.notSentCount, 0, rowsMaximum),
    plannedCount: readInteger(record.plannedCount, 0, rowsMaximum),
    stopReason: readNullableMember(
      record.stopReason,
      autonomousSourcingPersonaSearchPlanStops,
    ),
  });
}

export function createAutonomousSourcingPersonaSearchPlanRepository(
  execute: AutonomousSourcingPersonaSearchPlanQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaSearchPlanPort {
  return Object.freeze({
    async loadAutonomousSourcingPersonaSearchPlanInputs(
      cycleId: string,
    ): Promise<LoadAutonomousSourcingPersonaSearchPlanInputsResult> {
      try {
        const normalizedCycleId = normalizeUuidInput(cycleId);
        if (normalizedCycleId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.inputs_json as "inputsJson",
            answer.summary_json as "summaryJson"
          from private.load_autonomous_sourcing_persona_search_plan_inputs(
            ${normalizedCycleId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, loadKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaSearchPlanLoadOutcomes,
        );
        if (outcome === "loaded") {
          if (row.summaryJson !== null) throw new Error();
          return Object.freeze({
            inputs: readAutonomousSourcingPersonaSearchPlanInputs(
              row.inputsJson,
              normalizedCycleId,
            ),
            outcome,
          });
        }
        if (row.inputsJson !== null) throw new Error();
        if (outcome === "already_planned") {
          return Object.freeze({
            outcome,
            summary: readSummary(readRecord(row.summaryJson, summaryKeys)),
          });
        }
        if (row.summaryJson !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    async saveAutonomousSourcingPersonaSearchPlan(
      command: SaveAutonomousSourcingPersonaSearchPlanCommand,
    ): Promise<SaveAutonomousSourcingPersonaSearchPlanResult> {
      try {
        const cycleId = normalizeUuidInput(command.cycleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (cycleId === null || correlationId === null) throw new Error();
        const document = {
          personas: command.plan.personas.map((persona) => ({
            counts: {
              companiesSkipped: persona.counts.companiesSkipped,
              companySearchesPlanned: persona.counts.companySearchesPlanned,
              duplicatesSkipped: persona.counts.duplicatesSkipped,
              marketSearchesPlanned: persona.counts.marketSearchesPlanned,
              pairsExhausted: persona.counts.pairsExhausted,
              queriesRefused: persona.counts.queriesRefused,
              variantsSkippedLowYield: persona.counts.variantsSkippedLowYield,
            },
            personaId: persona.personaId.toLowerCase(),
            rank: persona.rank,
            status: persona.status,
            versionId: persona.versionId.toLowerCase(),
          })),
          searches: command.plan.searches.map((search) => ({
            failureReason: search.failureReason,
            fingerprint: search.fingerprint,
            ordinal: search.ordinal,
            personaId: search.personaId.toLowerCase(),
            queryText: search.queryText,
            scope: search.scope,
            status: search.status,
            targetCompanyId:
              search.targetCompanyId === null
                ? null
                : search.targetCompanyId.toLowerCase(),
            variantIndex: search.variantIndex,
            variantKind: search.variantKind,
            versionId: search.versionId.toLowerCase(),
          })),
          stopReason: command.plan.stopReason,
        };
        const rows = await execute`
          select answer.outcome, answer.refusal_code as "refusalCode",
            answer.planned_count as "plannedCount", answer.not_sent_count as "notSentCount",
            answer.stop_reason as "stopReason",
            answer.exhausted_persona_ids as "exhaustedPersonaIds"
          from private.plan_autonomous_sourcing_persona_searches(
            ${cycleId}::pg_catalog.uuid, ${JSON.stringify(document)}::pg_catalog.jsonb,
            ${correlationId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, saveKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaSearchPlanSaveOutcomes,
        );
        if (outcome === "planned" || outcome === "replayed") {
          if (row.refusalCode !== null) throw new Error();
          return Object.freeze({
            outcome,
            summary: readSummary({
              exhaustedPersonaIds: row.exhaustedPersonaIds,
              notSentCount: row.notSentCount,
              plannedCount: row.plannedCount,
              stopReason: row.stopReason,
            }),
          });
        }
        if (
          row.plannedCount !== null ||
          row.notSentCount !== null ||
          row.stopReason !== null ||
          row.exhaustedPersonaIds !== null
        ) {
          throw new Error();
        }
        if (outcome === "refused") {
          return Object.freeze({
            outcome,
            refusalCode: readMember(
              row.refusalCode,
              autonomousSourcingPersonaSearchPlanRefusals,
            ),
          });
        }
        if (row.refusalCode !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
  });
}
