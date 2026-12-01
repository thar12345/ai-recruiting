import type {
  SaveTalentIntelligencePolicyCommand,
  SaveTalentIntelligencePolicyResult,
  TalentIntelligenceActor,
  TalentIntelligenceCurrentPolicy,
  TalentIntelligencePolicyOrigin,
  TalentIntelligencePolicyPort,
  TalentIntelligencePolicySaveProblem,
} from "@provena/application";
import {
  checkTalentIntelligencePolicySettings,
  talentIntelligencePolicyProblemCodes,
  talentIntelligencePolicyReasonMaximum,
  talentIntelligencePolicyRequestProblemCodes,
  talentIntelligencePolicySettingKeys,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableInteger,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type TalentIntelligencePolicyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const loadKeys = ["outcome", "policyJson"] as const;
const saveKeys = [
  "outcome",
  "versionNumber",
  "policyVersionId",
  "changedKeys",
  "problems",
] as const;
const policyKeys = [
  "policyVersionId",
  "versionNumber",
  "origin",
  "changedAt",
  "reason",
  "settings",
] as const;
const problemKeys = ["setting", "code", "minimum", "maximum"] as const;
const origins = [
  "migration",
  "member",
] as const satisfies readonly TalentIntelligencePolicyOrigin[];
const problemCodes = [
  ...talentIntelligencePolicyProblemCodes,
  ...talentIntelligencePolicyRequestProblemCodes,
] as const;
const maximumInt4 = 2_147_483_647;

function fail(): never {
  throw new Error("Invalid talent intelligence policy database result.");
}

/**
 * Code points, as the database counts characters: `String.length` counts UTF-16 units and would
 * refuse a reason of 1000 emoji the table accepts.
 */
function codePointCount(text: string): number {
  return [...text].length;
}

function readReason(
  value: unknown,
  origin: TalentIntelligencePolicyOrigin,
): string | null {
  // The seeded version has no reason and a Member's version always has one.
  if (origin === "migration") {
    if (value !== null) fail();
    return null;
  }
  // The table's check strips spaces only (btrim), so a newline, tab or no-break space at either end is valid.
  if (
    typeof value !== "string" ||
    value === "" ||
    value.startsWith(" ") ||
    value.endsWith(" ") ||
    codePointCount(value) > talentIntelligencePolicyReasonMaximum
  ) {
    fail();
  }
  return value;
}

/**
 * The settings document's keys are exactly the catalogue's and every value is inside its limits: a
 * document outside them is not a version the save door could have written, so it is refused rather
 * than shown as the settings in force.
 */
function readSettings(value: unknown): Readonly<Record<string, number>> {
  const record = readRecord(value, talentIntelligencePolicySettingKeys);
  if (
    checkTalentIntelligencePolicySettings(record, { complete: true }).length > 0
  ) {
    fail();
  }
  const settings: Record<string, number> = {};
  for (const key of talentIntelligencePolicySettingKeys) {
    settings[key] = readInteger(record[key], 0);
  }
  return Object.freeze(settings);
}

function readPolicy(value: unknown): TalentIntelligenceCurrentPolicy {
  const record = readRecord(value, policyKeys);
  const origin = readMember(record.origin, origins);
  return Object.freeze({
    changedAt: new Date(readTimestampText(record.changedAt)),
    origin,
    policyVersionId: readUuid(record.policyVersionId),
    reason: readReason(record.reason, origin),
    settings: readSettings(record.settings),
    versionNumber: readInteger(record.versionNumber, 1, maximumInt4),
  });
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readProblems(
  value: unknown,
): readonly TalentIntelligencePolicySaveProblem[] {
  if (!Array.isArray(value) || value.length === 0) fail();
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, problemKeys);
      return Object.freeze({
        code: readMember(record.code, problemCodes),
        maximum: readNullableInteger(record.maximum, 0),
        minimum: readNullableInteger(record.minimum, 0),
        setting: readString(record.setting),
      });
    }),
  );
}

function readChangedKeys(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) fail();
  const keys = value.map((key) =>
    readMember(key, talentIntelligencePolicySettingKeys),
  );
  if (new Set(keys).size !== keys.length) fail();
  return Object.freeze(keys);
}

function readSaved(
  row: Readonly<Record<string, unknown>>,
): SaveTalentIntelligencePolicyResult {
  switch (row.outcome) {
    case "actor_forbidden":
      readNull(row.versionNumber);
      readNull(row.policyVersionId);
      readNull(row.changedKeys);
      readNull(row.problems);
      return Object.freeze({ outcome: "actor_forbidden" as const });
    case "invalid_request":
      readNull(row.versionNumber);
      readNull(row.policyVersionId);
      readNull(row.changedKeys);
      return Object.freeze({
        outcome: "invalid_request" as const,
        problems: readProblems(row.problems),
      });
    case "changed":
      readNull(row.problems);
      return Object.freeze({
        changedKeys: readChangedKeys(row.changedKeys),
        outcome: "changed" as const,
        policyVersionId: readUuid(row.policyVersionId),
        // The seeded version is 1, so the first version a Member saves is 2.
        versionNumber: readInteger(row.versionNumber, 2, maximumInt4),
      });
    case "unchanged":
      readNull(row.problems);
      if (!Array.isArray(row.changedKeys) || row.changedKeys.length !== 0) {
        fail();
      }
      return Object.freeze({
        outcome: "unchanged" as const,
        policyVersionId: readUuid(row.policyVersionId),
        versionNumber: readInteger(row.versionNumber, 1, maximumInt4),
      });
    case "version_conflict":
      readNull(row.changedKeys);
      readNull(row.problems);
      return Object.freeze({
        outcome: "version_conflict" as const,
        policyVersionId: readUuid(row.policyVersionId),
        versionNumber: readInteger(row.versionNumber, 1, maximumInt4),
      });
    default:
      return fail();
  }
}

export function createTalentIntelligencePolicyRepository(
  execute: TalentIntelligencePolicyQueryExecutor,
  createError: () => Error,
): TalentIntelligencePolicyPort {
  return Object.freeze({
    async loadTalentIntelligencePolicy(actor: TalentIntelligenceActor) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.policy_json as "policyJson"
          from private.load_talent_intelligence_policy(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (row.outcome === "actor_forbidden") {
          if (row.policyJson !== null) throw new Error();
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          policy: readPolicy(row.policyJson),
        });
      } catch {
        throw createError();
      }
    },

    async saveTalentIntelligencePolicy(
      actor: TalentIntelligenceActor,
      command: SaveTalentIntelligencePolicyCommand,
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedVersion) ||
          Math.abs(command.expectedVersion) > maximumInt4 ||
          typeof command.reason !== "string" ||
          !isRecord(command.changes)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select saved.outcome, saved.version_number as "versionNumber",
            saved.policy_version_id as "policyVersionId",
            saved.changed_keys as "changedKeys", saved.problems
          from private.save_talent_intelligence_policy(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${command.expectedVersion}::pg_catalog.int4,
            ${JSON.stringify(command.changes)}::pg_catalog.jsonb,
            ${command.reason}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid) as saved
        `;
        return readSaved(readSingleRow(rows, saveKeys));
      } catch {
        throw createError();
      }
    },
  });
}
