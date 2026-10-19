import {
  publicationExactKeys,
  publicationRecord,
  publicationSha256,
  publicationUuid,
} from "./publication-validation.ts";

export type HeyReachExportScope =
  | Readonly<{ kind: "campaign" }>
  | Readonly<{ kind: "batch"; batchId: string }>
  | Readonly<{ kind: "export"; exportId: string }>
  | Readonly<{ kind: "member"; membershipId: string }>;

export function parseHeyReachExportScope(
  value: unknown,
): HeyReachExportScope | null {
  if (!publicationRecord(value)) return null;
  if (value.kind === "campaign" && publicationExactKeys(value, ["kind"]))
    return Object.freeze({ kind: "campaign" });
  if (
    value.kind === "batch" &&
    publicationExactKeys(value, ["kind", "batchId"]) &&
    publicationUuid(value.batchId)
  )
    return Object.freeze({
      kind: "batch",
      batchId: value.batchId.toLowerCase(),
    });
  if (
    value.kind === "member" &&
    publicationExactKeys(value, ["kind", "membershipId"]) &&
    publicationUuid(value.membershipId)
  )
    return Object.freeze({
      kind: "member",
      membershipId: value.membershipId.toLowerCase(),
    });
  if (
    value.kind === "export" &&
    publicationExactKeys(value, ["kind", "exportId"]) &&
    publicationUuid(value.exportId)
  )
    return Object.freeze({
      kind: "export",
      exportId: value.exportId.toLowerCase(),
    });
  return null;
}

export type HeyReachExportRequest = Readonly<{
  roleId: string;
  scope: HeyReachExportScope;
  idempotencyKey: string;
}>;
export function parseHeyReachExportRequest(
  value: unknown,
): HeyReachExportRequest | null {
  if (
    !publicationRecord(value) ||
    !publicationExactKeys(value, ["roleId", "scope", "idempotencyKey"]) ||
    !publicationUuid(value.roleId) ||
    !publicationUuid(value.idempotencyKey)
  )
    return null;
  const scope = parseHeyReachExportScope(value.scope);
  return scope === null
    ? null
    : Object.freeze({
        roleId: value.roleId.toLowerCase(),
        scope,
        idempotencyKey: value.idempotencyKey.toLowerCase(),
      });
}

/** Compact JSON with lexical keys. Selection and artifact IDs are intentionally not part of request identity. */
export function canonicalHeyReachExportRequestV1(
  request: HeyReachExportRequest,
): string {
  const parsed = parseHeyReachExportRequest(request);
  if (parsed === null) throw new TypeError("Invalid HeyReach export request");
  const scope =
    parsed.scope.kind === "batch"
      ? { batchId: parsed.scope.batchId, kind: parsed.scope.kind }
      : parsed.scope.kind === "export"
        ? { exportId: parsed.scope.exportId, kind: parsed.scope.kind }
        : parsed.scope.kind === "member"
          ? { kind: parsed.scope.kind, membershipId: parsed.scope.membershipId }
          : { kind: parsed.scope.kind };
  return JSON.stringify({ formatVersion: 1, roleId: parsed.roleId, scope });
}

export async function checksumHeyReachExportRequestV1(
  request: HeyReachExportRequest,
): Promise<string> {
  return publicationSha256(canonicalHeyReachExportRequestV1(request));
}

export const heyReachCsvV1Columns = Object.freeze([
  "first_name",
  "last_name",
  "linkedin_url",
  "company",
  "position",
  "location",
] as const);
export type HeyReachCsvV1Row = Readonly<{
  firstName: string;
  lastName: string;
  linkedinUrl: string;
  company: string | null;
  position: string | null;
  location: string | null;
}>;

function csvCell(value: string | null): string {
  const text = value ?? "";
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Attachment name built only from protected persisted facts. The slug reduces a
 * stored Role title to lowercase ASCII words, so no stored title can close the
 * quoted Content-Disposition filename or inject a further header parameter.
 */
export function heyReachExportFileNameV1(
  roleTitle: string,
  createdAt: Date,
): string {
  const slug =
    roleTitle
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 80) || "role";
  return `heyreach-${slug}-${createdAt.toISOString().slice(0, 10)}.csv`;
}

/** RFC 4180 records with CRLF; the caller stores these exact UTF-8 bytes, with no BOM. */
export function renderHeyReachCsvV1(rows: readonly HeyReachCsvV1Row[]): string {
  const records = [heyReachCsvV1Columns.join(",")];
  for (const row of rows) {
    if (
      !publicationRecord(row) ||
      !publicationExactKeys(row, [
        "firstName",
        "lastName",
        "linkedinUrl",
        "company",
        "position",
        "location",
      ]) ||
      typeof row.firstName !== "string" ||
      typeof row.lastName !== "string" ||
      typeof row.linkedinUrl !== "string" ||
      row.linkedinUrl.length === 0 ||
      [row.company, row.position, row.location].some(
        (cell) => cell !== null && typeof cell !== "string",
      )
    )
      throw new TypeError("Invalid HeyReach CSV row");
    records.push(
      [
        row.firstName,
        row.lastName,
        row.linkedinUrl,
        row.company,
        row.position,
        row.location,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${records.join("\r\n")}\r\n`;
}
