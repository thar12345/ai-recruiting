import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";

const migrationFilePattern =
  /^(?<version>\d{14})_(?<name>[a-z][a-z0-9]*(?:_[a-z0-9]+)*)[.]sql$/u;
const maximumMigrationNameLength = 100;
const maximumMigrationBytes = 16 * 1024 * 1024;

export interface AppliedMigration {
  readonly name: string | null;
  readonly statements: readonly string[] | null;
  readonly version: string;
}

export interface CompatibilityRevision {
  readonly releaseSha: string | null;
  readonly revision: string;
}

export interface DatabaseMigrationState {
  readonly currentRevision: string | null;
  readonly history: readonly AppliedMigration[];
  readonly revisions: readonly CompatibilityRevision[];
}

export interface MigrationFile {
  readonly filename: string;
  readonly name: string;
  readonly statements: readonly string[];
  readonly version: string;
}

export interface MigrationIdentity {
  readonly filename: string;
  readonly name: string;
  readonly version: string;
}

export interface MigrationInventoryDependencies {
  readonly isIgnored: (repositoryRelativePath: string) => boolean;
  readonly isTracked: (repositoryRelativePath: string) => boolean;
}

export class MigrationContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationContractError";
  }
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  const days = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return days[month - 1] ?? 0;
}

export function isValidMigrationVersion(version: string): boolean {
  if (!/^\d{14}$/u.test(version)) return false;

  const year = Number(version.slice(0, 4));
  const month = Number(version.slice(4, 6));
  const day = Number(version.slice(6, 8));
  const hour = Number(version.slice(8, 10));
  const minute = Number(version.slice(10, 12));
  const second = Number(version.slice(12, 14));

  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59 &&
    second >= 0 &&
    second <= 59
  );
}

export function parseMigrationFilename(filename: string): MigrationIdentity {
  const match = migrationFilePattern.exec(filename);
  const version = match?.groups?.version;
  const name = match?.groups?.name;

  if (
    version === undefined ||
    name === undefined ||
    name.length > maximumMigrationNameLength ||
    !isValidMigrationVersion(version)
  ) {
    throw new MigrationContractError(
      "Migration filenames must use a real UTC timestamp and lowercase snake_case name.",
    );
  }

  return { filename, name, version };
}

function identifierCharacter(character: string | undefined): boolean {
  return character !== undefined && /^[\p{L}\p{Nd}_$]$/u.test(character);
}

function codePointBefore(value: string, end: number): string | undefined {
  if (end <= 0) return undefined;

  const trailingCodeUnit = value.charCodeAt(end - 1);
  if (trailingCodeUnit >= 0xdc00 && trailingCodeUnit <= 0xdfff && end >= 2) {
    const leadingCodeUnit = value.charCodeAt(end - 2);
    if (leadingCodeUnit >= 0xd800 && leadingCodeUnit <= 0xdbff) {
      return value.slice(end - 2, end);
    }
  }

  return value[end - 1];
}

function beginsAtomicBlock(sql: string, end: number): boolean {
  const atomicStart = end - "ATOMIC".length;
  if (
    atomicStart < 0 ||
    sql.slice(atomicStart, end).toUpperCase() !== "ATOMIC" ||
    identifierCharacter(codePointBefore(sql, atomicStart))
  ) {
    return false;
  }

  const prefix = sql.slice(0, atomicStart).trimEnd();
  const beginStart = prefix.length - "BEGIN".length;
  return (
    beginStart >= 0 &&
    prefix.slice(beginStart).toUpperCase() === "BEGIN" &&
    !identifierCharacter(codePointBefore(prefix, beginStart))
  );
}

function normalizedStatement(token: string): string | undefined {
  const normalized = token.replace(/;+$/u, "").trim();
  return normalized.length === 0 ? undefined : normalized;
}

// Matches the repository-pinned Supabase CLI's ledger boundaries for valid
// migration SQL: quoted strings, dollar bodies, comments, parentheses, and
// SQL-standard BEGIN ATOMIC bodies may contain statement semicolons. Unlike
// the CLI tokenizer, inventory validation rejects unterminated parser states.
export function splitSupabaseSql(sql: string): readonly string[] {
  const statements: string[] = [];
  let atomicDepth = 0;
  let blockCommentDepth = 0;
  let dollarDelimiter: string | undefined;
  let index = 0;
  let lineComment = false;
  let parentheses = 0;
  let quote: "'" | '"' | undefined;
  let statementStart = 0;

  while (index < sql.length) {
    const character = sql[index];
    const next = sql[index + 1];

    if (lineComment) {
      if (character === "\n") lineComment = false;
      index += 1;
      continue;
    }

    if (blockCommentDepth > 0) {
      if (character === "/" && next === "*") {
        blockCommentDepth += 1;
        index += 2;
      } else if (character === "*" && next === "/") {
        blockCommentDepth -= 1;
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }

    if (dollarDelimiter !== undefined) {
      if (sql.startsWith(dollarDelimiter, index)) {
        index += dollarDelimiter.length;
        dollarDelimiter = undefined;
      } else {
        index += 1;
      }
      continue;
    }

    if (quote !== undefined) {
      if (character === quote && next === quote) {
        index += 2;
      } else if (character === quote) {
        quote = undefined;
        index += 1;
      } else {
        index += 1;
      }
      continue;
    }

    if (character === "-" && next === "-") {
      lineComment = true;
      index += 2;
      continue;
    }
    if (character === "/" && next === "*") {
      blockCommentDepth = 1;
      index += 2;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "\\") {
      index += next === undefined ? 1 : 2;
      continue;
    }
    if (character === "$") {
      const tag = /^\$[\p{L}\p{Nd}_]*\$/u.exec(sql.slice(index));
      if (tag !== null) {
        dollarDelimiter = tag[0];
        index += tag[0].length;
        continue;
      }
    }
    if (character === "(") {
      parentheses += 1;
      index += 1;
      continue;
    }
    if (character === ")" && parentheses > 0) {
      parentheses -= 1;
      index += 1;
      continue;
    }

    const end = index + 1;
    if (
      (character === "c" || character === "C") &&
      beginsAtomicBlock(sql, end)
    ) {
      atomicDepth += 1;
    } else if (
      atomicDepth > 0 &&
      parentheses === 0 &&
      end >= 3 &&
      sql.slice(end - 3, end).toUpperCase() === "END"
    ) {
      atomicDepth -= 1;
    }

    if (character === ";" && parentheses === 0 && atomicDepth === 0) {
      const statement = normalizedStatement(sql.slice(statementStart, end));
      if (statement !== undefined) statements.push(statement);
      statementStart = end;
    }
    index = end;
  }

  if (
    atomicDepth !== 0 ||
    blockCommentDepth !== 0 ||
    dollarDelimiter !== undefined ||
    parentheses !== 0 ||
    quote !== undefined
  ) {
    throw new MigrationContractError(
      "A Supabase migration contains unterminated SQL syntax.",
    );
  }

  const finalStatement = normalizedStatement(sql.slice(statementStart));
  if (finalStatement !== undefined) statements.push(finalStatement);
  return statements;
}

async function assertSafeDirectoryPath(
  repositoryRoot: string,
  migrationsDirectory: string,
): Promise<string> {
  if (
    !path.isAbsolute(repositoryRoot) ||
    !path.isAbsolute(migrationsDirectory)
  ) {
    throw new MigrationContractError(
      "Migration inventory paths must be absolute.",
    );
  }

  const relativeDirectory = path.relative(repositoryRoot, migrationsDirectory);
  if (
    relativeDirectory.length === 0 ||
    path.isAbsolute(relativeDirectory) ||
    relativeDirectory === ".." ||
    relativeDirectory.startsWith(`..${path.sep}`)
  ) {
    throw new MigrationContractError(
      "The Supabase migrations directory must stay inside the repository.",
    );
  }

  const components = relativeDirectory.split(path.sep);
  for (let count = 0; count <= components.length; count += 1) {
    const inspectedPath = path.join(
      repositoryRoot,
      ...components.slice(0, count),
    );
    const stats = await lstat(inspectedPath);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new MigrationContractError(
        "The Supabase migrations path must contain only regular directories.",
      );
    }
  }

  return relativeDirectory.split(path.sep).join("/");
}

export async function readMigrationInventory(
  repositoryRoot: string,
  migrationsDirectory: string,
  dependencies: MigrationInventoryDependencies,
): Promise<readonly MigrationFile[]> {
  const relativeDirectory = await assertSafeDirectoryPath(
    repositoryRoot,
    migrationsDirectory,
  );

  const entries = await readdir(migrationsDirectory, { withFileTypes: true });
  if (entries.length === 0) {
    throw new MigrationContractError(
      "At least one checked-in Supabase migration is required.",
    );
  }

  const migrations: MigrationFile[] = [];
  for (const entry of entries) {
    const entryPath = path.join(migrationsDirectory, entry.name);
    const entryStats = await lstat(entryPath);
    if (
      entry.isSymbolicLink() ||
      !entry.isFile() ||
      entryStats.isSymbolicLink() ||
      !entryStats.isFile()
    ) {
      throw new MigrationContractError(
        "The Supabase migrations directory may contain only regular SQL files.",
      );
    }

    const repositoryRelativePath = `${relativeDirectory}/${entry.name}`;
    if (
      !dependencies.isTracked(repositoryRelativePath) ||
      dependencies.isIgnored(repositoryRelativePath)
    ) {
      throw new MigrationContractError(
        "Every Supabase migration must be tracked and not ignored by Git.",
      );
    }

    if (entryStats.size > maximumMigrationBytes) {
      throw new MigrationContractError(
        "A Supabase migration exceeds the supported verification size.",
      );
    }
    const contents = await readFile(entryPath);

    let sql: string;
    try {
      sql = new TextDecoder("utf-8", { fatal: true }).decode(contents);
    } catch {
      throw new MigrationContractError(
        "Supabase migrations must contain valid UTF-8 SQL.",
      );
    }
    const statements = splitSupabaseSql(sql);
    if (statements.length === 0) {
      throw new MigrationContractError(
        "Supabase migration files must contain at least one SQL statement.",
      );
    }

    migrations.push({ ...parseMigrationFilename(entry.name), statements });
  }

  migrations.sort((left, right) => left.version.localeCompare(right.version));
  for (let index = 1; index < migrations.length; index += 1) {
    if (migrations[index - 1]?.version === migrations[index]?.version) {
      throw new MigrationContractError(
        "Supabase migration timestamps must be unique.",
      );
    }
  }

  return migrations;
}

export function verifyDatabaseMigrationState(
  migrations: readonly MigrationFile[],
  state: DatabaseMigrationState,
): void {
  if (migrations.length === 0) {
    throw new MigrationContractError(
      "At least one checked-in Supabase migration is required.",
    );
  }

  if (state.history.length !== migrations.length) {
    throw new MigrationContractError(
      "Applied Supabase migration history does not match checked-in migrations.",
    );
  }

  for (const [index, migration] of migrations.entries()) {
    const applied = state.history[index];
    if (
      applied === undefined ||
      applied.version !== migration.version ||
      applied.name !== migration.name ||
      applied.statements === null ||
      applied.statements.length !== migration.statements.length ||
      !migration.statements.every(
        (statement, statementIndex) =>
          statement === applied.statements?.[statementIndex],
      )
    ) {
      throw new MigrationContractError(
        "Applied Supabase migration history does not match checked-in migrations.",
      );
    }
  }

  if (state.revisions.length !== migrations.length) {
    throw new MigrationContractError(
      "Schema compatibility revisions do not match checked-in migrations.",
    );
  }

  for (const [index, migration] of migrations.entries()) {
    const revision = state.revisions[index];
    if (
      revision === undefined ||
      revision.revision !== migration.version ||
      revision.releaseSha !== null
    ) {
      throw new MigrationContractError(
        "Schema compatibility revisions do not match the local migration state.",
      );
    }
  }

  if (state.currentRevision !== migrations.at(-1)?.version) {
    throw new MigrationContractError(
      "The current schema revision is not the latest checked-in migration.",
    );
  }
}
