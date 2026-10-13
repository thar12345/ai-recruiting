import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Client } from "pg";

export const trainingDatasetColumnDispositions = Object.freeze([
  "audit-only",
  "coarsen",
  "gate",
  "include",
  "pseudonymize",
  "read-for-scrub",
  "selection-only",
] as const);
export type TrainingDatasetColumnDisposition =
  (typeof trainingDatasetColumnDispositions)[number];
export type TrainingDatasetCoarsenPrecision = "day" | "month";

/** Granted to the dataset reader but never written to a release. */
const neverWrittenDispositions: ReadonlySet<TrainingDatasetColumnDisposition> =
  new Set(["read-for-scrub", "selection-only"]);

export type TrainingDatasetClassifiedColumn = Readonly<
  | {
      disposition: Exclude<
        TrainingDatasetColumnDisposition,
        "coarsen" | "pseudonymize"
      >;
      name: string;
    }
  | {
      disposition: "coarsen";
      name: string;
      precision: TrainingDatasetCoarsenPrecision;
    }
  | { disposition: "pseudonymize"; name: string; scope: string }
>;

export interface TrainingDatasetClassifiedTable {
  readonly columns: readonly TrainingDatasetClassifiedColumn[];
  readonly name: string;
  /** The release file the table's rows are written to; null when never written. */
  readonly output: string | null;
  /** The dataset reader policy's filter as `pg_get_expr` renders it. */
  readonly rowFilter: string;
}

export interface TrainingDatasetColumnClassification {
  readonly dispositions: Readonly<
    Record<TrainingDatasetColumnDisposition, string>
  >;
  readonly formatVersion: 1;
  readonly tables: readonly TrainingDatasetClassifiedTable[];
}

export interface DatasetReaderPolicy {
  readonly command: string;
  readonly name: string;
  readonly permissive: boolean;
  readonly qual: string | null;
  readonly reader_only: boolean;
}

export interface DatasetRelationInventoryRow {
  readonly granted_columns: readonly string[];
  readonly name: string;
  readonly reader_policies: readonly DatasetReaderPolicy[];
  readonly relkind: string;
  readonly row_security: boolean;
  readonly table_select: boolean;
}

export interface VerifiedTrainingDatasetClassification {
  readonly neverWrittenColumns: readonly string[];
  readonly readForScrubColumns: readonly string[];
  readonly tables: readonly TrainingDatasetClassifiedTable[];
}

const classificationPath = fileURLToPath(
  new URL(
    "../../infrastructure/training-dataset/column-classification.json",
    import.meta.url,
  ),
);
const tableName = /^app[.][a-z][a-z0-9_]{0,62}$/u;
const columnName = /^[a-z][a-z0-9_]{0,62}$/u;
const pseudonymScope = /^[a-z][a-z_]{0,62}$/u;
const outputPath = /^(?:calibration|tables)\/[a-z][a-z0-9_]{0,62}[.]jsonl$/u;
const invalid = "Invalid training dataset column classification.";
const incomplete = "The training dataset column classification is incomplete.";
const wider =
  "The training dataset reader can read beyond its column classification.";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  return (
    Object.keys(value).sort().join("\n") === [...expected].sort().join("\n")
  );
}

function sortedUnique(names: readonly string[]): boolean {
  return (
    new Set(names).size === names.length &&
    names.every((name, index) => index === 0 || names[index - 1]! < name)
  );
}

function isDisposition(
  value: unknown,
): value is TrainingDatasetColumnDisposition {
  return (
    typeof value === "string" &&
    (trainingDatasetColumnDispositions as readonly string[]).includes(value)
  );
}

function parseColumn(value: unknown): TrainingDatasetClassifiedColumn {
  if (
    !record(value) ||
    typeof value.name !== "string" ||
    !columnName.test(value.name) ||
    !isDisposition(value.disposition)
  ) {
    throw new Error(invalid);
  }
  const { disposition, name } = value;
  if (disposition === "coarsen") {
    if (
      !exactKeys(value, ["disposition", "name", "precision"]) ||
      (value.precision !== "day" && value.precision !== "month")
    ) {
      throw new Error(invalid);
    }
    return Object.freeze({ disposition, name, precision: value.precision });
  }
  if (disposition === "pseudonymize") {
    if (
      !exactKeys(value, ["disposition", "name", "scope"]) ||
      typeof value.scope !== "string" ||
      !pseudonymScope.test(value.scope)
    ) {
      throw new Error(invalid);
    }
    return Object.freeze({ disposition, name, scope: value.scope });
  }
  if (!exactKeys(value, ["disposition", "name"])) throw new Error(invalid);
  return Object.freeze({ disposition, name });
}

function parseTable(value: unknown): TrainingDatasetClassifiedTable {
  if (
    !record(value) ||
    !(
      exactKeys(value, ["columns", "name", "output"]) ||
      exactKeys(value, ["columns", "name", "output", "rowFilter"])
    ) ||
    typeof value.name !== "string" ||
    !tableName.test(value.name) ||
    !(
      value.output === null ||
      (typeof value.output === "string" && outputPath.test(value.output))
    ) ||
    !Array.isArray(value.columns) ||
    value.columns.length === 0
  ) {
    throw new Error(invalid);
  }
  // An absent rowFilter means the policy reads every row; writing "true"
  // explicitly would give the same table two spellings.
  if (
    "rowFilter" in value &&
    (typeof value.rowFilter !== "string" ||
      value.rowFilter.trim() !== value.rowFilter ||
      value.rowFilter.length === 0 ||
      value.rowFilter === "true")
  ) {
    throw new Error(invalid);
  }
  const columns = Object.freeze(value.columns.map(parseColumn));
  if (!sortedUnique(columns.map(({ name }) => name))) throw new Error(invalid);
  const written = columns.some(
    ({ disposition }) => !neverWrittenDispositions.has(disposition),
  );
  // A table with an output must write something; one without must not.
  if (written !== (value.output !== null)) throw new Error(invalid);
  return Object.freeze({
    columns,
    name: value.name,
    output: value.output,
    rowFilter: typeof value.rowFilter === "string" ? value.rowFilter : "true",
  });
}

export function parseTrainingDatasetColumnClassification(
  value: unknown,
): TrainingDatasetColumnClassification {
  if (
    !record(value) ||
    !exactKeys(value, ["dispositions", "formatVersion", "tables"]) ||
    value.formatVersion !== 1 ||
    !record(value.dispositions) ||
    !exactKeys(value.dispositions, trainingDatasetColumnDispositions) ||
    !Object.values(value.dispositions).every(
      (description) =>
        typeof description === "string" && description.trim().length > 0,
    ) ||
    !Array.isArray(value.tables) ||
    value.tables.length === 0
  ) {
    throw new Error(invalid);
  }
  const tables = Object.freeze(value.tables.map(parseTable));
  if (!sortedUnique(tables.map(({ name }) => name))) throw new Error(invalid);
  return Object.freeze({
    dispositions: Object.freeze(
      Object.fromEntries(
        trainingDatasetColumnDispositions.map((disposition) => [
          disposition,
          (value.dispositions as Record<string, string>)[disposition]!,
        ]),
      ) as Record<TrainingDatasetColumnDisposition, string>,
    ),
    formatVersion: 1,
    tables,
  });
}

export function readTrainingDatasetColumnClassification(): TrainingDatasetColumnClassification {
  return parseTrainingDatasetColumnClassification(
    JSON.parse(readFileSync(classificationPath, "utf8")) as unknown,
  );
}

function qualifiedColumns(
  classification: TrainingDatasetColumnClassification,
  include: (column: TrainingDatasetClassifiedColumn) => boolean,
): readonly string[] {
  return Object.freeze(
    classification.tables.flatMap((table) =>
      table.columns
        .filter(include)
        .map((column) => `${table.name}.${column.name}`),
    ),
  );
}

/** `app.<table>.<column>` for every column read only to scrub names. */
export function trainingDatasetReadForScrubColumns(
  classification: TrainingDatasetColumnClassification,
): readonly string[] {
  return qualifiedColumns(
    classification,
    ({ disposition }) => disposition === "read-for-scrub",
  );
}

/** `app.<table>.<column>` for every granted column no release may contain. */
export function trainingDatasetNeverWrittenColumns(
  classification: TrainingDatasetColumnClassification,
): readonly string[] {
  return qualifiedColumns(classification, ({ disposition }) =>
    neverWrittenDispositions.has(disposition),
  );
}

/**
 * One row per relation in app and private: which columns the dataset reader
 * may select, whether it holds a table-level SELECT, and every policy that
 * applies to it (named for it or for PUBLIC).
 */
export async function readDatasetColumnInventory(
  client: Pick<Client, "query">,
): Promise<readonly DatasetRelationInventoryRow[]> {
  const result = await client.query<DatasetRelationInventoryRow>(
    `select
       namespace.nspname || '.' || relation.relname as name,
       relation.relkind::text as relkind,
       relation.relrowsecurity as row_security,
       pg_catalog.has_table_privilege(
         'provena_dataset_reader',
         relation.oid,
         'SELECT'
       ) as table_select,
       array(
         select attribute.attname::text
         from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = relation.oid
           and attribute.attnum > 0
           and not attribute.attisdropped
           and pg_catalog.has_column_privilege(
             'provena_dataset_reader',
             relation.oid,
             attribute.attnum,
             'SELECT'
           )
         order by attribute.attname collate pg_catalog."C" asc
       ) as granted_columns,
       coalesce((
         select pg_catalog.jsonb_agg(
           pg_catalog.jsonb_build_object(
             'name', policy.polname::text,
             'permissive', policy.polpermissive,
             'command', policy.polcmd::text,
             'reader_only',
               policy.polroles = array[
                 'provena_dataset_reader'::pg_catalog.regrole
               ]::oid[],
             'qual', pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
           )
           order by policy.polname collate pg_catalog."C" asc
         )
         from pg_catalog.pg_policy as policy
         where policy.polrelid = relation.oid
           and (
             0::oid = any(policy.polroles)
             or 'provena_dataset_reader'::pg_catalog.regrole
               = any(policy.polroles)
           )
       ), '[]'::jsonb) as reader_policies
     from pg_catalog.pg_class as relation
     inner join pg_catalog.pg_namespace as namespace
       on namespace.oid = relation.relnamespace
     where namespace.nspname in ('app', 'private')
       and relation.relkind in ('f', 'm', 'p', 'r', 'v')
     order by (namespace.nspname || '.' || relation.relname)
       collate pg_catalog."C" asc`,
  );
  return result.rows;
}

/**
 * The live grants must equal the classification exactly: every granted column
 * is classified, every classified column is granted, no relation is readable
 * as a whole, and each classified table carries exactly its own row-security
 * policy with the classified filter.
 */
export function verifyTrainingDatasetColumnClassification(
  classification: TrainingDatasetColumnClassification,
  inventory: readonly DatasetRelationInventoryRow[],
): VerifiedTrainingDatasetClassification {
  const inventoryNames = inventory.map(({ name }) => name);
  if (new Set(inventoryNames).size !== inventoryNames.length) {
    throw new Error(incomplete);
  }
  const classifiedByName = new Map(
    classification.tables.map((table) => [table.name, table]),
  );
  const inventoryByName = new Map(inventory.map((row) => [row.name, row]));
  for (const table of classification.tables) {
    if (!inventoryByName.has(table.name)) throw new Error(incomplete);
  }

  for (const row of inventory) {
    const table = classifiedByName.get(row.name);
    const classifiedColumns =
      table?.columns.map(({ name }) => name).join("\n") ?? "";
    if ([...row.granted_columns].sort().join("\n") !== classifiedColumns) {
      throw new Error(incomplete);
    }
    if (row.table_select) throw new Error(wider);
    if (table === undefined) {
      if (row.reader_policies.length > 0) throw new Error(wider);
      continue;
    }
    const [policy, ...others] = row.reader_policies;
    if (
      (row.relkind !== "r" && row.relkind !== "p") ||
      !row.row_security ||
      policy === undefined ||
      others.length > 0 ||
      policy.name !==
        `${row.name.slice("app.".length)}_dataset_reader_select` ||
      !policy.permissive ||
      policy.command !== "r" ||
      !policy.reader_only ||
      policy.qual !== table.rowFilter
    ) {
      throw new Error(wider);
    }
  }

  return Object.freeze({
    neverWrittenColumns: trainingDatasetNeverWrittenColumns(classification),
    readForScrubColumns: trainingDatasetReadForScrubColumns(classification),
    tables: classification.tables,
  });
}
