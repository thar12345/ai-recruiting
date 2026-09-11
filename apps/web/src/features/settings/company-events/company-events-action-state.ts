export type CompanyEventsFileIssue =
  | "duplicate_header"
  | "file_too_large"
  | "invalid_csv"
  | "missing_company_column"
  | "missing_date_column"
  | "missing_kind_column"
  | "no_rows"
  | "row_limit_exceeded";

export type CompanyEventsRowIssue =
  | "formula_like_value"
  | "invalid_company"
  | "invalid_count"
  | "invalid_date"
  | "invalid_domain"
  | "invalid_kind"
  | "invalid_percent"
  | "invalid_url";

export type CompanyEventsImportState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      duplicateCount: number;
      insertedCount: number;
    }>
  | Readonly<{
      status: "error";
      code:
        | "file_missing"
        | "file_too_large"
        | "invalid_source"
        | "invalid_utf8"
        | "unavailable";
    }>
  | Readonly<{
      status: "error";
      code: "invalid_file";
      issue: CompanyEventsFileIssue;
    }>
  | Readonly<{
      status: "error";
      code: "invalid_rows";
      rows: readonly Readonly<{
        issue: CompanyEventsRowIssue | null;
        rowNumber: number;
      }>[];
    }>;

export const initialCompanyEventsImportState = Object.freeze({
  status: "idle",
} as const satisfies CompanyEventsImportState);
