import assert from "node:assert/strict";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createLocalPrismaIntrospectionWorkspace,
  introspectLocalPrismaProjection,
  isLocalPrismaIntrospectionUrl,
  LocalPrismaIntrospectionError,
  readCheckedPrismaSchema,
  resolvePinnedPrismaIntrospectionInstallation,
} from "./local-prisma-introspection.js";
import { runLocalPrismaSchemaCheck } from "./local-prisma-schema-check.js";
import { createPrismaMultiSchemaIntrospectionSeed } from "./prisma-projection.js";

const databaseUrl =
  "postgresql://postgres:test-password@127.0.0.1:54322/postgres";
const checkedSchema = `generator client {
  provider = "prisma-client"
  output   = "../generated"
}

datasource db {
  provider = "postgresql"
  schemas  = ["app"]
}
`;
const expectedCheckConfig = 'export default { schema: "./schema.prisma" };\n';
const expectedPullConfig =
  'export default { datasource: { url: process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL }, schema: "./schema.prisma" };\n';

function assertFixedFailure(operation: () => unknown, pattern: RegExp): void {
  assert.throws(operation, (error: unknown) => {
    assert.equal(error instanceof LocalPrismaIntrospectionError, true);
    assert.match((error as Error).message, pattern);
    assert.doesNotMatch((error as Error).message, /planted-sensitive/u);
    return true;
  });
}

test("accepts only the exact canonical loopback Supabase database endpoint", () => {
  assert.equal(isLocalPrismaIntrospectionUrl(databaseUrl), true);

  for (const invalid of [
    "",
    "postgresql://postgres@127.0.0.1:54322/postgres",
    "postgres://postgres:password@127.0.0.1:54322/postgres",
    "postgresql://other:password@127.0.0.1:54322/postgres",
    "postgresql://postgres:password@localhost:54322/postgres",
    "postgresql://postgres:password@127.0.0.1:54323/postgres",
    "postgresql://postgres:password@127.0.0.1:54322/other",
    "postgresql://postgres:password@127.0.0.1:54322/postgres?schema=app",
    "postgresql://postgres:password@127.0.0.1:54322/postgres#fragment",
    ` ${databaseUrl}`,
    `${databaseUrl}\n`,
    42,
    null,
  ]) {
    assert.equal(isLocalPrismaIntrospectionUrl(invalid), false);
    assertFixedFailure(
      () => introspectLocalPrismaProjection(invalid as string),
      /URL is invalid/u,
    );
  }
});

test("keeps the production entrypoint bound to system-owned dependencies", () => {
  assert.equal(introspectLocalPrismaProjection.length, 1);

  let reads = 0;
  const ignoredOverride = {
    get readCheckedSchema() {
      reads += 1;
      return () => "planted-sensitive-value";
    },
  };
  assertFixedFailure(
    () =>
      Reflect.apply(introspectLocalPrismaProjection, undefined, [
        "invalid",
        ignoredOverride,
      ]),
    /URL is invalid/u,
  );
  assert.equal(reads, 0);
});

test("reads the checked schema and resolves the exact installed Prisma pin", () => {
  const schema = readCheckedPrismaSchema();
  const installation = resolvePinnedPrismaIntrospectionInstallation();

  assert.match(schema, /generator client/u);
  assert.match(schema, /datasource db/u);
  assert.match(schema, /schemas\s+=\s+\["app"\]/u);
  assert.equal(path.isAbsolute(installation.cliEntrypoint), true);
  assert.equal(lstatSync(installation.cliEntrypoint).isFile(), true);
  assert.match(
    installation.cliEntrypoint,
    /node_modules[/\\]prisma[/\\]build[/\\]index[.]js$/u,
  );
});

test("accepts exact pnpm artifacts when the package store uses hardlinks", () => {
  const installation = resolvePinnedPrismaIntrospectionInstallation();
  const cliEntrypoint = installation.cliEntrypoint;
  const packageManifest = path.join(
    path.dirname(path.dirname(cliEntrypoint)),
    "package.json",
  );
  const storeMarker = `${path.sep}node_modules${path.sep}.pnpm${path.sep}`;
  const markerIndex = cliEntrypoint.indexOf(storeMarker);
  assert.notEqual(markerIndex, -1);
  const repositoryRoot = cliEntrypoint.slice(0, markerIndex);
  const probeDirectory = mkdtempSync(
    path.join(repositoryRoot, ".provena-prisma-hardlink-test-"),
  );

  try {
    linkSync(cliEntrypoint, path.join(probeDirectory, "index.js"));
    linkSync(packageManifest, path.join(probeDirectory, "package.json"));
    assert.ok(lstatSync(cliEntrypoint).nlink > 1);
    assert.ok(lstatSync(packageManifest).nlink > 1);
    assert.equal(
      resolvePinnedPrismaIntrospectionInstallation().cliEntrypoint,
      cliEntrypoint,
    );
  } finally {
    rmSync(probeDirectory, { force: true, recursive: true });
  }
});

test("creates one checked seed and two exact multi-schema pull seeds", () => {
  const workspace = createLocalPrismaIntrospectionWorkspace(checkedSchema);
  const pullSchema = createPrismaMultiSchemaIntrospectionSeed(checkedSchema);

  assert.notEqual(workspace.check.directory, workspace.first.directory);
  assert.notEqual(workspace.first.directory, workspace.second.directory);
  assert.equal(workspace.pullSchema, pullSchema);
  assert.equal(workspace.verify("check", checkedSchema), true);
  assert.equal(workspace.verify("first", pullSchema), true);
  assert.equal(workspace.verify("second", pullSchema), true);
  for (const run of [workspace.check, workspace.first, workspace.second]) {
    assert.equal(
      readFileSync(run.schemaPath, "utf8"),
      run === workspace.check ? checkedSchema : pullSchema,
    );
    assert.equal(
      readFileSync(run.configPath, "utf8"),
      run === workspace.check ? expectedCheckConfig : expectedPullConfig,
    );
    assert.equal(lstatSync(run.directory).isDirectory(), true);
    if (platform() !== "win32") {
      assert.equal(lstatSync(run.directory).mode & 0o777, 0o700);
      assert.equal(lstatSync(run.schemaPath).mode & 0o777, 0o600);
      assert.equal(lstatSync(run.configPath).mode & 0o777, 0o600);
    }
  }

  writeFileSync(workspace.first.schemaPath, `${pullSchema}\n// changed\n`);
  assert.equal(workspace.verify("first", pullSchema), false);
  assert.equal(workspace.dispose(), true);
  assert.equal(workspace.dispose(), false);
  assert.throws(() => lstatSync(workspace.root), { code: "ENOENT" });
});

test("rejects symbolic-link substitution without removing its target", () => {
  const workspace = createLocalPrismaIntrospectionWorkspace(checkedSchema);
  const externalDirectory = mkdtempSync(
    path.join(realpathSync.native(tmpdir()), "provena-prisma-target-test-"),
  );
  const target = path.join(externalDirectory, "schema.prisma");
  try {
    writeFileSync(target, checkedSchema, { mode: 0o600 });
    unlinkSync(workspace.first.schemaPath);
    symlinkSync(target, workspace.first.schemaPath, "file");

    assert.equal(workspace.verify("first", checkedSchema), false);
    assert.equal(workspace.dispose(), true);
    assert.equal(readFileSync(target, "utf8"), checkedSchema);
    assert.throws(() => lstatSync(workspace.root), { code: "ENOENT" });
  } finally {
    try {
      workspace.dispose();
    } finally {
      rmSync(externalDirectory, { force: true, recursive: true });
    }
  }
});

test("runs only non-database checks in an exact scrubbed environment", () => {
  const workspace = createLocalPrismaIntrospectionWorkspace(checkedSchema);
  try {
    const fakeCli = path.join(workspace.root, "fake-schema-check.cjs");
    writeFileSync(
      fakeCli,
      `
const operation = process.argv[2];
const expected = [operation, "--config", ${JSON.stringify(workspace.check.configPath)}, "--schema", ${JSON.stringify(workspace.check.schemaPath)}];
if (!new Set(["format", "validate"]).has(operation)) process.exit(10);
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected)) process.exit(11);
if (process.cwd() !== ${JSON.stringify(workspace.check.directory)}) process.exit(12);
if (process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL !== undefined) process.exit(13);
const expectedEnvironment = ${JSON.stringify({
        APPDATA: workspace.check.cacheDirectory,
        CHECKPOINT_DISABLE: "1",
        CI: "1",
        HOME: workspace.check.homeDirectory,
        LOCALAPPDATA: workspace.check.cacheDirectory,
        NO_COLOR: "1",
        PRISMA_HIDE_UPDATE_MESSAGE: "1",
        TEMP: workspace.check.temporaryDirectory,
        TMP: workspace.check.temporaryDirectory,
        TMPDIR: workspace.check.temporaryDirectory,
        USERPROFILE: workspace.check.homeDirectory,
        XDG_CACHE_HOME: workspace.check.cacheDirectory,
      })};
for (const [name, value] of Object.entries(expectedEnvironment)) {
  if (process.env[name] !== value) process.exit(14);
}
for (const name of ["DATABASE_URL", "PGPASSWORD", "SUPABASE_ACCESS_TOKEN", "AWS_SECRET_ACCESS_KEY", "NODE_OPTIONS", "PATH"]) {
  if (process.env[name] !== undefined) process.exit(15);
}
`,
      { encoding: "utf8", flag: "wx", mode: 0o600 },
    );
    chmodSync(fakeCli, 0o600);
    const invocation = {
      cacheDirectory: workspace.check.cacheDirectory,
      cliEntrypoint: fakeCli,
      configPath: workspace.check.configPath,
      directory: workspace.check.directory,
      homeDirectory: workspace.check.homeDirectory,
      schemaPath: workspace.check.schemaPath,
      temporaryDirectory: workspace.check.temporaryDirectory,
    };

    assert.equal(runLocalPrismaSchemaCheck("validate", invocation), true);
    assert.equal(runLocalPrismaSchemaCheck("format", invocation), true);
    assert.equal(
      runLocalPrismaSchemaCheck("push" as unknown as "validate", invocation),
      false,
    );
  } finally {
    assert.equal(workspace.dispose(), true);
  }
});

test("maps schema-check process failures to a fixed boolean result", () => {
  const workspace = createLocalPrismaIntrospectionWorkspace(checkedSchema);
  try {
    const fakeCli = path.join(workspace.root, "failing-schema-check.cjs");
    writeFileSync(fakeCli, "process.exit(17);\n", {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    assert.equal(
      runLocalPrismaSchemaCheck("validate", {
        cacheDirectory: workspace.check.cacheDirectory,
        cliEntrypoint: fakeCli,
        configPath: workspace.check.configPath,
        directory: workspace.check.directory,
        homeDirectory: workspace.check.homeDirectory,
        schemaPath: workspace.check.schemaPath,
        temporaryDirectory: workspace.check.temporaryDirectory,
      }),
      false,
    );
  } finally {
    assert.equal(workspace.dispose(), true);
  }
});

test("resolves checked paths through their canonical repository location", () => {
  const installation = resolvePinnedPrismaIntrospectionInstallation();
  assert.equal(
    realpathSync.native(installation.cliEntrypoint),
    installation.cliEntrypoint,
  );
});
