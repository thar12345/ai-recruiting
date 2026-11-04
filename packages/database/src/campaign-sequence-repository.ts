import type {
  CampaignSequenceActor,
  CampaignSequenceHistorySnapshot,
  CampaignSequencePort,
  CampaignSequenceSourceProvenanceSnapshot,
  CampaignSequenceSnapshot,
  CampaignStepSnapshot,
  CampaignVersionOrigin,
  CampaignVersionSnapshot,
  LoadCampaignSequenceHistoryPortResult,
  LoadCampaignSequencePortResult,
  SaveCampaignSequencePortCommand,
  SaveCampaignSequencePortResult,
} from "@provena/application";
import { campaignVersionHistoryLimit } from "@provena/application";
import {
  campaignMaximumDayOffset,
  campaignMaximumStepCount,
  campaignVariableNames,
  type CampaignVariableName,
} from "@provena/domain";

/**
 * Adapt the guarded sequence doors in `private` to the application port. The
 * functions are the authority; this adapter refuses to send a command it cannot
 * describe and refuses to believe a result it cannot verify.
 *
 * The stored version arrives as one jsonb document rather than a row per step,
 * because a version with no steps is a legitimate state and a row-per-step
 * shape would have to invent a row to carry the campaign's own facts.
 */

export type CampaignSequenceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CampaignSequenceErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const failureMessage = "Invalid campaign sequence result.";
const maximumIdempotencyKeyLength = 200;
const maximumSubjectLength = 200;
const maximumBodyLength = 10_000;
const maximumMemberNameLength = 200;
const maximumDomainLength = 253;
const maximumUrlLength = 2_048;
const maximumVersionNumber = 2_147_483_647;

const loadKeys = Object.freeze([
  "campaignId",
  "campaignStatus",
  "clientReviewedAt",
  "clientReviewedByName",
  "clientReviewedVersion",
  "clientReviewedVersionId",
  "companyBrainVersionIsCurrent",
  "companyBrainVersionNumber",
  "companyDomain",
  "currentVersion",
  "currentVersionId",
  "jobDescriptionUrl",
  "jobDescriptionVersionIsCurrent",
  "jobDescriptionVersionNumber",
  "launchedAt",
  "launchedVersionId",
  "lockVersion",
  "outcome",
  "roleBrainApproved",
  "roleBrainVersionIsCurrent",
  "roleBrainVersionNumber",
] as const);

const historyKeys = Object.freeze([
  "campaignId",
  "clientReviewedVersionId",
  "currentVersionId",
  "launchedVersionId",
  "outcome",
  "versions",
] as const);

const saveKeys = Object.freeze([
  "campaignId",
  "lockVersion",
  "outcome",
  "versionId",
  "versionNumber",
] as const);

const versionKeys = Object.freeze([
  "authorName",
  "companyBrainVersionId",
  "createdAt",
  "jobDescriptionVersionId",
  "origin",
  "roleBrainVersionId",
  "steps",
  "versionId",
  "versionNumber",
] as const);

const stepKeys = Object.freeze([
  "body",
  "dayOffset",
  "position",
  "stepId",
  "subject",
  "variables",
] as const);

const loadOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "loaded",
  "role_not_found",
]);

const saveOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "campaign_locked",
  "conflict",
  "invalid_request",
  "replayed",
  "role_brain_not_approved",
  "role_not_found",
  "saved",
  "unchanged",
]);

const campaignStatuses: ReadonlySet<string> = new Set([
  "archived",
  "draft",
  "launched",
  "paused",
  "ready",
]);

const versionOrigins: ReadonlySet<string> = new Set([
  "agent_drafted",
  "cpl_edited",
  "restored",
]);

const registeredVariables: ReadonlySet<string> = new Set(campaignVariableNames);

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) fail();
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

function readText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || value === "") {
    fail();
  }
  return value;
}

function readNullableText(value: unknown, maximum: number): string | null {
  return value === null ? null : readText(value, maximum);
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail();
  return value;
}

function readNullableDate(value: unknown): Date | null {
  return value === null ? null : readDate(value);
}

function readBigInt(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  fail();
}

function readNullableBigInt(value: unknown): bigint | null {
  return value === null ? null : readBigInt(value);
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") fail();
  return value;
}

function readMember<T extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
): T {
  if (typeof value !== "string" || !allowed.has(value)) fail();
  return value as T;
}

function readInteger(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail();
  }
  return value;
}

function readNullableInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return value === null ? null : readInteger(value, minimum, maximum);
}

function readSingleRow(
  rows: unknown,
  expected: readonly string[],
): Readonly<Record<string, unknown>> {
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const [row] = rows;
  if (!isRecord(row) || !hasExactKeys(row, expected)) fail();
  return row;
}

/**
 * The variables a step uses, kept to the closed registry. A token outside it
 * either ships literally to a candidate or silently blanks, so a stored value
 * the registry does not recognise is a row this adapter will not describe.
 */
function readVariables(value: unknown): readonly CampaignVariableName[] {
  if (!Array.isArray(value)) fail();
  const variables: CampaignVariableName[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !registeredVariables.has(entry)) fail();
    if (!variables.includes(entry as CampaignVariableName)) {
      variables.push(entry as CampaignVariableName);
    }
  }
  return Object.freeze(variables);
}

function mapStep(value: unknown, position: number): CampaignStepSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, stepKeys)) fail();
  const readPosition = readInteger(value.position, 1, campaignMaximumStepCount);
  // The stored position is the rank by day offset, so a document whose steps
  // arrive out of that order was not written by the save command.
  if (readPosition !== position) fail();
  return Object.freeze({
    body: readText(value.body, maximumBodyLength),
    dayOffset: readInteger(value.dayOffset, 0, campaignMaximumDayOffset),
    id: readUuid(value.stepId),
    position: readPosition,
    subject:
      readPosition === 1
        ? typeof value.subject === "string" &&
          value.subject.length <= maximumSubjectLength
          ? value.subject
          : fail()
        : value.subject === null
          ? null
          : fail(),
    variables: readVariables(value.variables),
  });
}

function mapVersion(value: unknown): CampaignVersionSnapshot | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, versionKeys)) fail();
  if (!Array.isArray(value.steps)) fail();
  if (value.steps.length > campaignMaximumStepCount) fail();
  return Object.freeze({
    authorName: readNullableText(value.authorName, maximumMemberNameLength),
    companyBrainVersionId: readNullableUuid(value.companyBrainVersionId),
    // The document carries an ISO string rather than a Date, because it came
    // back inside jsonb rather than as a column.
    createdAt: readIsoDate(value.createdAt),
    id: readUuid(value.versionId),
    jobDescriptionVersionId: readNullableUuid(value.jobDescriptionVersionId),
    origin: readMember<CampaignVersionOrigin>(value.origin, versionOrigins),
    roleBrainVersionId: readNullableUuid(value.roleBrainVersionId),
    steps: Object.freeze(
      value.steps.map((step, index) => mapStep(step, index + 1)),
    ),
    versionNumber: readInteger(value.versionNumber, 1, maximumVersionNumber),
  });
}

/**
 * The version list. A row this adapter cannot describe fails the whole read
 * rather than being dropped: a history missing a version silently is worse than
 * one that says it could not be read, because restoring is decided from it.
 */
function mapHistory(
  row: Readonly<Record<string, unknown>>,
): CampaignSequenceHistorySnapshot {
  const campaignId = readNullableUuid(row.campaignId);
  if (!Array.isArray(row.versions)) fail();
  // The loader takes one more than it will show, so `truncated` is a fact about
  // the stored rows rather than a guess from a full page.
  if (row.versions.length > campaignVersionHistoryLimit + 1) fail();
  if (campaignId === null && row.versions.length > 0) fail();
  const versions = row.versions
    .slice(0, campaignVersionHistoryLimit)
    .map((version) => mapVersion(version) ?? fail());
  // Immutable, ever-increasing version numbers, newest first: a list that is
  // not strictly descending was not written by the loader.
  versions.forEach((version, index) => {
    const previous = versions[index - 1];
    if (
      previous !== undefined &&
      previous.versionNumber <= version.versionNumber
    ) {
      fail();
    }
  });
  return Object.freeze({
    campaignId,
    clientReviewedVersionId: readNullableUuid(row.clientReviewedVersionId),
    currentVersionId: readNullableUuid(row.currentVersionId),
    launchedVersionId: readNullableUuid(row.launchedVersionId),
    truncated: row.versions.length > campaignVersionHistoryLimit,
    versions: Object.freeze(versions),
  });
}

function readIsoDate(value: unknown): Date {
  if (typeof value !== "string") fail();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) fail();
  return parsed;
}

function mapSnapshot(
  row: Readonly<Record<string, unknown>>,
): CampaignSequenceSnapshot {
  const campaignId = readNullableUuid(row.campaignId);
  const currentVersion = mapVersion(row.currentVersion);
  // A Role whose campaign has not been opened carries none of the campaign's
  // facts, and a row that carries some of them was not written by the loader.
  if (
    campaignId === null &&
    (row.campaignStatus !== null ||
      row.lockVersion !== null ||
      row.currentVersionId !== null ||
      row.currentVersion !== null ||
      row.clientReviewedVersion !== null)
  ) {
    fail();
  }
  return Object.freeze({
    campaignId,
    clientReviewedAt: readNullableDate(row.clientReviewedAt),
    clientReviewedByName: readNullableText(
      row.clientReviewedByName,
      maximumMemberNameLength,
    ),
    clientReviewedVersion: mapVersion(row.clientReviewedVersion),
    clientReviewedVersionId: readNullableUuid(row.clientReviewedVersionId),
    // Bounded, and nothing more. Whether either value may be linked to is the
    // copy policy's question, asked once in `@provena/domain` on the way to
    // the toolbar; what this adapter owes the caller is a value it can
    // describe, which is a string within the length the column can hold.
    companyDomain: readNullableText(row.companyDomain, maximumDomainLength),
    currentVersion,
    ...(currentVersion === null ||
    (currentVersion.roleBrainVersionId === null &&
      currentVersion.companyBrainVersionId === null &&
      currentVersion.jobDescriptionVersionId === null)
      ? {}
      : { currentVersionProvenance: mapSourceProvenance(row) }),
    currentVersionId: readNullableUuid(row.currentVersionId),
    jobDescriptionUrl: readNullableText(
      row.jobDescriptionUrl,
      maximumUrlLength,
    ),
    launchedAt: readNullableDate(row.launchedAt),
    launchedVersionId: readNullableUuid(row.launchedVersionId),
    lockVersion: readNullableBigInt(row.lockVersion),
    roleBrainApproved: readBoolean(row.roleBrainApproved),
    status:
      row.campaignStatus === null
        ? null
        : readMember<NonNullable<CampaignSequenceSnapshot["status"]>>(
            row.campaignStatus,
            campaignStatuses,
          ),
  });
}

const exactVersionKeys = Object.freeze([
  "companyBrainVersionIsCurrent",
  "companyBrainVersionNumber",
  "jobDescriptionVersionIsCurrent",
  "jobDescriptionVersionNumber",
  "outcome",
  "roleBrainVersionIsCurrent",
  "roleBrainVersionNumber",
  "version",
] as const);

function readNullableBoolean(value: unknown): boolean | null {
  return value === null ? null : readBoolean(value);
}

function mapSourceProvenance(
  row: Readonly<Record<string, unknown>>,
): CampaignSequenceSourceProvenanceSnapshot {
  return Object.freeze({
    companyBrainVersionIsCurrent: readNullableBoolean(
      row.companyBrainVersionIsCurrent,
    ),
    companyBrainVersionNumber: readNullableInteger(
      row.companyBrainVersionNumber,
      1,
      maximumVersionNumber,
    ),
    jobDescriptionVersionIsCurrent: readNullableBoolean(
      row.jobDescriptionVersionIsCurrent,
    ),
    jobDescriptionVersionNumber: readNullableInteger(
      row.jobDescriptionVersionNumber,
      1,
      maximumVersionNumber,
    ),
    roleBrainVersionIsCurrent: readNullableBoolean(
      row.roleBrainVersionIsCurrent,
    ),
    roleBrainVersionNumber: readNullableInteger(
      row.roleBrainVersionNumber,
      1,
      maximumVersionNumber,
    ),
  });
}

async function loadExactVersion(
  execute: CampaignSequenceQueryExecutor,
  actorMemberId: string,
  actorAuthUserId: string,
  roleId: string,
  versionId: string,
) {
  const rows = await execute`
    select loaded.outcome, loaded.version_json as "version",
      loaded.role_brain_version_number as "roleBrainVersionNumber",
      loaded.company_brain_version_number as "companyBrainVersionNumber",
      loaded.job_description_version_number as "jobDescriptionVersionNumber",
      loaded.role_brain_version_is_current as "roleBrainVersionIsCurrent",
      loaded.company_brain_version_is_current as "companyBrainVersionIsCurrent",
      loaded.job_description_version_is_current as "jobDescriptionVersionIsCurrent"
    from private.load_campaign_sequence_version(
      ${actorMemberId}::pg_catalog.uuid,
      ${actorAuthUserId}::pg_catalog.uuid,
      ${roleId}::pg_catalog.uuid,
      ${versionId}::pg_catalog.uuid
    ) as loaded
  `;
  const row = readSingleRow(rows, exactVersionKeys);
  const outcomes: ReadonlySet<string> = new Set([
    "actor_forbidden",
    "loaded",
    "role_not_found",
    "version_not_found",
  ]);
  const outcome = readMember<
    "actor_forbidden" | "loaded" | "role_not_found" | "version_not_found"
  >(row.outcome, outcomes);
  if (outcome !== "loaded") return Object.freeze({ outcome });
  const version = mapVersion(row.version);
  if (version === null) fail();
  return Object.freeze({
    outcome,
    provenance: mapSourceProvenance(row),
    version,
  });
}

/**
 * The step array the command takes. The shape is checked here as well as in
 * PostgreSQL because a request this adapter cannot describe is one it must not
 * send: the command would refuse it, but as `invalid_request` rather than as
 * the bug it is.
 */
function toStepsJson(command: SaveCampaignSequencePortCommand): string {
  if (
    command.steps.length < 2 ||
    command.steps.length > campaignMaximumStepCount
  ) {
    fail();
  }
  return JSON.stringify(
    command.steps.map((step) => {
      if (
        !Number.isSafeInteger(step.dayOffset) ||
        step.dayOffset < 0 ||
        step.dayOffset > campaignMaximumDayOffset ||
        step.body.trim() === "" ||
        step.body.length > maximumBodyLength ||
        (step.subject !== null && step.subject.length > maximumSubjectLength)
      ) {
        fail();
      }
      return {
        body: step.body,
        dayOffset: step.dayOffset,
        subject: step.subject,
        variables: step.variables,
      };
    }),
  );
}

function toProvenanceJson(
  command: SaveCampaignSequencePortCommand,
): string | null {
  if (command.provenance === null) return null;
  return JSON.stringify({
    companyBrainVersionId: command.provenance.companyBrainVersionId,
    jobDescriptionVersionId: command.provenance.jobDescriptionVersionId,
    roleBrainVersionId: command.provenance.roleBrainVersionId,
  });
}

export function createCampaignSequenceRepository(
  execute: CampaignSequenceQueryExecutor,
  createError: CampaignSequenceErrorFactory,
): CampaignSequencePort {
  return Object.freeze({
    loadCampaignSequence: async (
      actor: CampaignSequenceActor,
      roleId: string,
    ): Promise<LoadCampaignSequencePortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (actorMemberId === null || actorAuthUserId === null) fail();
        // A Role identifier that is not a UUID cannot name a Role, so the
        // caller is told the Role is absent without spending a query.
        if (normalizedRoleId === null) {
          return Object.freeze({ outcome: "role_not_found" });
        }

        const rows = await execute`
          select
            loaded.outcome,
            loaded.campaign_id as "campaignId",
            loaded.campaign_status as "campaignStatus",
            loaded.lock_version as "lockVersion",
            loaded.current_version_id as "currentVersionId",
            loaded.launched_version_id as "launchedVersionId",
            loaded.launched_at as "launchedAt",
            loaded.client_reviewed_version_id as "clientReviewedVersionId",
            loaded.client_reviewed_at as "clientReviewedAt",
            loaded.client_reviewed_by_name as "clientReviewedByName",
            loaded.role_brain_approved as "roleBrainApproved",
            loaded.job_description_url as "jobDescriptionUrl",
            loaded.company_domain as "companyDomain",
            loaded.current_version_json as "currentVersion",
            loaded.client_reviewed_version_json as "clientReviewedVersion"
            , exact.role_brain_version_number as "roleBrainVersionNumber"
            , exact.company_brain_version_number as "companyBrainVersionNumber"
            , exact.job_description_version_number as "jobDescriptionVersionNumber"
            , exact.role_brain_version_is_current as "roleBrainVersionIsCurrent"
            , exact.company_brain_version_is_current as "companyBrainVersionIsCurrent"
            , exact.job_description_version_is_current as "jobDescriptionVersionIsCurrent"
          from private.load_campaign_sequence(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid
          ) as loaded
          left join lateral private.load_campaign_sequence_version(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid,
            loaded.current_version_id
          ) as exact on loaded.current_version_id is not null
        `;
        const row = readSingleRow(rows, loadKeys);
        const outcome = readMember<LoadCampaignSequencePortResult["outcome"]>(
          row.outcome,
          loadOutcomes,
        );
        if (outcome !== "loaded") return Object.freeze({ outcome });
        return Object.freeze({ outcome, snapshot: mapSnapshot(row) });
      } catch {
        throw createError();
      }
    },

    loadCampaignSequenceHistory: async (
      actor: CampaignSequenceActor,
      roleId: string,
    ): Promise<LoadCampaignSequenceHistoryPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (actorMemberId === null || actorAuthUserId === null) fail();
        if (normalizedRoleId === null) {
          return Object.freeze({ outcome: "role_not_found" });
        }

        const rows = await execute`
          select
            listed.outcome,
            listed.campaign_id as "campaignId",
            listed.current_version_id as "currentVersionId",
            listed.launched_version_id as "launchedVersionId",
            listed.client_reviewed_version_id as "clientReviewedVersionId",
            listed.versions_json as "versions"
          from private.load_campaign_sequence_versions(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid,
            ${campaignVersionHistoryLimit + 1}::pg_catalog.int4
          ) as listed
        `;
        const row = readSingleRow(rows, historyKeys);
        const outcome = readMember<
          LoadCampaignSequenceHistoryPortResult["outcome"]
        >(row.outcome, loadOutcomes);
        if (outcome !== "loaded") return Object.freeze({ outcome });
        return Object.freeze({ outcome, snapshot: mapHistory(row) });
      } catch {
        throw createError();
      }
    },

    loadCampaignSequenceVersion: async (
      actor: CampaignSequenceActor,
      roleId: string,
      versionId: string,
    ) => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        const normalizedVersionId = normalizeUuidInput(versionId);
        if (actorMemberId === null || actorAuthUserId === null) fail();
        if (normalizedRoleId === null) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (normalizedVersionId === null) {
          return Object.freeze({ outcome: "version_not_found" as const });
        }
        return await loadExactVersion(
          execute,
          actorMemberId,
          actorAuthUserId,
          normalizedRoleId,
          normalizedVersionId,
        );
      } catch {
        throw createError();
      }
    },

    saveCampaignSequence: async (
      command: SaveCampaignSequencePortCommand,
    ): Promise<SaveCampaignSequencePortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedCurrentVersionId =
          command.expectedCurrentVersionId === null
            ? null
            : normalizeUuidInput(command.expectedCurrentVersionId);
        const restoredFromVersionId =
          command.restoredFromVersionId === null
            ? null
            : normalizeUuidInput(command.restoredFromVersionId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null ||
          (command.expectedCurrentVersionId !== null &&
            expectedCurrentVersionId === null) ||
          (command.restoredFromVersionId !== null &&
            restoredFromVersionId === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength
        ) {
          fail();
        }

        const steps = toStepsJson(command);
        const provenance = toProvenanceJson(command);

        const rows = await execute`
          select
            saved.outcome,
            saved.campaign_id as "campaignId",
            saved.version_id as "versionId",
            saved.version_number as "versionNumber",
            saved.lock_version as "lockVersion"
          from private.save_campaign_sequence(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${steps}::pg_catalog.jsonb,
            ${command.origin}::pg_catalog.text,
            ${restoredFromVersionId}::pg_catalog.uuid,
            ${provenance}::pg_catalog.jsonb,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as saved
        `;
        const row = readSingleRow(rows, saveKeys);
        return Object.freeze({
          campaignId: readNullableUuid(row.campaignId),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember<SaveCampaignSequencePortResult["outcome"]>(
            row.outcome,
            saveOutcomes,
          ),
          versionId: readNullableUuid(row.versionId),
          versionNumber: readNullableInteger(
            row.versionNumber,
            1,
            maximumVersionNumber,
          ),
        });
      } catch {
        throw createError();
      }
    },
  });
}
