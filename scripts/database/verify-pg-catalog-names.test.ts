import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import { provenPgCatalogNames } from "./proven-pg-catalog-names.js";
import { repositoryRoot } from "./supabase-cli.js";
import {
  distinctNames,
  extractPgCatalogReferences,
  runPgCatalogNameVerification,
  scanPgCatalogNames,
  unprovenReferences,
} from "./verify-pg-catalog-names.js";

interface FixtureFiles {
  readonly migration?: string;
  readonly source?: string;
}

async function fixtureRoot(
  context: TestContext,
  files: FixtureFiles,
): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "provena-pg-catalog-"));
  context.after(async () => rm(root, { force: true, recursive: true }));

  await mkdir(path.join(root, "supabase/migrations"), { recursive: true });
  await mkdir(path.join(root, "packages/database/src"), { recursive: true });
  await writeFile(
    path.join(root, "supabase/migrations/20260101000000_fixture.sql"),
    files.migration ?? "select pg_catalog.count(*) from app.members;\n",
  );
  await writeFile(
    path.join(root, "packages/database/src/fixture-repository.ts"),
    files.source ?? 'const sql = "select $1::pg_catalog.uuid";\n',
  );

  return root;
}

function capture() {
  const stderr: string[] = [];
  const stdout: string[] = [];
  return {
    stderr,
    stdout,
    write: {
      stderr: (message: string) => stderr.push(message),
      stdout: (message: string) => stdout.push(message),
    },
  };
}

test("extracts bare and quoted references with their line numbers", () => {
  const references = extractPgCatalogReferences(
    "fixture.sql",
    [
      "select pg_catalog.btrim(value)",
      '  collate pg_catalog."C"',
      "  , identifier::pg_catalog.uuid",
    ].join("\n"),
  );

  assert.deepEqual(references, [
    { line: 1, name: "btrim", relativePath: "fixture.sql" },
    { line: 2, name: '"C"', relativePath: "fixture.sql" },
    { line: 3, name: "uuid", relativePath: "fixture.sql" },
  ]);
});

test("reports a pg_catalog token that carries no readable name", () => {
  const references = extractPgCatalogReferences(
    "fixture.sql",
    "set search_path = pg_catalog;\n",
  );

  assert.deepEqual(references, [
    { line: 1, name: "<unreadable>", relativePath: "fixture.sql" },
  ]);
});

test("ignores an identifier that merely contains the schema name", () => {
  assert.deepEqual(
    extractPgCatalogReferences(
      "fixture.sql",
      "select app.my_pg_catalog_helper() from app.pg_catalogs;\n",
    ),
    [],
  );
});

test("separates unproven references from proven ones", () => {
  const references = [
    { line: 1, name: "count", relativePath: "a.sql" },
    { line: 9, name: "least", relativePath: "b.sql" },
  ];

  assert.deepEqual(unprovenReferences(references, ["count"]), [
    { line: 9, name: "least", relativePath: "b.sql" },
  ]);
  assert.deepEqual(distinctNames(references), ["count", "least"]);
});

test("accepts a tree whose references are all proven", async (context) => {
  const root = await fixtureRoot(context, {});
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    0,
  );
  assert.deepEqual(output.stderr, []);
  assert.deepEqual(output.stdout, [
    "Every checked pg_catalog reference is proven: 2 references across 2 names.",
  ]);
});

test("rejects an expression written as a catalog function in a migration", async (context) => {
  const root = await fixtureRoot(context, {
    migration: "select pg_catalog.least(1, 2);\n",
  });
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    1,
  );
  assert.deepEqual(output.stdout, []);
  assert.match(
    output.stderr.join("\n"),
    /supabase\/migrations\/20260101000000_fixture\.sql:1 uses pg_catalog\.least/u,
  );
  assert.match(output.stderr.join("\n"), /Unproven names: least\./u);
});

test("rejects a SQL type alias written as a catalog type in a database source", async (context) => {
  const root = await fixtureRoot(context, {
    source: 'const sql = "select $1::pg_catalog.boolean";\n',
  });
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    1,
  );
  assert.match(
    output.stderr.join("\n"),
    /packages\/database\/src\/fixture-repository\.ts:1 uses pg_catalog\.boolean/u,
  );
});

test("skips generated Prisma output", async (context) => {
  const root = await fixtureRoot(context, {});
  await mkdir(path.join(root, "packages/database/src/generated/prisma"), {
    recursive: true,
  });
  await writeFile(
    path.join(root, "packages/database/src/generated/prisma/client.ts"),
    'const sql = "select $1::pg_catalog.boolean";\n',
  );
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    0,
  );
});

test("refuses a symbolic link in place of a scanned file", async (context) => {
  const root = await fixtureRoot(context, {});
  const linkPath = path.join(
    root,
    "supabase/migrations/20260101000001_linked.sql",
  );
  await symlink(
    path.join(root, "supabase/migrations/20260101000000_fixture.sql"),
    linkPath,
    "file",
  );
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    1,
  );
  assert.match(output.stderr.join("\n"), /is not a regular file/u);
});

test("reports an unreadable tree without exposing local detail", async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), "provena-pg-catalog-empty-"));
  context.after(async () => rm(root, { force: true, recursive: true }));
  const output = capture();

  assert.equal(
    await runPgCatalogNameVerification(
      root,
      output.write.stderr,
      output.write.stdout,
    ),
    1,
  );
  assert.deepEqual(output.stderr, [
    "Checked pg_catalog references could not be read.",
  ]);
});

test("rejects a relative repository root", async () => {
  await assert.rejects(
    scanPgCatalogNames("supabase/migrations"),
    /absolute repository directory/u,
  );
});

test("the checked allowlist covers the checked tree", async () => {
  const result = await scanPgCatalogNames(repositoryRoot);

  assert.deepEqual(result.unproven, []);
  assert.ok(result.references.length > 0);
});

test("the checked allowlist stays sorted and free of duplicates", () => {
  assert.deepEqual(
    [...provenPgCatalogNames],
    [...new Set(provenPgCatalogNames)].sort(),
  );
});
