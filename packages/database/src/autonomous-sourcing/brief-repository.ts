import type {
  AutonomousSourcingBriefInputsResult,
  AutonomousSourcingBriefSnapshotStore,
  AutonomousSourcingBriefSource,
  ReadAutonomousSourcingBriefSnapshotResult,
  SaveAutonomousSourcingBriefSnapshotCommand,
  SaveAutonomousSourcingBriefSnapshotResult,
} from "@provena/application";
import {
  autonomousSourcingBriefCompanyBrainSections,
  autonomousSourcingBriefFingerprint,
  autonomousSourcingBriefRoleBrainSections,
  autonomousSourcingBriefRoleBrainStates,
  autonomousSourcingBriefSourceKinds,
  isAutonomousSourcingBrief,
  isValidRoleBrainSeniorityBand,
  type AutonomousSourcingBriefCompanyBrainItem,
  type AutonomousSourcingBriefInputs,
  type AutonomousSourcingBriefRoleBrainItem,
  type AutonomousSourcingBriefSourcePointer,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingBriefQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const inputsKeys = ["outcome", "inputsJson"] as const;
const saveKeys = ["outcome", "briefId", "fingerprint", "wasCreated"] as const;
const readKeys = [
  "outcome",
  "briefJson",
  "fingerprint",
  "sourceJson",
  "createdAt",
] as const;
const documentKeys = [
  "role",
  "roleBrain",
  "companyBrain",
  "clientStage",
] as const;
const fingerprintPattern = /^[0-9a-f]{64}$/u;
/** What the inputs door cuts to: 50 items of a Role Brain section and 20 of a Company Brain section. */
const roleItemsMaximum = 50 * autonomousSourcingBriefRoleBrainSections.length;
const companyItemsMaximum =
  20 * autonomousSourcingBriefCompanyBrainSections.length;
const countMaximum = 32767;

function readInputsDocument(value: unknown): AutonomousSourcingBriefInputs {
  const document = readRecord(value, documentKeys);
  const role = readRecord(document.role, ["id", "companyId", "title"]);
  const roleBrain = readRecord(document.roleBrain, [
    "state",
    "versionId",
    "seniorityBand",
    "items",
  ]);
  const state = readMember(
    roleBrain.state,
    autonomousSourcingBriefRoleBrainStates,
  );
  const versionId = readNullableUuid(roleBrain.versionId);
  if (!Array.isArray(roleBrain.items)) fail();
  const roleItems = roleBrain.items as readonly unknown[];
  // Only an approved version has an id, a band and items; anything else carries none of them.
  if (state === "approved") {
    if (versionId === null) fail();
  } else if (
    versionId !== null ||
    roleBrain.seniorityBand !== null ||
    roleItems.length > 0
  ) {
    fail();
  }
  if (roleItems.length > roleItemsMaximum) fail();
  const seniorityBand = roleBrain.seniorityBand;
  if (seniorityBand !== null && !isValidRoleBrainSeniorityBand(seniorityBand)) {
    fail();
  }
  const items = roleItems.map((entry): AutonomousSourcingBriefRoleBrainItem => {
    const item = readRecord(entry, ["section", "sourceKey", "ordinal", "text"]);
    return {
      ordinal: readInteger(item.ordinal, 0),
      section: readMember(
        item.section,
        autonomousSourcingBriefRoleBrainSections,
      ),
      sourceKey: readNonEmptyString(item.sourceKey),
      text: readString(item.text),
    };
  });

  let companyBrain: AutonomousSourcingBriefInputs["companyBrain"] = null;
  if (document.companyBrain !== null) {
    const brain = readRecord(document.companyBrain, ["versionId", "items"]);
    if (!Array.isArray(brain.items)) fail();
    const entries = brain.items as readonly unknown[];
    if (entries.length > companyItemsMaximum) fail();
    companyBrain = {
      items: entries.map((entry): AutonomousSourcingBriefCompanyBrainItem => {
        const item = readRecord(entry, ["section", "ordinal", "text"]);
        return {
          ordinal: readInteger(item.ordinal, 0),
          section: readMember(
            item.section,
            autonomousSourcingBriefCompanyBrainSections,
          ),
          text: readString(item.text),
        };
      }),
      versionId: readUuid(brain.versionId),
    };
  }

  let clientStage: AutonomousSourcingBriefInputs["clientStage"] = null;
  if (document.clientStage !== null) {
    const stage = readRecord(document.clientStage, [
      "headcount",
      "latestRound",
      "fundingTotalUsd",
      "growthBasisPoints",
      "lockVersion",
    ]);
    clientStage = {
      fundingTotalUsd: readNullableInteger(stage.fundingTotalUsd, 0),
      growthBasisPoints: readNullableInteger(
        stage.growthBasisPoints,
        Number.MIN_SAFE_INTEGER,
      ),
      headcount: readNullableInteger(stage.headcount, 0),
      latestRound: readNullableString(stage.latestRound),
      lockVersion: readInteger(stage.lockVersion, 1),
    };
  }

  return {
    clientStage,
    companyBrain,
    role: {
      companyId: readUuid(role.companyId),
      id: readUuid(role.id),
      title: readNonEmptyString(role.title),
    },
    roleBrain: {
      items,
      seniorityBand:
        seniorityBand as AutonomousSourcingBriefInputs["roleBrain"]["seniorityBand"],
      state,
      versionId,
    },
  };
}

export function createAutonomousSourcingBriefRepository(
  execute: AutonomousSourcingBriefQueryExecutor,
  createError: () => Error,
): AutonomousSourcingBriefSource & AutonomousSourcingBriefSnapshotStore {
  return Object.freeze({
    async loadAutonomousSourcingBriefInputs(
      roleId: string,
    ): Promise<AutonomousSourcingBriefInputsResult> {
      try {
        const id = normalizeUuidInput(roleId);
        if (id === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.inputs_json as "inputsJson"
          from private.load_autonomous_sourcing_brief_inputs(${id}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, inputsKeys);
        const outcome = readMember(row.outcome, [
          "loaded",
          "role_not_found",
        ] as const);
        if (outcome === "role_not_found") {
          if (row.inputsJson !== null) throw new Error();
          return Object.freeze({ outcome });
        }
        const inputs = readInputsDocument(row.inputsJson);
        // The door answers for the Role it was asked about and no other.
        if (inputs.role.id !== id) throw new Error();
        return Object.freeze({ inputs, outcome });
      } catch {
        throw createError();
      }
    },
    async saveAutonomousSourcingBriefSnapshot(
      command: SaveAutonomousSourcingBriefSnapshotCommand,
    ): Promise<SaveAutonomousSourcingBriefSnapshotResult> {
      try {
        const roleId = normalizeUuidInput(command.roleId);
        const roleBrainVersionId = normalizeUuidInput(
          command.source.roleBrainVersionId,
        );
        const companyBrainVersionId = normalizeUuidInput(
          command.source.companyBrainVersionId,
        );
        if (
          roleId === null ||
          roleBrainVersionId === null ||
          companyBrainVersionId === null ||
          !(autonomousSourcingBriefSourceKinds as readonly string[]).includes(
            command.source.kind,
          ) ||
          !isAutonomousSourcingBrief(command.brief) ||
          !fingerprintPattern.test(command.fingerprint) ||
          (await autonomousSourcingBriefFingerprint(command.brief)) !==
            command.fingerprint
        ) {
          throw new Error();
        }
        const lockVersion = readInteger(
          command.source.clientStageLockVersion,
          1,
        );
        const dropped = readInteger(
          command.screening.protectedItemsDropped,
          0,
          countMaximum,
        );
        const replaced = readInteger(
          command.screening.careerStagePhrasesReplaced,
          0,
          countMaximum,
        );
        const overLimit = readInteger(
          command.screening.itemsOverLimit,
          0,
          countMaximum,
        );
        const rows = await execute`
          select saved.outcome, saved.brief_id as "briefId", saved.fingerprint,
            saved.was_created as "wasCreated"
          from private.save_autonomous_sourcing_brief(
            ${roleId}::pg_catalog.uuid, ${command.source.kind}::pg_catalog.text,
            ${roleBrainVersionId}::pg_catalog.uuid, ${companyBrainVersionId}::pg_catalog.uuid,
            ${BigInt(lockVersion)}::pg_catalog.int8,
            ${JSON.stringify(command.brief)}::pg_catalog.jsonb,
            ${command.fingerprint}::pg_catalog.text,
            ${dropped}::pg_catalog.int4, ${replaced}::pg_catalog.int4,
            ${overLimit}::pg_catalog.int4) as saved
        `;
        const row = readSingleRow(rows, saveKeys);
        const outcome = readMember(row.outcome, [
          "saved",
          "existing",
          "sources_changed",
          "role_not_found",
          "fingerprint_conflict",
          "invalid_request",
        ] as const);
        if (outcome === "saved" || outcome === "existing") {
          const briefId = readUuid(row.briefId);
          // Row and request agree on what was saved, and only a new row says it was created.
          if (
            row.fingerprint !== command.fingerprint ||
            row.wasCreated !== (outcome === "saved")
          ) {
            throw new Error();
          }
          return Object.freeze({
            briefId,
            fingerprint: command.fingerprint,
            outcome,
          });
        }
        if (
          row.briefId !== null ||
          row.fingerprint !== null ||
          row.wasCreated !== null
        ) {
          throw new Error();
        }
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    async readAutonomousSourcingBriefSnapshot(
      query: Readonly<{ briefId: string; roleId: string }>,
    ): Promise<ReadAutonomousSourcingBriefSnapshotResult> {
      try {
        const roleId = normalizeUuidInput(query.roleId);
        const briefId = normalizeUuidInput(query.briefId);
        if (roleId === null || briefId === null) throw new Error();
        const rows = await execute`
          select stored.outcome, stored.brief_json as "briefJson", stored.fingerprint,
            stored.source_json as "sourceJson", stored.created_at as "createdAt"
          from private.load_autonomous_sourcing_brief(
            ${roleId}::pg_catalog.uuid, ${briefId}::pg_catalog.uuid) as stored
        `;
        const row = readSingleRow(rows, readKeys);
        const outcome = readMember(row.outcome, [
          "loaded",
          "not_found",
        ] as const);
        if (outcome === "not_found") {
          if (
            row.briefJson !== null ||
            row.fingerprint !== null ||
            row.sourceJson !== null ||
            row.createdAt !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome });
        }
        const brief: unknown = row.briefJson;
        const fingerprint = readString(row.fingerprint);
        // A stored brief that is not a brief of this Role, or whose fingerprint is not the hash of
        // its content, is refused and never repaired.
        if (
          !isAutonomousSourcingBrief(brief) ||
          brief.role.id !== roleId ||
          !fingerprintPattern.test(fingerprint) ||
          (await autonomousSourcingBriefFingerprint(brief)) !== fingerprint
        ) {
          throw new Error();
        }
        const sourceRecord = readRecord(row.sourceJson, [
          "kind",
          "roleBrainVersionId",
          "companyBrainVersionId",
          "clientStageLockVersion",
        ]);
        const source: AutonomousSourcingBriefSourcePointer = {
          clientStageLockVersion: readInteger(
            sourceRecord.clientStageLockVersion,
            1,
          ),
          companyBrainVersionId: readUuid(sourceRecord.companyBrainVersionId),
          kind: readMember(
            sourceRecord.kind,
            autonomousSourcingBriefSourceKinds,
          ),
          roleBrainVersionId: readUuid(sourceRecord.roleBrainVersionId),
        };
        return Object.freeze({
          brief,
          briefId,
          createdAt: readDate(row.createdAt),
          fingerprint,
          outcome,
          roleId,
          source: Object.freeze(source),
        });
      } catch {
        throw createError();
      }
    },
  });
}
