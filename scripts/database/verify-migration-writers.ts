import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Report every column a migration declares that nothing in that same migration
 * writes.
 *
 * A column declared and never written is a contract the schema advertises and
 * the migration cannot honour. Five were found in one migration by three
 * different consumers, each only when someone tried to use it, and one had
 * reached the point of carrying a check constraint, a partial index and a
 * passing test that defended it. Mutation testing cannot find them: a mutation
 * proves a branch is reachable from the test, never that the state is reachable
 * from production.
 *
 * Table-aware deliberately. A first version pooled written column names across
 * every table, so one table's `last_error_code` read as written because a
 * different table has a column of that name — the sweep under-reported the
 * exact defect it exists to find, which is worse than not running it. It now
 * matches writes against the table they name.
 *
 * Over-reports rather than under-reports in the other direction: a human reads
 * the output, so a false positive costs a glance.
 */

const keywords = new Set([
  "and",
  "as",
  "boolean",
  "cascade",
  "case",
  "check",
  "constraint",
  "default",
  "delete",
  "else",
  "end",
  "false",
  "foreign",
  "from",
  "in",
  "integer",
  "is",
  "key",
  "not",
  "null",
  "on",
  "or",
  "primary",
  "references",
  "restrict",
  "select",
  "text",
  "then",
  "true",
  "unique",
  "update",
  "uuid",
  "when",
  "where",
]);

/** Supplied by a column default; no command needs to name them. */
const defaulted = new Set(["created_at", "id", "received_at", "updated_at"]);

export interface UnwrittenColumn {
  readonly column: string;
  readonly table: string;
}

function withoutComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.split("--", 1)[0] ?? "")
    .join("\n");
}

function namesIn(fragment: string): readonly string[] {
  return (fragment.match(/[a-z_][a-z0-9_]*/gu) ?? []).filter(
    (name) => !keywords.has(name),
  );
}

/**
 * A column carrying a `default` is filled by the database, so no command has to
 * name it. Detected from the declaration rather than listed by name, because a
 * hardcoded list is the same "declared once, believed after it changed" hazard
 * this whole check exists to find.
 */
function declaredColumns(sql: string): Map<string, readonly string[]> {
  const tables = new Map<string, string[]>();
  const collect = (table: string, columns: readonly string[]): void => {
    tables.set(table, [...(tables.get(table) ?? []), ...columns]);
  };
  for (const match of sql.matchAll(
    /create table (app\.\w+) \(([\s\S]*?)\n\);/gu,
  )) {
    const columns: string[] = [];
    for (const line of (match[2] ?? "").split("\n")) {
      const stripped = (line.split("--", 1)[0] ?? "").trim();
      if (/\bdefault\b/iu.test(stripped)) continue;
      const [name = "", next = ""] = stripped.split(/\s+/u);
      // A constraint's continuation line often begins with a column name —
      // `dispatch_attempt >= 0 and ...` — which read as a declaration and
      // produced a false positive that happened to name a real defect. A
      // declaration's second token is a type; require that. A checker with
      // false positives teaches people to skim it, which costs more than the
      // check is worth.
      const declaration = /^[a-z][a-z0-9_. ]*(\[\])?$/u.test(
        next.replace(/,$/u, ""),
      );
      if (
        /^[a-z_][a-z0-9_]*$/u.test(name.replace(/,$/u, "")) &&
        !keywords.has(name) &&
        declaration
      ) {
        columns.push(name.replace(/,$/u, ""));
      }
    }
    collect(match[1] ?? "", columns);
  }
  for (const match of sql.matchAll(
    /alter table (app\.\w+)\s+add column (\w+)([^;]*);/gu,
  )) {
    if (/\bdefault\b/iu.test(match[3] ?? "")) continue;
    collect(match[1] ?? "", [match[2] ?? ""]);
  }
  return tables;
}

function writtenColumns(code: string, table: string): ReadonlySet<string> {
  const written = new Set<string>();
  const quoted = table.replace(/[.]/gu, "[.]");
  for (const match of code.matchAll(
    new RegExp(`insert into ${quoted}\\s*\\(([^)]*)\\)`, "gsu"),
  )) {
    for (const name of namesIn(match[1] ?? "")) written.add(name);
  }
  for (const match of code.matchAll(
    new RegExp(`update ${quoted}\\b([\\s\\S]*?)(?:\\bwhere\\b|;)`, "gu"),
  )) {
    const body = match[1] ?? "";
    const set = body.toLowerCase().indexOf("set");
    if (set < 0) continue;
    for (const assignment of body
      .slice(set)
      .matchAll(/([a-z_][a-z0-9_]*)\s*=/gu)) {
      const name = assignment[1] ?? "";
      if (!keywords.has(name)) written.add(name);
    }
  }
  return written;
}

/**
 * `generated` names columns the database itself fills — a routing segment with
 * a `gen_random_uuid()` default, say — which no command should ever set.
 */
export function findUnwrittenColumns(
  sql: string,
  generated: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): readonly UnwrittenColumn[] {
  const code = withoutComments(sql);
  const unwritten: UnwrittenColumn[] = [];
  for (const [table, columns] of declaredColumns(sql)) {
    const written = writtenColumns(code, table);
    const exempt = generated.get(table) ?? new Set<string>();
    for (const column of [...new Set(columns)].sort()) {
      if (written.has(column) || defaulted.has(column) || exempt.has(column)) {
        continue;
      }
      unwritten.push({ column, table });
    }
  }
  return unwritten;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  const path = process.argv[2];
  if (path === undefined) {
    console.error("usage: verify-migration-writers.ts <migration.sql>");
    process.exitCode = 1;
  } else {
    const unwritten = findUnwrittenColumns(readFileSync(path, "utf8"));
    for (const { column, table } of unwritten) {
      console.log(`${table}.${column} is declared and never written`);
    }
    console.log(
      unwritten.length === 0
        ? "Every column this migration declares has a writer."
        : `${unwritten.length} column(s) declared without a writer.`,
    );
    process.exitCode = unwritten.length === 0 ? 0 : 1;
  }
}
