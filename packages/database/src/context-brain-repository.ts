import type {
  ContextBrainItemDocument,
  ContextBrainPort,
  ContextBrainPublishPortResult,
  ContextBrainSectionState,
  ContextBrainSummary,
  ContextBrainVersionDocument,
  ContextBrainVersionEntry,
  ListContextBrainVersionsResult,
  LoadContextBrainForBuildResult,
  LoadContextBrainResult,
} from "@provena/application";
import {
  contextBrainCompanySections,
  contextBrainCoverages,
  contextBrainEvidenceKinds,
  contextBrainEvidencePerItemMaximum,
  contextBrainInvalidVersionReasons,
  contextBrainItemOrigins,
  contextBrainItemsPerSectionMaximum,
  contextBrainRoleSections,
  contextBrainScopes,
  contextBrainVersionListMaximum,
  contextBrainVersionNumberMaximum,
  contextBrainVersionSources,
  isContextBrainStableKey,
  isValidRoleBrainSeniorityBand,
  type ContextBrainEvidenceRow,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNull,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const allSections = [
  ...contextBrainCompanySections,
  ...contextBrainRoleSections,
] as const;
const evidenceRowKeys = [
  "position",
  "kind",
  "contextItemId",
  "segmentPosition",
  "quote",
  "webUrl",
  "webTitle",
  "webPublisher",
  "memberId",
] as const;
const itemKeys = [
  "id",
  "sectionKey",
  "position",
  "text",
  "origin",
  "stableKey",
  "pinned",
  "evidence",
] as const;
const versionKeys = [
  "id",
  "versionNumber",
  "source",
  "aiRunId",
  "buildId",
  "replacesVersionId",
  "restoredFromVersionId",
  "createdByMemberId",
  "createdAt",
  "withdrawn",
  "seniorityBand",
  "sections",
  "items",
] as const;
const brainKeys = [
  "id",
  "scope",
  "companyId",
  "roleId",
  "lockVersion",
] as const;
const entryKeys = [
  "id",
  "versionNumber",
  "source",
  "createdAt",
  "createdByMemberId",
  "aiRunId",
  "buildId",
  "replacesVersionId",
  "restoredFromVersionId",
  "withdrawn",
  "current",
  "itemCount",
  "coveredSectionCount",
] as const;
const publishBareOutcomes = [
  "not_found",
  "company_archived",
  "role_archived",
  "invalid_request",
] as const;
const readBareOutcomes = [
  "not_built",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const;
const buildBareOutcomes = ["not_found", "invalid_request"] as const;

/** The most items a version holds: every section of the larger scope, full. */
const itemsMaximum =
  contextBrainRoleSections.length * contextBrainItemsPerSectionMaximum;
const lockVersionMaximum = Number.MAX_SAFE_INTEGER;

function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function identifier(value: unknown): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

function nullableIdentifier(value: unknown): string | null {
  return value === null ? null : identifier(value);
}

function array(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value;
}

function readSectionState(value: unknown): ContextBrainSectionState {
  const row = readRecord(value, ["sectionKey", "coverage"]);
  return {
    sectionKey: readMember(row.sectionKey, allSections),
    coverage: readMember(row.coverage, contextBrainCoverages),
  };
}

function readEvidenceRow(value: unknown): ContextBrainEvidenceRow {
  const row = readRecord(value, evidenceRowKeys);
  const position = readInteger(
    row.position,
    1,
    contextBrainEvidencePerItemMaximum,
  );
  const kind = readMember(row.kind, contextBrainEvidenceKinds);
  if (kind === "context_segment")
    return {
      position,
      kind,
      contextItemId: readUuid(row.contextItemId),
      segmentPosition: readInteger(row.segmentPosition, 1),
      quote: readNonEmptyString(row.quote),
      webUrl: readNull(row.webUrl),
      webTitle: readNull(row.webTitle),
      webPublisher: readNull(row.webPublisher),
      memberId: readNull(row.memberId),
    };
  if (kind === "web_source")
    return {
      position,
      kind,
      contextItemId: readNull(row.contextItemId),
      segmentPosition: readNull(row.segmentPosition),
      quote: readNull(row.quote),
      webUrl: readNonEmptyString(row.webUrl),
      webTitle: readNonEmptyString(row.webTitle),
      webPublisher: readNonEmptyString(row.webPublisher),
      memberId: readNull(row.memberId),
    };
  return {
    position,
    kind,
    contextItemId: readNull(row.contextItemId),
    segmentPosition: readNull(row.segmentPosition),
    quote: readNull(row.quote),
    webUrl: readNull(row.webUrl),
    webTitle: readNull(row.webTitle),
    webPublisher: readNull(row.webPublisher),
    memberId: readUuid(row.memberId),
  };
}

function readStableKey(value: unknown): string {
  if (!isContextBrainStableKey(value)) fail();
  return value;
}

function readItem(value: unknown): ContextBrainItemDocument {
  const row = readRecord(value, itemKeys);
  const evidence = array(row.evidence, contextBrainEvidencePerItemMaximum).map(
    readEvidenceRow,
  );
  if (evidence.length === 0) fail();
  return {
    id: readUuid(row.id),
    sectionKey: readMember(row.sectionKey, allSections),
    position: readInteger(row.position, 1, contextBrainItemsPerSectionMaximum),
    text: readNonEmptyString(row.text),
    origin: readMember(row.origin, contextBrainItemOrigins),
    stableKey: readStableKey(row.stableKey),
    pinned: readBoolean(row.pinned),
    evidence,
  };
}

function readBand(value: unknown): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) fail();
  return {
    levelMin: value.levelMin,
    levelMax: value.levelMax,
    yearsMin: value.yearsMin,
    yearsMax: value.yearsMax,
  };
}

function readVersion(value: unknown): ContextBrainVersionDocument {
  const row = readRecord(value, versionKeys);
  return {
    id: readUuid(row.id),
    versionNumber: readInteger(row.versionNumber, 1),
    source: readMember(row.source, contextBrainVersionSources),
    aiRunId: readNullableUuid(row.aiRunId),
    buildId: readNullableUuid(row.buildId),
    replacesVersionId: readNullableUuid(row.replacesVersionId),
    restoredFromVersionId: readNullableUuid(row.restoredFromVersionId),
    createdByMemberId: readNullableUuid(row.createdByMemberId),
    createdAt: readTimestampText(row.createdAt),
    withdrawn: readBoolean(row.withdrawn),
    seniorityBand: readBand(row.seniorityBand),
    sections: array(row.sections, allSections.length).map(readSectionState),
    items: array(row.items, itemsMaximum).map(readItem),
  };
}

/** A stored version as the build doors return it, with the same strict reader as the Brain reads. */
export function readContextBrainVersionDocument(
  value: unknown,
): ContextBrainVersionDocument {
  return readVersion(value);
}

function readBrain(value: unknown): ContextBrainSummary {
  const row = readRecord(value, brainKeys);
  return {
    id: readUuid(row.id),
    scope: readMember(row.scope, contextBrainScopes),
    companyId: readUuid(row.companyId),
    roleId: readNullableUuid(row.roleId),
    lockVersion: readInteger(row.lockVersion, 0, lockVersionMaximum),
  };
}

function readEntry(value: unknown): ContextBrainVersionEntry {
  const row = readRecord(value, entryKeys);
  return {
    id: readUuid(row.id),
    versionNumber: readInteger(row.versionNumber, 1),
    source: readMember(row.source, contextBrainVersionSources),
    createdAt: readTimestampText(row.createdAt),
    createdByMemberId: readNullableUuid(row.createdByMemberId),
    aiRunId: readNullableUuid(row.aiRunId),
    buildId: readNullableUuid(row.buildId),
    replacesVersionId: readNullableUuid(row.replacesVersionId),
    restoredFromVersionId: readNullableUuid(row.restoredFromVersionId),
    withdrawn: readBoolean(row.withdrawn),
    current: readBoolean(row.current),
    itemCount: readInteger(row.itemCount, 1, itemsMaximum),
    coveredSectionCount: readInteger(
      row.coveredSectionCount,
      0,
      allSections.length,
    ),
  };
}

function publishResult(value: unknown): ContextBrainPublishPortResult {
  const outcome = outcomeOf(value);
  if (outcome === "published") {
    const row = readRecord(value, [
      "outcome",
      "brainId",
      "versionId",
      "versionNumber",
      "lockVersion",
    ]);
    return {
      outcome,
      brainId: readUuid(row.brainId),
      versionId: readUuid(row.versionId),
      versionNumber: readInteger(row.versionNumber, 1),
      lockVersion: readInteger(row.lockVersion, 1, lockVersionMaximum),
    };
  }
  if (outcome === "unchanged") {
    const row = readRecord(value, [
      "outcome",
      "versionId",
      "versionNumber",
      "lockVersion",
    ]);
    return {
      outcome,
      versionId: readUuid(row.versionId),
      versionNumber: readInteger(row.versionNumber, 1),
      lockVersion: readInteger(row.lockVersion, 1, lockVersionMaximum),
    };
  }
  if (outcome === "replayed") {
    const row = readRecord(value, ["outcome", "versionId", "versionNumber"]);
    return {
      outcome,
      versionId: readUuid(row.versionId),
      versionNumber: readInteger(row.versionNumber, 1),
    };
  }
  if (outcome === "stale") {
    const row = readRecord(value, ["outcome", "lockVersion"]);
    return {
      outcome,
      lockVersion: readInteger(row.lockVersion, 0, lockVersionMaximum),
    };
  }
  if (outcome === "invalid_version") {
    const withItem =
      typeof value === "object" && value !== null && "itemIndex" in value;
    const row = readRecord(
      value,
      withItem ? ["outcome", "reason", "itemIndex"] : ["outcome", "reason"],
    );
    return {
      outcome,
      reason: readMember(row.reason, contextBrainInvalidVersionReasons),
      itemIndex: withItem
        ? readInteger(row.itemIndex, 0, itemsMaximum - 1)
        : null,
    };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      publishBareOutcomes,
    ),
  };
}

function loadResult(value: unknown): LoadContextBrainResult {
  if (outcomeOf(value) === "found") {
    const row = readRecord(value, [
      "outcome",
      "brain",
      "version",
      "comparedWithVersionId",
      "newStableKeys",
    ]);
    return {
      outcome: "found",
      brain: readBrain(row.brain),
      version: readVersion(row.version),
      comparedWithVersionId: readNullableUuid(row.comparedWithVersionId),
      newStableKeys: array(row.newStableKeys, itemsMaximum).map(readStableKey),
    };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      readBareOutcomes,
    ),
  };
}

function listResult(value: unknown): ListContextBrainVersionsResult {
  if (outcomeOf(value) === "listed") {
    const row = readRecord(value, ["outcome", "versions", "hasMore"]);
    return {
      outcome: "listed",
      versions: array(row.versions, contextBrainVersionListMaximum).map(
        readEntry,
      ),
      hasMore: readBoolean(row.hasMore),
    };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      readBareOutcomes,
    ),
  };
}

function buildResult(value: unknown): LoadContextBrainForBuildResult {
  const outcome = outcomeOf(value);
  if (outcome === "found") {
    const row = readRecord(value, ["outcome", "brain", "version"]);
    return {
      outcome,
      brain: readBrain(row.brain),
      version: readVersion(row.version),
    };
  }
  if (outcome === "not_built") {
    const row = readRecord(value, ["outcome", "lockVersion"]);
    return {
      outcome,
      lockVersion: readInteger(row.lockVersion, 0, lockVersionMaximum),
    };
  }
  return {
    outcome: readMember(
      readRecord(value, ["outcome"]).outcome,
      buildBareOutcomes,
    ),
  };
}

function evidenceJson(row: ContextBrainEvidenceRow): ContextBrainEvidenceRow {
  return {
    position: row.position,
    kind: row.kind,
    contextItemId: row.contextItemId,
    segmentPosition: row.segmentPosition,
    quote: row.quote,
    webUrl: row.webUrl,
    webTitle: row.webTitle,
    webPublisher: row.webPublisher,
    memberId: row.memberId,
  };
}

/**
 * The Brain doors: the worker publishes a composed version and reads the current one for the next
 * build, and the web runtime reads the current version and lists versions. Payloads go to the
 * database as bound parameters and come back as closed outcomes; the reads return item text,
 * quotes and web titles to the caller and nothing else does. Every reader checks each key, so an
 * unknown outcome or a drifted shape fails closed. Every failure, whatever PostgreSQL said,
 * becomes the caller's fixed error with no cause attached, because a constraint failure can quote
 * the row it refused.
 */
export function createContextBrainRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ContextBrainPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    publishContextBrainVersion: (command) =>
      run(async () => {
        if (
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        )
          fail();
        const sections = JSON.stringify(
          command.sections.map((section) => ({
            sectionKey: section.sectionKey,
            coverage: section.coverage,
          })),
        );
        const items = JSON.stringify(
          command.items.map((item) => ({
            sectionKey: item.sectionKey,
            position: item.position,
            text: item.text,
            origin: item.origin,
            stableKey: item.stableKey,
            pinned: item.pinned,
            evidence: item.evidence.map(evidenceJson),
          })),
        );
        const band =
          command.seniorityBand === null
            ? null
            : JSON.stringify({
                levelMin: command.seniorityBand.levelMin,
                levelMax: command.seniorityBand.levelMax,
                yearsMin: command.seniorityBand.yearsMin,
                yearsMax: command.seniorityBand.yearsMax,
              });
        return publishResult(
          readSingleRow(
            await execute`select private.publish_context_brain_version(${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid, ${command.expectedLockVersion}::bigint, ${nullableIdentifier(command.aiRunId)}::uuid, ${identifier(command.buildId)}::uuid, ${band}::jsonb, ${sections}::jsonb, ${items}::jsonb, ${identifier(command.correlationId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
    loadContextBrainForBuild: (command) =>
      run(async () =>
        buildResult(
          readSingleRow(
            await execute`select private.load_context_brain_for_build(${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    loadContextBrain: (actor, command) =>
      run(async () =>
        loadResult(
          readSingleRow(
            await execute`select private.load_context_brain(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid)::jsonb as value`,
            ["value"],
          ).value,
        ),
      ),
    listContextBrainVersions: (actor, command) =>
      run(async () => {
        if (
          !Number.isInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > contextBrainVersionListMaximum ||
          (command.beforeVersionNumber !== null &&
            (!Number.isSafeInteger(command.beforeVersionNumber) ||
              command.beforeVersionNumber < 1))
        )
          fail();
        // A cursor past the integer column is a bad request, not a database error.
        if (
          command.beforeVersionNumber !== null &&
          command.beforeVersionNumber > contextBrainVersionNumberMaximum
        )
          return { outcome: "invalid_request" as const };
        return listResult(
          readSingleRow(
            await execute`select private.list_context_brain_versions(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${nullableIdentifier(command.roleId)}::uuid, ${command.limit}::integer, ${command.beforeVersionNumber}::integer)::jsonb as value`,
            ["value"],
          ).value,
        );
      }),
  };
}
