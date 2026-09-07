import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { provenPgCatalogNames } from "./proven-pg-catalog-names.js";
import { repositoryRoot } from "./supabase-cli.js";

const failureMessage =
  "Checked SQL references a pg_catalog name that no applied migration has proven.";
const remedy =
  "Confirm the reference resolves against a running database, then list the name in scripts/database/proven-pg-catalog-names.ts.";
const unreadableReference = "<unreadable>";

/**
 * `pg_catalog` never appears bare in checked SQL, so the token itself is the
 * anchor: a match without a readable dotted name is reported rather than
 * skipped, which keeps a whitespace-separated or exotic reference from passing
 * unseen. The lookarounds stop `my_pg_catalog_helper` from matching.
 */
const referencePattern =
  /(?<![A-Za-z0-9_$])pg_catalog(?![A-Za-z0-9_$])(?:\.(?<reference>"[^"\n]*"|[A-Za-z_][A-Za-z0-9_$]*))?/gu;

interface ScannedRoot {
  readonly extensions: readonly string[];
  readonly relativeDirectory: string;
}

const scannedRoots: readonly ScannedRoot[] = [
  { extensions: [".sql"], relativeDirectory: "supabase/migrations" },
  { extensions: [".ts"], relativeDirectory: "packages/database/src" },
];

/** Prisma writes this directory; it is generated output rather than authored SQL. */
const ignoredRelativeDirectories: readonly string[] = [
  "packages/database/src/generated",
];

export interface PgCatalogReference {
  readonly line: number;
  readonly name: string;
  readonly relativePath: string;
}

export interface PgCatalogScanResult {
  readonly references: readonly PgCatalogReference[];
  readonly unproven: readonly PgCatalogReference[];
}

export class PgCatalogNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PgCatalogNameError";
  }
}

export function extractPgCatalogReferences(
  relativePath: string,
  contents: string,
): readonly PgCatalogReference[] {
  const references: PgCatalogReference[] = [];
  let line = 1;
  let lineStart = 0;

  for (const match of contents.matchAll(referencePattern)) {
    const index = match.index;
    while (lineStart < index) {
      if (contents[lineStart] === "\n") line += 1;
      lineStart += 1;
    }
    references.push({
      line,
      name: match.groups?.reference ?? unreadableReference,
      relativePath,
    });
  }

  return references;
}

async function scanFile(
  absolutePath: string,
  relativePath: string,
): Promise<readonly PgCatalogReference[]> {
  return extractPgCatalogReferences(
    relativePath,
    await readFile(absolutePath, "utf8"),
  );
}

async function scanDirectory(
  root: string,
  relativeDirectory: string,
  extensions: readonly string[],
): Promise<readonly PgCatalogReference[]> {
  if (ignoredRelativeDirectories.includes(relativeDirectory)) return [];

  const absoluteDirectory = path.join(root, relativeDirectory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

  const references: PgCatalogReference[] = [];
  for (const entry of entries) {
    const relativePath = `${relativeDirectory}/${entry.name}`;
    const absolutePath = path.join(absoluteDirectory, entry.name);

    if (entry.isDirectory()) {
      references.push(...(await scanDirectory(root, relativePath, extensions)));
      continue;
    }
    if (!extensions.includes(path.extname(entry.name))) continue;

    const stats = await lstat(absolutePath);
    if (!entry.isFile() || stats.isSymbolicLink() || !stats.isFile()) {
      throw new PgCatalogNameError(
        `${relativePath} is not a regular file and cannot be scanned.`,
      );
    }
    references.push(...(await scanFile(absolutePath, relativePath)));
  }

  return references;
}

export function unprovenReferences(
  references: readonly PgCatalogReference[],
  provenNames: readonly string[],
): readonly PgCatalogReference[] {
  const proven = new Set(provenNames);
  return references.filter(({ name }) => !proven.has(name));
}

export async function scanPgCatalogNames(
  root: string,
): Promise<PgCatalogScanResult> {
  if (!path.isAbsolute(root)) {
    throw new PgCatalogNameError(
      "The pg_catalog name verifier requires an absolute repository directory.",
    );
  }

  const references: PgCatalogReference[] = [];
  for (const { extensions, relativeDirectory } of scannedRoots) {
    references.push(
      ...(await scanDirectory(root, relativeDirectory, extensions)),
    );
  }

  return {
    references,
    unproven: unprovenReferences(references, provenPgCatalogNames),
  };
}

export function distinctNames(
  references: readonly PgCatalogReference[],
): readonly string[] {
  return [...new Set(references.map(({ name }) => name))].sort();
}

export async function runPgCatalogNameVerification(
  root: string,
  stderr: (message: string) => void,
  stdout: (message: string) => void,
): Promise<number> {
  let result: PgCatalogScanResult;
  try {
    result = await scanPgCatalogNames(root);
  } catch (error) {
    stderr(
      error instanceof PgCatalogNameError
        ? error.message
        : "Checked pg_catalog references could not be read.",
    );
    return 1;
  }

  if (result.unproven.length > 0) {
    stderr(failureMessage);
    for (const { line, name, relativePath } of result.unproven) {
      stderr(`  ${relativePath}:${line} uses pg_catalog.${name}`);
    }
    stderr(
      `Unproven names: ${distinctNames(result.unproven).join(", ")}. ${remedy}`,
    );
    return 1;
  }

  stdout(
    `Every checked pg_catalog reference is proven: ${result.references.length} references across ${distinctNames(result.references).length} names.`,
  );
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runPgCatalogNameVerification(
    repositoryRoot,
    (message) => console.error(message),
    (message) => console.log(message),
  ).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    () => {
      console.error("Checked pg_catalog references could not be read.");
      process.exitCode = 1;
    },
  );
}
