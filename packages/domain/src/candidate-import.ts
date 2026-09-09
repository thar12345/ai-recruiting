import { normalizeSuppressionLinkedInUrl } from "./company-suppression.ts";

export const candidateImportColumns = Object.freeze([
  "linkedin_url",
  "full_name",
  "company",
  "title",
  "location",
  "profile_text",
] as const);
export const candidateImportMaximumBytes = 1024 * 1024;
export const candidateImportMaximumRows = 50;

export type CandidateImportColumn = (typeof candidateImportColumns)[number];
export type CandidateImportKind = "candidate_csv" | "linkedin_urls";
export type CandidateImportIssueCode =
  | "duplicate_header"
  | "duplicate_row"
  | "file_too_large"
  | "formula_like_value"
  | "invalid_csv"
  | "invalid_linkedin_url"
  | "missing_identity"
  | "no_rows"
  | "row_limit_exceeded"
  | "unknown_header";

export type CandidateImportNormalizedRow = Readonly<{
  company: string | null;
  fullName: string | null;
  linkedInUrl: string | null;
  location: string | null;
  profileText: string | null;
  title: string | null;
}>;

export type CandidateImportPreviewRow = Readonly<{
  duplicateOfRowNumber: number | null;
  issues: readonly CandidateImportIssueCode[];
  normalized: CandidateImportNormalizedRow;
  raw: Readonly<Partial<Record<CandidateImportColumn, string>>>;
  rowNumber: number;
  selectable: boolean;
}>;

export type CandidateImportPreview = Readonly<{
  byteCount: number;
  globalIssues: readonly CandidateImportIssueCode[];
  kind: CandidateImportKind;
  rows: readonly CandidateImportPreviewRow[];
  supportedColumns: typeof candidateImportColumns;
}>;

type CsvParseResult =
  | Readonly<{ ok: true; records: readonly (readonly string[])[] }>
  | Readonly<{ ok: false }>;

const formulaPrefix = /^[\t ]*[=+\-@]/u;
const blankLine = /^[\t ]*$/u;

function csvRecords(input: string): CsvParseResult {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index] ?? "";
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (
      closedQuote &&
      character !== "," &&
      character !== "\r" &&
      character !== "\n"
    )
      return Object.freeze({ ok: false });
    if (character === '"') {
      if (field !== "" || closedQuote) return Object.freeze({ ok: false });
      quoted = true;
      continue;
    }
    if (character === ",") {
      record.push(field);
      field = "";
      closedQuote = false;
      continue;
    }
    if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      closedQuote = false;
      continue;
    }
    field += character;
  }
  if (quoted) return Object.freeze({ ok: false });
  if (field !== "" || record.length > 0 || closedQuote) {
    record.push(field);
    records.push(record);
  }
  return Object.freeze({ ok: true, records });
}

function cleanValue(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = value.trim().replace(/\s+/gu, " ");
  return cleaned === "" ? null : cleaned;
}

function emptyNormalized(): CandidateImportNormalizedRow {
  return Object.freeze({
    company: null,
    fullName: null,
    linkedInUrl: null,
    location: null,
    profileText: null,
    title: null,
  });
}

function normalizeRow(
  raw: Readonly<Partial<Record<CandidateImportColumn, string>>>,
): Readonly<{
  issues: CandidateImportIssueCode[];
  normalized: CandidateImportNormalizedRow;
}> {
  const issues: CandidateImportIssueCode[] = [];
  const formulaLike = Object.values(raw).some((value) =>
    formulaPrefix.test(value),
  );
  if (formulaLike) issues.push("formula_like_value");
  const linkedIn = cleanValue(raw.linkedin_url);
  let linkedInUrl: string | null = null;
  if (linkedIn !== null) {
    const parsed = normalizeSuppressionLinkedInUrl(linkedIn);
    if (parsed.ok) linkedInUrl = parsed.value.normalizedValue;
    else issues.push("invalid_linkedin_url");
  }
  const fullName = cleanValue(raw.full_name);
  const company = cleanValue(raw.company);
  if (linkedInUrl === null && (fullName === null || company === null))
    issues.push("missing_identity");
  return Object.freeze({
    issues,
    normalized: Object.freeze({
      company,
      fullName,
      linkedInUrl,
      location: cleanValue(raw.location),
      profileText: cleanValue(raw.profile_text),
      title: cleanValue(raw.title),
    }),
  });
}

function duplicateKey(row: CandidateImportNormalizedRow): string | null {
  if (row.linkedInUrl !== null) return `url:${row.linkedInUrl}`;
  if (row.fullName === null || row.company === null) return null;
  return `name:${row.fullName.toLocaleLowerCase("en-US")}|${row.company.toLocaleLowerCase("en-US")}`;
}

function finalizeRows(
  inputs: readonly Readonly<{
    raw: Readonly<Partial<Record<CandidateImportColumn, string>>>;
    rowNumber: number;
  }>[],
): readonly CandidateImportPreviewRow[] {
  const firstRows = new Map<string, number>();
  return inputs.map(({ raw, rowNumber }) => {
    const parsed = normalizeRow(raw);
    const key = duplicateKey(parsed.normalized);
    const duplicateOfRowNumber =
      key === null ? null : (firstRows.get(key) ?? null);
    if (key !== null && duplicateOfRowNumber === null)
      firstRows.set(key, rowNumber);
    const issues = [...parsed.issues];
    if (duplicateOfRowNumber !== null) issues.push("duplicate_row");
    return Object.freeze({
      duplicateOfRowNumber,
      issues: Object.freeze(issues),
      normalized: parsed.normalized,
      raw,
      rowNumber,
      selectable: issues.length === 0,
    });
  });
}

function byteCount(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

export function parseCandidateCsv(input: string): CandidateImportPreview {
  const bytes = byteCount(input);
  const parsed = csvRecords(
    input.startsWith("\uFEFF") ? input.slice(1) : input,
  );
  if (!parsed.ok)
    return Object.freeze({
      byteCount: bytes,
      globalIssues: Object.freeze(["invalid_csv" as const]),
      kind: "candidate_csv",
      rows: Object.freeze([]),
      supportedColumns: candidateImportColumns,
    });
  const [headerRecord = [], ...candidateRecords] = parsed.records;
  const headers = headerRecord.map((header) => header.trim());
  const globalIssues: CandidateImportIssueCode[] = [];
  if (bytes > candidateImportMaximumBytes) globalIssues.push("file_too_large");
  const seenHeaders = new Set<string>();
  for (const header of headers) {
    if (!candidateImportColumns.includes(header as CandidateImportColumn))
      globalIssues.push("unknown_header");
    if (seenHeaders.has(header)) globalIssues.push("duplicate_header");
    seenHeaders.add(header);
  }
  const meaningful = candidateRecords.filter((record) =>
    record.some((value) => !blankLine.test(value)),
  );
  if (meaningful.length === 0) globalIssues.push("no_rows");
  if (meaningful.length > candidateImportMaximumRows)
    globalIssues.push("row_limit_exceeded");
  const inputs = meaningful
    .slice(0, candidateImportMaximumRows)
    .map((record, index) => {
      const raw: Partial<Record<CandidateImportColumn, string>> = {};
      for (const [columnIndex, value] of record.entries()) {
        const header = headers[columnIndex];
        if (candidateImportColumns.includes(header as CandidateImportColumn))
          raw[header as CandidateImportColumn] = value;
      }
      if (record.length !== headers.length) globalIssues.push("invalid_csv");
      return Object.freeze({ raw: Object.freeze(raw), rowNumber: index + 2 });
    });
  return Object.freeze({
    byteCount: bytes,
    globalIssues: Object.freeze([...new Set(globalIssues)]),
    kind: "candidate_csv",
    rows: Object.freeze(finalizeRows(inputs)),
    supportedColumns: candidateImportColumns,
  });
}

export function parseCandidateLinkedInUrls(
  input: string,
): CandidateImportPreview {
  const bytes = byteCount(input);
  const lines = input
    .replace(/^\uFEFF/u, "")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const globalIssues: CandidateImportIssueCode[] = [];
  if (bytes > candidateImportMaximumBytes) globalIssues.push("file_too_large");
  if (lines.length === 0) globalIssues.push("no_rows");
  if (lines.length > candidateImportMaximumRows)
    globalIssues.push("row_limit_exceeded");
  const inputs = lines
    .slice(0, candidateImportMaximumRows)
    .map((value, index) =>
      Object.freeze({
        raw: Object.freeze({ linkedin_url: value }),
        rowNumber: index + 1,
      }),
    );
  return Object.freeze({
    byteCount: bytes,
    globalIssues: Object.freeze(globalIssues),
    kind: "linkedin_urls",
    rows: Object.freeze(finalizeRows(inputs)),
    supportedColumns: candidateImportColumns,
  });
}

export function candidateImportPreviewIsWithinBounds(
  preview: CandidateImportPreview,
): boolean {
  return (
    preview.byteCount <= candidateImportMaximumBytes &&
    preview.globalIssues.length === 0
  );
}

export function canonicalCandidateImportSelection(
  preview: CandidateImportPreview,
  selectedRowNumbers: readonly number[],
): string | null {
  if (!candidateImportPreviewIsWithinBounds(preview)) return null;
  const selected = [...new Set(selectedRowNumbers)].sort(
    (left, right) => left - right,
  );
  if (selected.length === 0 || selected.length > candidateImportMaximumRows)
    return null;
  const byNumber = new Map(preview.rows.map((row) => [row.rowNumber, row]));
  const rows = selected.map((rowNumber) => byNumber.get(rowNumber));
  if (rows.some((row) => row === undefined || !row.selectable)) return null;
  return JSON.stringify({
    kind: preview.kind,
    rows: rows.map((row) => ({
      rowNumber: row?.rowNumber,
      value: row?.normalized,
    })),
    schemaVersion: 1,
  });
}

export async function checksumCandidateImportSelection(
  preview: CandidateImportPreview,
  selectedRowNumbers: readonly number[],
): Promise<string | null> {
  const canonical = canonicalCandidateImportSelection(
    preview,
    selectedRowNumbers,
  );
  if (canonical === null) return null;
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function emptyCandidateImportNormalizedRow(): CandidateImportNormalizedRow {
  return emptyNormalized();
}
