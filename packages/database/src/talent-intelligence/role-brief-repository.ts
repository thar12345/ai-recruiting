import type {
  SetTalentRoleFunctionCommand,
  SetTalentRoleFunctionResult,
  TalentIntelligenceActor,
  TalentRoleBriefMemberPort,
  TalentRoleBriefSource,
} from "@provena/application";
import {
  isTalentFunctionKey,
  isValidRoleBrainSeniorityBand,
  type TalentFunctionKey,
  type TalentRoleBriefClientStage,
  type TalentRoleBriefInputs,
  type TalentRoleBriefItem,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type TalentRoleBriefQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const loadKeys = ["outcome", "inputsJson"] as const;
const setKeys = ["outcome", "functionKey", "lockVersion"] as const;
const inputKeys = [
  "roleId",
  "companyId",
  "companyName",
  "companyDomain",
  "roleTitle",
  "functionCorrection",
  "approved",
  "clientStage",
] as const;
const correctionKeys = ["functionKey", "lockVersion"] as const;
const approvedKeys = [
  "versionId",
  "versionNumber",
  "approvedAt",
  "seniorityBand",
  "mustHaves",
  "targetCompanies",
  "locationRules",
] as const;
const itemKeys = ["key", "text"] as const;
const stageKeys = [
  "headcount",
  "growthBasisPoints",
  "latestRound",
  "latestRoundOn",
  "fundingTotalUsd",
  "source",
] as const;
const stageSources = [
  "provider",
  "member",
] as const satisfies readonly TalentRoleBriefClientStage["source"][];
const roundPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const maximumItemsPerSection = 50;
const maximumItemCharacters = 5000;
const maximumInt4 = 2_147_483_647;
const maximumInt8Safe = Number.MAX_SAFE_INTEGER;

function fail(): never {
  throw new Error("Invalid talent role brief database result.");
}

function readFunctionKey(value: unknown): TalentFunctionKey {
  if (!isTalentFunctionKey(value)) fail();
  return value;
}

function readNullableFunctionKey(value: unknown): TalentFunctionKey | null {
  return value === null ? null : readFunctionKey(value);
}

function readNullDocument(value: unknown): void {
  if (value !== null) fail();
}

/**
 * Text as the table stores it: 1 to 5000 characters counted as code points, and not only spaces,
 * which the door leaves out.
 */
function readItems(value: unknown): readonly TalentRoleBriefItem[] {
  if (!Array.isArray(value) || value.length > maximumItemsPerSection) fail();
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, itemKeys);
      const key = readString(record.key);
      const text = readString(record.text);
      if (
        key === "" ||
        text === "" ||
        /^ +$/u.test(text) ||
        [...text].length > maximumItemCharacters
      ) {
        fail();
      }
      return Object.freeze({ key, text });
    }),
  );
}

function readCalendarDate(value: unknown): string {
  const text = readString(value);
  const parts = datePattern.exec(text);
  if (parts === null) fail();
  const [year, month, day] = [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail();
  }
  return text;
}

/** The client stage table's own checks: a row exists only once something about it is known. */
function readClientStage(value: unknown): TalentRoleBriefClientStage | null {
  if (value === null) return null;
  const record = readRecord(value, stageKeys);
  const headcount = readNullableInteger(record.headcount, 0, 10_000_000);
  const latestRound =
    record.latestRound === null ? null : readString(record.latestRound);
  const fundingTotalUsd = readNullableInteger(
    record.fundingTotalUsd,
    0,
    maximumInt8Safe,
  );
  if (
    (latestRound !== null && !roundPattern.test(latestRound)) ||
    (headcount === null && latestRound === null && fundingTotalUsd === null)
  ) {
    fail();
  }
  return Object.freeze({
    fundingTotalUsd,
    growthBasisPoints: readNullableInteger(
      record.growthBasisPoints,
      -10_000,
      100_000_000,
    ),
    headcount,
    latestRound,
    latestRoundOn:
      record.latestRoundOn === null
        ? null
        : readCalendarDate(record.latestRoundOn),
    source: readMember(record.source, stageSources),
  });
}

function readApproved(value: unknown): TalentRoleBriefInputs["approved"] {
  if (value === null) return null;
  const record = readRecord(value, approvedKeys);
  const band = record.seniorityBand;
  if (band !== null && !isValidRoleBrainSeniorityBand(band)) fail();
  return Object.freeze({
    locationRules: readItems(record.locationRules),
    mustHaves: readItems(record.mustHaves),
    seniorityBand: band === null ? null : Object.freeze({ ...band }),
    source: Object.freeze({
      approvedAt: new Date(readTimestampText(record.approvedAt)),
      kind: "role_brain" as const,
      versionId: readUuid(record.versionId),
      versionNumber: readInteger(record.versionNumber, 1, maximumInt4),
    }),
    targetCompanies: readItems(record.targetCompanies),
  });
}

function readCorrection(
  value: unknown,
): Readonly<{ functionKey: TalentFunctionKey; lockVersion: number }> | null {
  if (value === null) return null;
  const record = readRecord(value, correctionKeys);
  return Object.freeze({
    functionKey: readFunctionKey(record.functionKey),
    lockVersion: readInteger(record.lockVersion, 1),
  });
}

/**
 * The document is exactly what the door writes. A Member id anywhere in it is a key the readers do
 * not know, so it is refused rather than passed on.
 */
function readInputs(value: unknown, roleId: string) {
  const record = readRecord(value, inputKeys);
  const correction = readCorrection(record.functionCorrection);
  const inputsRoleId = readUuid(record.roleId);
  const companyName = readString(record.companyName);
  const roleTitle = readString(record.roleTitle);
  if (inputsRoleId !== roleId || companyName === "" || roleTitle === "") fail();
  const inputs: TalentRoleBriefInputs = Object.freeze({
    approved: readApproved(record.approved),
    clientStage: readClientStage(record.clientStage),
    companyDomain: readNullableString(record.companyDomain),
    companyId: readUuid(record.companyId),
    companyName,
    functionCorrection: correction === null ? null : correction.functionKey,
    roleId: inputsRoleId,
    roleTitle,
  });
  return {
    correctionLockVersion: correction === null ? 0 : correction.lockVersion,
    inputs,
  };
}

function readSet(
  row: Readonly<Record<string, unknown>>,
  command: SetTalentRoleFunctionCommand,
): SetTalentRoleFunctionResult {
  switch (row.outcome) {
    case "actor_forbidden":
    case "invalid_request":
    case "role_not_found":
      readNullDocument(row.functionKey);
      readNullDocument(row.lockVersion);
      return Object.freeze({ outcome: row.outcome });
    case "set": {
      const functionKey = readFunctionKey(row.functionKey);
      const lockVersion = readInteger(row.lockVersion, 1);
      if (
        functionKey !== command.functionKey ||
        lockVersion !== command.expectedLockVersion + 1
      ) {
        fail();
      }
      return Object.freeze({
        functionKey,
        lockVersion,
        outcome: "set" as const,
      });
    }
    case "cleared":
      readNullDocument(row.functionKey);
      if (
        command.functionKey !== null ||
        command.expectedLockVersion < 1 ||
        readInteger(row.lockVersion, 0, 0) !== 0
      ) {
        fail();
      }
      return Object.freeze({ outcome: "cleared" as const });
    case "unchanged":
    case "version_conflict": {
      const functionKey = readNullableFunctionKey(row.functionKey);
      const lockVersion = readInteger(row.lockVersion, 0);
      // No correction has version 0, and a correction has at least version 1.
      if ((functionKey === null) !== (lockVersion === 0)) fail();
      if (row.outcome === "unchanged") {
        if (functionKey !== command.functionKey) fail();
      } else if (lockVersion === command.expectedLockVersion) {
        fail();
      }
      return Object.freeze({ functionKey, lockVersion, outcome: row.outcome });
    }
    default:
      return fail();
  }
}

export function createTalentRoleBriefRepository(
  execute: TalentRoleBriefQueryExecutor,
  createError: () => Error,
): TalentRoleBriefSource & TalentRoleBriefMemberPort {
  return Object.freeze({
    async readTalentRoleBriefInputs(roleId: string) {
      try {
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (normalizedRoleId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.inputs_json as "inputsJson"
          from private.load_talent_role_brief_inputs(
            ${normalizedRoleId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (row.outcome === "role_not_found") {
          readNullDocument(row.inputsJson);
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          inputs: readInputs(row.inputsJson, normalizedRoleId).inputs,
          outcome: "found" as const,
        });
      } catch {
        throw createError();
      }
    },

    async readTalentRoleBriefInputsForMember(
      actor: TalentIntelligenceActor,
      roleId: string,
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (
          memberId === null ||
          authUserId === null ||
          normalizedRoleId === null
        ) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.inputs_json as "inputsJson"
          from private.load_talent_role_brief_inputs_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (row.outcome === "actor_forbidden") {
          readNullDocument(row.inputsJson);
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome === "role_not_found") {
          readNullDocument(row.inputsJson);
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        const read = readInputs(row.inputsJson, normalizedRoleId);
        return Object.freeze({
          correctionLockVersion: read.correctionLockVersion,
          inputs: read.inputs,
          outcome: "found" as const,
        });
      } catch {
        throw createError();
      }
    },

    async setTalentRoleFunction(
      actor: TalentIntelligenceActor,
      command: SetTalentRoleFunctionCommand,
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          correlationId === null ||
          !isRecord(command) ||
          (command.functionKey !== null &&
            !isTalentFunctionKey(command.functionKey)) ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error();
        }
        const rows = await execute`
          select saved.outcome, saved.function_key as "functionKey",
            saved.lock_version as "lockVersion"
          from private.set_talent_role_function(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.functionKey}::pg_catalog.text,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${correlationId}::pg_catalog.uuid) as saved
        `;
        return readSet(readSingleRow(rows, setKeys), command);
      } catch {
        throw createError();
      }
    },
  });
}
