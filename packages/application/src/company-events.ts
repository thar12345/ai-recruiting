import {
  companyEventImportPolicyV1,
  companyEventImportResultSchema,
  companyEventKinds,
  companyEventRowSchema,
  loadCompanyEventsResultSchema,
  type CompanyEventImportResult,
  type CompanyEventKind,
  type CompanyEventRow,
  type CompanyEventSource,
  type LoadCompanyEventsResult,
} from "@provena/contracts";
import { parseCsvRecords } from "@provena/domain";

export type CompanyEventsCsvIssue =
  | "duplicate_header"
  | "file_too_large"
  | "invalid_csv"
  | "missing_company_column"
  | "missing_date_column"
  | "missing_kind_column"
  | "no_rows"
  | "row_limit_exceeded";

export type CompanyEventsCsvRowIssue =
  | "formula_like_value"
  | "invalid_company"
  | "invalid_count"
  | "invalid_date"
  | "invalid_domain"
  | "invalid_kind"
  | "invalid_percent"
  | "invalid_url";

export type CompanyEventsCsvParseResult =
  | Readonly<{
      ok: true;
      rows: readonly CompanyEventRow[];
      skippedRows: readonly Readonly<{
        rowNumber: number;
        issue: CompanyEventsCsvRowIssue;
      }>[];
    }>
  | Readonly<{ ok: false; issue: CompanyEventsCsvIssue }>;

type Column =
  | "affectedCount"
  | "affectedPercent"
  | "company"
  | "country"
  | "date"
  | "domain"
  | "kind"
  | "location"
  | "providerCompanyId"
  | "sourceUrl";

// layoffs.fyi exports, WARN notice extracts and the Member template differ only
// in header spelling; every other header is ignored.
const headerAliases: Readonly<Record<string, Column>> = Object.freeze({
  "#_laid_off": "affectedCount",
  affected_count: "affectedCount",
  affected_percent: "affectedPercent",
  company: "company",
  company_domain: "domain",
  company_name: "company",
  country: "country",
  crustdata_company_id: "providerCompanyId",
  date: "date",
  domain: "domain",
  effective_date: "date",
  employees_affected: "affectedCount",
  event_date: "date",
  event_type: "kind",
  kind: "kind",
  laid_off: "affectedCount",
  laid_off_count: "affectedCount",
  location: "location",
  location_hq: "location",
  notice_date: "date",
  number_of_workers: "affectedCount",
  percentage: "affectedPercent",
  "%": "affectedPercent",
  provider_company_id: "providerCompanyId",
  source: "sourceUrl",
  source_url: "sourceUrl",
  website: "domain",
});

const kindAliases: Readonly<Record<string, CompanyEventKind>> = Object.freeze({
  acquired: "acquisition",
  acquisition: "acquisition",
  closure: "shutdown",
  freeze: "hiring_freeze",
  hiring_freeze: "hiring_freeze",
  layoff: "layoff",
  layoffs: "layoff",
  return_to_office: "rto",
  rto: "rto",
  shut_down: "shutdown",
  shutdown: "shutdown",
});

const formulaPrefix = /^[\t ]*[=+\-@]/u;

function headerKey(header: string): string {
  return header
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/[\s-]+/gu, "_");
}

function clean(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = value.trim().replace(/\s+/gu, " ");
  return cleaned === "" ? null : cleaned;
}

function parseDate(value: string): string | null {
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/u.exec(
      value,
    );
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  const [year, month, day] = iso
    ? [iso[1], iso[2], iso[3]]
    : us
      ? [us[3], us[1]?.padStart(2, "0"), us[2]?.padStart(2, "0")]
      : [];
  if (year === undefined || month === undefined || day === undefined)
    return null;
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

function parseCount(value: string): number | null | undefined {
  const digits = value.replace(/,/gu, "");
  if (!/^\d{1,8}$/u.test(digits)) return undefined;
  return Number(digits);
}

/**
 * "15%" is a percentage. A bare value of at most 1 is a fraction, as layoffs.fyi
 * exports it (1 is a shutdown); a larger bare value is a percentage. Integer
 * arithmetic on the decimal string keeps basis points exact.
 */
function parsePercentBasisPoints(value: string): number | undefined {
  const match = /^(\d{1,3})(?:\.(\d{1,4}))?(%?)$/u.exec(value);
  if (!match) return undefined;
  const scaled = Number(`${match[1] ?? "0"}${(match[2] ?? "").padEnd(4, "0")}`);
  const basisPoints =
    match[3] === "" && scaled <= 10_000 ? scaled : Math.round(scaled / 100);
  return basisPoints <= 10_000 ? basisPoints : undefined;
}

function parseDomain(value: string): string | null | undefined {
  let host = value.toLocaleLowerCase("en-US");
  if (/^https?:\/\//u.test(host)) {
    try {
      host = new URL(host).hostname;
    } catch {
      return undefined;
    }
  }
  host = host.replace(/^www\./u, "").replace(/\.$/u, "");
  return companyEventRowSchema.shape.companyDomain.safeParse(host).success
    ? host
    : undefined;
}

type RowResult =
  | Readonly<{ ok: true; row: CompanyEventRow }>
  | Readonly<{ ok: false; issue: CompanyEventsCsvRowIssue }>;

function normalizeRow(
  values: Readonly<Partial<Record<Column, string>>>,
  defaultKind: CompanyEventKind | null,
): RowResult {
  if (Object.values(values).some((value) => formulaPrefix.test(value)))
    return { ok: false, issue: "formula_like_value" };
  const companyName = clean(values.company);
  if (companyName === null || [...companyName].length > 300)
    return { ok: false, issue: "invalid_company" };
  const rawDate = clean(values.date);
  const eventDate = rawDate === null ? null : parseDate(rawDate);
  if (eventDate === null) return { ok: false, issue: "invalid_date" };
  const rawKind = clean(values.kind);
  const kind =
    rawKind === null ? defaultKind : (kindAliases[headerKey(rawKind)] ?? null);
  if (kind === null) return { ok: false, issue: "invalid_kind" };
  const rawCount = clean(values.affectedCount);
  const affectedCount = rawCount === null ? null : parseCount(rawCount);
  if (affectedCount === undefined) return { ok: false, issue: "invalid_count" };
  const rawPercent = clean(values.affectedPercent);
  const affectedPercentBp =
    rawPercent === null ? null : parsePercentBasisPoints(rawPercent);
  if (affectedPercentBp === undefined)
    return { ok: false, issue: "invalid_percent" };
  const rawDomain = clean(values.domain);
  const companyDomain = rawDomain === null ? null : parseDomain(rawDomain);
  if (companyDomain === undefined)
    return { ok: false, issue: "invalid_domain" };
  const rawUrl = clean(values.sourceUrl);
  const sourceUrl =
    rawUrl !== null && /^https:\/\/\S+$/u.test(rawUrl) && rawUrl.length <= 2000
      ? rawUrl
      : null;
  if (rawUrl !== null && sourceUrl === null && /^https?:\/\//u.test(rawUrl))
    return { ok: false, issue: "invalid_url" };
  const rawId = clean(values.providerCompanyId);
  const providerCompanyId =
    rawId !== null && /^[1-9]\d{0,15}$/u.test(rawId) ? Number(rawId) : null;
  const location = clean(values.location) ?? clean(values.country);
  const candidate = companyEventRowSchema.safeParse({
    affectedCount,
    affectedPercentBp,
    companyDomain,
    companyName,
    eventDate,
    kind,
    location:
      location === null ? null : [...location].slice(0, 200).join("").trim(),
    providerCompanyId:
      providerCompanyId !== null && Number.isSafeInteger(providerCompanyId)
        ? providerCompanyId
        : null,
    sourceUrl,
  });
  return candidate.success
    ? { ok: true, row: Object.freeze(candidate.data) }
    : { ok: false, issue: "invalid_date" };
}

function byteCount(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

/**
 * Normalizes one attributed CSV. A Member import refuses the file when any row
 * is invalid; the unattended feed skips invalid rows and reports how many.
 */
export function parseCompanyEventsCsv(
  input: string,
  options: Readonly<{
    source: CompanyEventSource;
    maximumBytes: number;
    maximumRows: number;
    invalidRows: "refuse" | "skip";
  }>,
): CompanyEventsCsvParseResult & {
  readonly invalidRows?: readonly Readonly<{
    rowNumber: number;
    issue: CompanyEventsCsvRowIssue;
  }>[];
} {
  if (byteCount(input) > options.maximumBytes)
    return { ok: false, issue: "file_too_large" };
  const parsed = parseCsvRecords(
    input.startsWith("﻿") ? input.slice(1) : input,
  );
  if (!parsed.ok) return { ok: false, issue: "invalid_csv" };
  const [headerRecord = [], ...records] = parsed.records;
  const columns = new Map<Column, number>();
  for (const [index, header] of headerRecord.entries()) {
    const column = headerAliases[headerKey(header)];
    if (column === undefined) continue;
    if (columns.has(column)) return { ok: false, issue: "duplicate_header" };
    columns.set(column, index);
  }
  if (!columns.has("company"))
    return { ok: false, issue: "missing_company_column" };
  if (!columns.has("date")) return { ok: false, issue: "missing_date_column" };
  const defaultKind: CompanyEventKind | null =
    options.source === "member_csv" ? null : "layoff";
  if (defaultKind === null && !columns.has("kind"))
    return { ok: false, issue: "missing_kind_column" };
  const meaningful = records
    .map((record, index) => ({ record, rowNumber: index + 1 }))
    .filter(({ record }) => record.some((value) => value.trim() !== ""));
  if (meaningful.length === 0) return { ok: false, issue: "no_rows" };
  if (meaningful.length > options.maximumRows)
    return { ok: false, issue: "row_limit_exceeded" };
  const rows: CompanyEventRow[] = [];
  const skipped: { rowNumber: number; issue: CompanyEventsCsvRowIssue }[] = [];
  for (const { record, rowNumber } of meaningful) {
    const values: Partial<Record<Column, string>> = {};
    for (const [column, index] of columns) {
      const value = record[index];
      if (value !== undefined) values[column] = value;
    }
    const normalized = normalizeRow(values, defaultKind);
    if (normalized.ok) rows.push(normalized.row);
    else skipped.push({ rowNumber, issue: normalized.issue });
  }
  if (options.invalidRows === "refuse" && skipped.length > 0)
    return {
      ok: true,
      rows: Object.freeze([]),
      skippedRows: Object.freeze(skipped),
      invalidRows: Object.freeze(skipped),
    };
  return {
    ok: true,
    rows: Object.freeze(rows),
    skippedRows: Object.freeze(skipped),
  };
}

export interface CompanyEventsCommandStore {
  readonly importCompanyEvents: (
    input: Readonly<{
      actorAuthUserId: string;
      actorMemberId: string;
      correlationId: string;
      rows: readonly CompanyEventRow[];
      source: CompanyEventSource;
    }>,
  ) => Promise<CompanyEventImportResult>;
}

export interface CompanyEventsReadStore {
  readonly loadCompanyEvents: (
    input: Readonly<{
      actorAuthUserId: string;
      actorMemberId: string;
      limit: number;
    }>,
  ) => Promise<LoadCompanyEventsResult>;
}

export interface CompanyEventsIngestStore {
  readonly ingestCompanyEvents: (
    input: Readonly<{
      correlationId: string;
      rows: readonly CompanyEventRow[];
      source: "layoffs_fyi";
    }>,
  ) => Promise<CompanyEventImportResult>;
}

export function parseCompanyEventImportResult(
  value: unknown,
): CompanyEventImportResult {
  const parsed = companyEventImportResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid company event import response.");
  return parsed.data;
}

export function parseLoadCompanyEventsResult(
  value: unknown,
): LoadCompanyEventsResult {
  const parsed = loadCompanyEventsResultSchema.safeParse(value);
  if (!parsed.success) throw new Error("Invalid company events response.");
  return parsed.data;
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type ImportCompanyEventsCsvResult =
  | CompanyEventImportResult
  | Readonly<{ outcome: "invalid_file"; issue: CompanyEventsCsvIssue }>
  | Readonly<{
      outcome: "invalid_file_rows";
      rows: readonly Readonly<{
        rowNumber: number;
        issue: CompanyEventsCsvRowIssue;
      }>[];
    }>
  | Readonly<{ outcome: "unavailable" }>;

/** Member import: the whole file is accepted or nothing is written. */
export async function importCompanyEventsCsv(
  store: CompanyEventsCommandStore,
  input: Readonly<{
    actorAuthUserId: string;
    actorMemberId: string;
    correlationId: string;
    csv: string;
    source: CompanyEventSource;
  }>,
): Promise<ImportCompanyEventsCsvResult> {
  if (
    !canonicalUuidPattern.test(input.actorAuthUserId) ||
    !canonicalUuidPattern.test(input.actorMemberId) ||
    !canonicalUuidPattern.test(input.correlationId)
  )
    return { outcome: "unavailable" };
  const parsed = parseCompanyEventsCsv(input.csv, {
    invalidRows: "refuse",
    maximumBytes: companyEventImportPolicyV1.maximumBytes,
    maximumRows: companyEventImportPolicyV1.maximumRowsPerCommand,
    source: input.source,
  });
  if (!parsed.ok) return { outcome: "invalid_file", issue: parsed.issue };
  if (parsed.invalidRows !== undefined)
    return {
      outcome: "invalid_file_rows",
      rows: Object.freeze(parsed.invalidRows.slice(0, 20)),
    };
  return store.importCompanyEvents({
    actorAuthUserId: input.actorAuthUserId,
    actorMemberId: input.actorMemberId,
    correlationId: input.correlationId,
    rows: parsed.rows,
    source: input.source,
  });
}

export async function loadCompanyEvents(
  store: CompanyEventsReadStore,
  input: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
): Promise<LoadCompanyEventsResult | Readonly<{ outcome: "unavailable" }>> {
  if (
    !canonicalUuidPattern.test(input.actorAuthUserId) ||
    !canonicalUuidPattern.test(input.actorMemberId)
  )
    return { outcome: "unavailable" };
  return store.loadCompanyEvents({
    ...input,
    limit: companyEventImportPolicyV1.readLimit,
  });
}

export type CompanyEventsFeedErrorCode =
  | "feed_not_configured"
  | "feed_unavailable"
  | "feed_timeout"
  | "feed_response_malformed"
  | "feed_response_oversized";

export type CompanyEventsFeedOutcome =
  | Readonly<{ outcome: "fetched"; text: string }>
  | Readonly<{ outcome: "failed"; errorCode: CompanyEventsFeedErrorCode }>;

/** One bounded read of a public, attributed layoffs CSV. No person data is requested. */
export interface CompanyEventsFeedPort {
  readonly source: "layoffs_fyi";
  readonly fetchCsv: (
    context: Readonly<{ correlationId: string; deadline: Date }>,
  ) => Promise<CompanyEventsFeedOutcome>;
}

export const unavailableCompanyEventsFeed: CompanyEventsFeedPort =
  Object.freeze({
    source: "layoffs_fyi",
    fetchCsv: async () => ({
      outcome: "failed" as const,
      errorCode: "feed_not_configured" as const,
    }),
  });

export type IngestCompanyEventsFeedResult =
  | Readonly<{
      outcome: "ingested";
      receivedCount: number;
      insertedCount: number;
      duplicateCount: number;
      skippedRowCount: number;
    }>
  | Readonly<{ outcome: "feed_failed"; errorCode: CompanyEventsFeedErrorCode }>
  | Readonly<{ outcome: "invalid_feed"; issue: CompanyEventsCsvIssue }>
  | Readonly<{ outcome: "unavailable" }>;

/** Rows are inserted in 500-row idempotent chunks; a replay inserts nothing new. */
export async function ingestCompanyEventsFeed(
  ports: Readonly<{
    feed: CompanyEventsFeedPort;
    store: CompanyEventsIngestStore;
  }>,
  input: Readonly<{ correlationId: string }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<IngestCompanyEventsFeedResult> {
  if (!canonicalUuidPattern.test(input.correlationId))
    return { outcome: "unavailable" };
  let fetched: CompanyEventsFeedOutcome;
  try {
    fetched = await ports.feed.fetchCsv({
      correlationId: input.correlationId,
      deadline: new Date(clock.now().valueOf() + 30_000),
    });
  } catch {
    return { outcome: "feed_failed", errorCode: "feed_unavailable" };
  }
  if (fetched.outcome !== "fetched")
    return { outcome: "feed_failed", errorCode: fetched.errorCode };
  const parsed = parseCompanyEventsCsv(fetched.text, {
    invalidRows: "skip",
    maximumBytes: 2 * 1024 * 1024,
    maximumRows: companyEventImportPolicyV1.maximumRowsPerFeed,
    source: ports.feed.source,
  });
  if (!parsed.ok) return { outcome: "invalid_feed", issue: parsed.issue };
  let insertedCount = 0;
  let duplicateCount = 0;
  const chunk = companyEventImportPolicyV1.maximumRowsPerCommand;
  for (let offset = 0; offset < parsed.rows.length; offset += chunk) {
    const result = await ports.store.ingestCompanyEvents({
      correlationId: input.correlationId,
      rows: parsed.rows.slice(offset, offset + chunk),
      source: "layoffs_fyi",
    });
    if (result.outcome !== "imported") return { outcome: "unavailable" };
    insertedCount += result.insertedCount;
    duplicateCount += result.duplicateCount;
  }
  return Object.freeze({
    outcome: "ingested",
    receivedCount: parsed.rows.length,
    insertedCount,
    duplicateCount,
    skippedRowCount: parsed.skippedRows.length,
  });
}

export { companyEventKinds };
