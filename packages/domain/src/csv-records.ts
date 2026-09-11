export type CsvRecordsResult =
  | Readonly<{ ok: true; records: readonly (readonly string[])[] }>
  | Readonly<{ ok: false }>;

/**
 * RFC 4180-style records: quoted fields may contain commas, newlines and doubled
 * quotes; a quote may only open a field. Malformed quoting fails the whole input.
 */
export function parseCsvRecords(input: string): CsvRecordsResult {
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
