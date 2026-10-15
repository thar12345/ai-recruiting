import {
  evaluateManualSuppressionIntent,
  type NormalizedSuppressionIdentifier,
} from "@provena/domain";

export const maximumSuppressionCsvBytes = 500_000;
export const maximumSuppressionCsvRows = 1_000;
export type RoleSuppressionEntry = Readonly<{
  displayName: string;
  email: string;
  linkedInUrl: string;
}>;
export type PreparedRoleSuppression = Readonly<{
  displayName: string;
  identifiers: readonly NormalizedSuppressionIdentifier[];
}>;
export type SuppressionCsvErrorCode =
  | "format"
  | "headers"
  | "empty"
  | "too-large"
  | "invalid-name"
  | "invalid-email"
  | "invalid-linkedin"
  | "identifier-required";
export type SuppressionCsvResult =
  | Readonly<{ ok: true; entries: readonly RoleSuppressionEntry[] }>
  | Readonly<{ ok: false; code: SuppressionCsvErrorCode; row: number | null }>;

export function prepareRoleIntakeSuppressions(
  input: unknown,
): readonly PreparedRoleSuppression[] | null {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maximumSuppressionCsvRows)
    return null;
  const entries: PreparedRoleSuppression[] = [];
  for (const entry of input) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      return null;
    const fields: Readonly<Record<string, unknown>> = entry;
    const value = evaluateManualSuppressionIntent({
      displayName: fields.displayName,
      email: fields.email,
      linkedInUrl: fields.linkedInUrl,
      reasonNote: null,
    });
    if (!value.ok) return null;
    entries.push({
      displayName: value.value.displayName,
      identifiers: value.value.identifiers,
    });
  }
  return entries;
}

/** Quoted commas, escaped quotes and embedded newlines follow CSV record boundaries. */
export function parseRoleSuppressionCsv(input: unknown): SuppressionCsvResult {
  const fail = (
    code: SuppressionCsvErrorCode,
    row: number | null = null,
  ): SuppressionCsvResult => ({ ok: false, code, row });
  if (typeof input !== "string") return fail("format");
  if (new TextEncoder().encode(input).length > maximumSuppressionCsvBytes)
    return fail("too-large");
  const text = input.replace(/^\uFEFF/u, "");
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += char;
      continue;
    }
    if (char === '"') {
      if (cell !== "" || closed) return fail("format", records.length + 1);
      quoted = true;
    } else if (char === "," || char === "\n" || char === "\r") {
      record.push(cell);
      cell = "";
      closed = false;
      if (char !== ",") {
        if (char === "\r" && text[index + 1] === "\n") index++;
        records.push(record);
        record = [];
        if (records.length > maximumSuppressionCsvRows + 1)
          return fail("too-large");
      }
    } else {
      if (closed) return fail("format", records.length + 1);
      cell += char;
    }
  }
  if (quoted) return fail("format", records.length + 1);
  if (cell !== "" || record.length > 0 || closed)
    records.push([...record, cell]);
  if (records.length > maximumSuppressionCsvRows + 1) return fail("too-large");
  const headers = records.shift()?.map((header) => {
    const normalized = header.trim().toLowerCase();
    switch (normalized) {
      case "email address":
        return "email";
      case "linkedin url":
        return "linkedin";
      default:
        return normalized;
    }
  });
  if (
    !headers ||
    headers.length !== 3 ||
    new Set(headers).size !== 3 ||
    !["name", "email", "linkedin"].every((header) => headers.includes(header))
  )
    return fail("headers");
  if (records.length === 0) return fail("empty");
  const entries: RoleSuppressionEntry[] = [];
  for (const [index, values] of records.entries()) {
    const row = index + 2;
    if (values.length !== 3) return fail("format", row);
    const entry = {
      displayName: values[headers.indexOf("name")]!,
      email: values[headers.indexOf("email")]!,
      linkedInUrl: values[headers.indexOf("linkedin")]!,
    };
    const result = evaluateManualSuppressionIntent({
      ...entry,
      reasonNote: null,
    });
    if (!result.ok) {
      switch (result.error.code) {
        case "invalid_suppression_name":
          return fail("invalid-name", row);
        case "invalid_suppression_email":
          return fail("invalid-email", row);
        case "invalid_suppression_linkedin_url":
          return fail("invalid-linkedin", row);
        default:
          return fail("identifier-required", row);
      }
    }
    entries.push(entry);
  }
  return { ok: true, entries };
}
