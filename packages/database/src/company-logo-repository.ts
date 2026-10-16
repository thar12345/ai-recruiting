import type {
  CompanyLogoActor,
  CompanyLogoLoadResult,
  CompanyLogoPort,
  CompanyLogoUploadResult,
  UploadCompanyLogoPortCommand,
} from "@provena/application";
import {
  companyLogoMaximumBytes,
  isCompanyLogoMediaType,
  sniffCompanyLogoMediaType,
} from "@provena/domain";

/**
 * Adapts the web-role Company logo doors to `CompanyLogoPort`. The bytes
 * cross the driver as base64 text in both directions, so no driver-specific
 * binary typing is involved. Every key is checked exactly, so a database
 * revision this adapter was not written for is refused rather than half-read.
 */
export type CompanyLogoQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const lockVersionPattern = /^(0|[1-9]\d{0,17})$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/u;

const loadKeys = [
  "byteSize",
  "contentBase64",
  "lockVersion",
  "mediaType",
  "outcome",
  "sha256",
] as const;
const uploadKeys = ["lockVersion", "outcome", "wasReplayed"] as const;
const uploadRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "company_inactive",
  "idempotency_conflict",
  "invalid_request",
  "lock_conflict",
  "not_found",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function readLockVersion(value: unknown): string {
  if (typeof value !== "string" || !lockVersionPattern.test(value)) {
    throw new Error("Invalid company logo lock version.");
  }
  return value;
}

function singleRow(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0])) {
    throw new Error("Invalid company logo result.");
  }
  return rows[0];
}

function mapLoad(rows: unknown): CompanyLogoLoadResult {
  const row = singleRow(rows);
  if (!hasExactKeys(row, loadKeys) || typeof row.outcome !== "string") {
    throw new Error("Invalid company logo load result.");
  }
  if (row.outcome !== "loaded") {
    if (
      (row.outcome !== "actor_forbidden" && row.outcome !== "not_found") ||
      row.byteSize !== null ||
      row.contentBase64 !== null ||
      row.lockVersion !== null ||
      row.mediaType !== null ||
      row.sha256 !== null
    ) {
      throw new Error("Invalid company logo load refusal.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const { byteSize, contentBase64, mediaType, sha256 } = row;
  if (
    !isCompanyLogoMediaType(mediaType) ||
    typeof sha256 !== "string" ||
    !sha256Pattern.test(sha256) ||
    typeof byteSize !== "number" ||
    !Number.isInteger(byteSize) ||
    byteSize < 1 ||
    byteSize > companyLogoMaximumBytes ||
    typeof contentBase64 !== "string"
  ) {
    throw new Error("Invalid company logo.");
  }
  // pg_catalog.encode breaks base64 into lines of 76 characters.
  const unwrapped = contentBase64.replace(/\n/gu, "");
  if (!base64Pattern.test(unwrapped)) throw new Error("Invalid company logo.");
  const bytes = Uint8Array.from(Buffer.from(unwrapped, "base64"));
  if (
    bytes.byteLength !== byteSize ||
    sniffCompanyLogoMediaType(bytes) !== mediaType
  ) {
    throw new Error("Invalid company logo.");
  }
  return Object.freeze({
    logo: Object.freeze({
      bytes,
      lockVersion: readLockVersion(row.lockVersion),
      mediaType,
      sha256,
    }),
    outcome: "loaded" as const,
  });
}

function mapUpload(rows: unknown): CompanyLogoUploadResult {
  const row = singleRow(rows);
  if (!hasExactKeys(row, uploadKeys) || typeof row.outcome !== "string") {
    throw new Error("Invalid company logo upload result.");
  }
  if (row.outcome === "uploaded") {
    if (typeof row.wasReplayed !== "boolean") {
      throw new Error("Invalid company logo upload result.");
    }
    return Object.freeze({
      lockVersion: readLockVersion(row.lockVersion),
      outcome: "uploaded" as const,
      wasReplayed: row.wasReplayed,
    });
  }
  // A lock conflict may carry the current version, which the page reloads.
  if (!uploadRefusals.has(row.outcome) || row.wasReplayed !== false) {
    throw new Error("Invalid company logo upload refusal.");
  }
  if (row.lockVersion !== null) readLockVersion(row.lockVersion);
  return Object.freeze({
    outcome: row.outcome as Exclude<
      CompanyLogoUploadResult["outcome"],
      "uploaded"
    >,
  });
}

export function createCompanyLogoRepository(
  execute: CompanyLogoQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company logo database unavailable."),
): CompanyLogoPort {
  return Object.freeze({
    async loadCompanyLogo(
      actor: CompanyLogoActor,
      companyId: string,
    ): Promise<CompanyLogoLoadResult> {
      try {
        const rows = await execute`
          select outcome,
            media_type as "mediaType",
            pg_catalog.encode(content, 'base64') as "contentBase64",
            byte_size as "byteSize",
            sha256,
            lock_version::text as "lockVersion"
          from private.load_company_logo(
            ${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid,
            ${companyId}::uuid)`;
        return mapLoad(rows);
      } catch {
        throw createError();
      }
    },
    async uploadCompanyLogo(
      command: UploadCompanyLogoPortCommand,
    ): Promise<CompanyLogoUploadResult> {
      const contentBase64 = Buffer.from(command.bytes).toString("base64");
      try {
        const rows = await execute`
          select outcome,
            lock_version::text as "lockVersion",
            was_replayed as "wasReplayed"
          from private.upload_company_logo(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.companyId}::uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${command.mediaType}::pg_catalog.text,
            pg_catalog.decode(${contentBase64}::pg_catalog.text, 'base64'),
            ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid)`;
        return mapUpload(rows);
      } catch {
        throw createError();
      }
    },
  });
}
