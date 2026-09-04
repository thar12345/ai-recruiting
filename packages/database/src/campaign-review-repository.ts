import type {
  CampaignReviewPort,
  PauseCampaignPortCommand,
  PauseCampaignPortResult,
  ResumeCampaignPortCommand,
  ResumeCampaignPortResult,
  SetCampaignClientReviewPortCommand,
  SetCampaignClientReviewPortResult,
} from "@provena/application";

/**
 * Adapt the three review doors in `private` to the application port. As with
 * the sequence adapter, the functions are the authority: a command this
 * adapter cannot describe is never sent, and a result it cannot verify is
 * never believed.
 *
 * The resume carries its attestation as a jsonb object rather than a boolean
 * parameter, because null and "not attesting" are different requests: null is
 * a CPL resuming exactly what was already live.
 */

export type CampaignReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CampaignReviewErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const failureMessage = "Invalid campaign review result.";
const maximumMemberNameLength = 200;

const reviewKeys = Object.freeze([
  "campaignId",
  "clientReviewedAt",
  "clientReviewedByName",
  "clientReviewedVersionId",
  "lockVersion",
  "outcome",
] as const);

const pauseKeys = Object.freeze([
  "campaignId",
  "lockVersion",
  "outcome",
] as const);

const resumeKeys = Object.freeze([
  "campaignId",
  "clientReviewedVersionId",
  "launchedVersionId",
  "lockVersion",
  "outcome",
] as const);

const reviewOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "campaign_archived",
  "campaign_live",
  "campaign_not_found",
  "conflict",
  "invalid_request",
  "reviewed",
  "role_not_found",
  "sequence_not_sendable",
  "withdrawn",
]);

const pauseOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "campaign_not_found",
  "conflict",
  "invalid_request",
  "not_launched",
  "paused",
]);

const resumeOutcomes: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "campaign_not_found",
  "client_review_required",
  "conflict",
  "invalid_request",
  "not_paused",
  "resumed",
  "sequence_not_sendable",
]);

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSingleRow(
  rows: unknown,
  expected: readonly string[],
): Readonly<Record<string, unknown>> {
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const [row] = rows;
  if (!isRecord(row)) fail();
  const actual = Object.keys(row).sort();
  const sortedExpected = [...expected].sort();
  if (
    actual.length !== sortedExpected.length ||
    actual.some((key, index) => key !== sortedExpected[index])
  ) {
    fail();
  }
  return row;
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readNullableUuid(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) fail();
  return value;
}

function readNullableText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value === "" || value.length > maximum) {
    fail();
  }
  return value;
}

function readNullableDate(value: unknown): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail();
  return value;
}

function readNullableBigInt(value: unknown): bigint | null {
  if (value === null) return null;
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  fail();
}

function readOutcome<T extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
): T {
  if (typeof value !== "string" || !allowed.has(value)) fail();
  return value as T;
}

/**
 * The actor pair and an optional expected pointer, normalised once. A caller
 * that names a version with something that is not a UUID is a caller this
 * adapter will not send, because the command would answer `conflict` and hide
 * a bug behind a state the screen already knows how to render.
 */
function readActor(
  command: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
): Readonly<{ actorAuthUserId: string; actorMemberId: string }> {
  const actorMemberId = normalizeUuidInput(command.actorMemberId);
  const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
  if (actorMemberId === null || actorAuthUserId === null) fail();
  return { actorAuthUserId, actorMemberId };
}

function readExpectedUuid(value: string | null): string | null {
  if (value === null) return null;
  const normalized = normalizeUuidInput(value);
  if (normalized === null) fail();
  return normalized;
}

export function createCampaignReviewRepository(
  execute: CampaignReviewQueryExecutor,
  createError: CampaignReviewErrorFactory,
): CampaignReviewPort {
  return Object.freeze({
    pauseCampaign: async (
      command: PauseCampaignPortCommand,
    ): Promise<PauseCampaignPortResult> => {
      try {
        const actor = readActor(command);
        const campaignId = normalizeUuidInput(command.campaignId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (correlationId === null) fail();
        if (campaignId === null) {
          return Object.freeze({
            campaignId: null,
            lockVersion: null,
            outcome: "campaign_not_found",
          });
        }

        const rows = await execute`
          select
            paused.outcome,
            paused.campaign_id as "campaignId",
            paused.lock_version as "lockVersion"
          from private.pause_campaign(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${campaignId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${correlationId}::pg_catalog.uuid
          ) as paused
        `;
        const row = readSingleRow(rows, pauseKeys);
        return Object.freeze({
          campaignId: readNullableUuid(row.campaignId),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readOutcome<PauseCampaignPortResult["outcome"]>(
            row.outcome,
            pauseOutcomes,
          ),
        });
      } catch {
        throw createError();
      }
    },

    resumeCampaign: async (
      command: ResumeCampaignPortCommand,
    ): Promise<ResumeCampaignPortResult> => {
      try {
        const actor = readActor(command);
        const campaignId = normalizeUuidInput(command.campaignId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedVersionId = readExpectedUuid(command.expectedVersionId);
        if (correlationId === null) fail();
        if (campaignId === null) {
          return Object.freeze({
            campaignId: null,
            clientReviewedVersionId: null,
            launchedVersionId: null,
            lockVersion: null,
            outcome: "campaign_not_found",
          });
        }

        const review = command.clientReviewed
          ? JSON.stringify({ clientReviewed: true })
          : null;

        const rows = await execute`
          select
            resumed.outcome,
            resumed.campaign_id as "campaignId",
            resumed.lock_version as "lockVersion",
            resumed.launched_version_id as "launchedVersionId",
            resumed.client_reviewed_version_id as "clientReviewedVersionId"
          from private.resume_campaign(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${campaignId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedVersionId}::pg_catalog.uuid,
            ${review}::pg_catalog.jsonb,
            ${correlationId}::pg_catalog.uuid
          ) as resumed
        `;
        const row = readSingleRow(rows, resumeKeys);
        return Object.freeze({
          campaignId: readNullableUuid(row.campaignId),
          clientReviewedVersionId: readNullableUuid(
            row.clientReviewedVersionId,
          ),
          launchedVersionId: readNullableUuid(row.launchedVersionId),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readOutcome<ResumeCampaignPortResult["outcome"]>(
            row.outcome,
            resumeOutcomes,
          ),
        });
      } catch {
        throw createError();
      }
    },

    setCampaignClientReview: async (
      command: SetCampaignClientReviewPortCommand,
    ): Promise<SetCampaignClientReviewPortResult> => {
      try {
        const actor = readActor(command);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedVersionId = readExpectedUuid(command.expectedVersionId);
        if (correlationId === null) fail();
        if (roleId === null) {
          return Object.freeze({
            campaignId: null,
            clientReviewedAt: null,
            clientReviewedByName: null,
            clientReviewedVersionId: null,
            lockVersion: null,
            outcome: "role_not_found",
          });
        }

        const rows = await execute`
          select
            reviewed.outcome,
            reviewed.campaign_id as "campaignId",
            reviewed.lock_version as "lockVersion",
            reviewed.client_reviewed_version_id as "clientReviewedVersionId",
            reviewed.client_reviewed_at as "clientReviewedAt",
            reviewed.client_reviewed_by_name as "clientReviewedByName"
          from private.set_campaign_client_review(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedVersionId}::pg_catalog.uuid,
            ${command.reviewed}::pg_catalog.bool,
            ${correlationId}::pg_catalog.uuid
          ) as reviewed
        `;
        const row = readSingleRow(rows, reviewKeys);
        return Object.freeze({
          campaignId: readNullableUuid(row.campaignId),
          clientReviewedAt: readNullableDate(row.clientReviewedAt),
          clientReviewedByName: readNullableText(
            row.clientReviewedByName,
            maximumMemberNameLength,
          ),
          clientReviewedVersionId: readNullableUuid(
            row.clientReviewedVersionId,
          ),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readOutcome<SetCampaignClientReviewPortResult["outcome"]>(
            row.outcome,
            reviewOutcomes,
          ),
        });
      } catch {
        throw createError();
      }
    },
  });
}
