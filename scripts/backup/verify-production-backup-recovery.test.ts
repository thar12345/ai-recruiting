import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { ProductionBackupDestinationConfig } from "../../packages/config/src/backup.js";
import {
  createBackupFileRecord,
  hashFile,
  writeProductionBackupManifest,
  type ProductionBackupCompletion,
  type ProductionBackupManifest,
} from "./manifest.js";
import type {
  CommandResult,
  CommandRunner,
} from "./create-production-backup.js";
import {
  bootstrapManagedAuthCatalogForRecovery,
  downloadProductionBackup,
  postgresRestoreArguments,
  runProductionBackupRecoveryCli,
} from "./verify-production-backup-recovery.js";

const accountId = "123456789012";
const backupId = "2026-08-28/1234-1";
const config: ProductionBackupDestinationConfig = {
  bucket: `provena-production-backups-${accountId}-us-east-1`,
  kmsKeyArn: `arn:aws:kms:us-east-1:${accountId}:key/12345678-1234-1234-1234-123456789abc`,
  region: "us-east-1",
  roleArn: `arn:aws:iam::${accountId}:role/provena-production-backup-github`,
};

function argumentValue(arguments_: readonly string[], name: string): string {
  const value = arguments_[arguments_.indexOf(name) + 1];
  assert.equal(typeof value, "string");
  return value as string;
}

class FakeRecoveryAwsRunner implements CommandRunner {
  readonly calls: readonly string[][] = [];
  readonly objects: ReadonlyMap<
    string,
    { readonly body: Buffer; readonly versionId: string }
  >;

  constructor(
    objects: ReadonlyMap<
      string,
      { readonly body: Buffer; readonly versionId: string }
    >,
  ) {
    this.objects = objects;
  }

  run(command: string, arguments_: readonly string[]): CommandResult {
    (this.calls as string[][]).push([...arguments_]);
    if (command !== "aws") return { status: 1, stdout: "" };
    const operation = arguments_.slice(1, 3).join(" ");
    if (operation === "sts get-caller-identity") {
      return this.json({
        Account: accountId,
        Arn: `arn:aws:sts::${accountId}:assumed-role/provena-production-backup-github/run`,
      });
    }
    if (operation === "s3api list-object-versions") {
      const key = argumentValue(arguments_, "--prefix");
      const object = this.objects.get(key);
      assert.ok(object);
      return this.json({
        DeleteMarkers: [],
        IsTruncated: false,
        Versions: [
          {
            IsLatest: true,
            Key: key,
            Size: object.body.length,
            VersionId: object.versionId,
          },
        ],
      });
    }
    if (operation === "s3api get-object") {
      const key = argumentValue(arguments_, "--key");
      const versionId = argumentValue(arguments_, "--version-id");
      const object = this.objects.get(key);
      assert.equal(object?.versionId, versionId);
      const outputIndex = arguments_.indexOf("--output");
      const destination = arguments_[outputIndex - 1];
      assert.equal(typeof destination, "string");
      mkdirSync(path.dirname(destination as string), {
        mode: 0o700,
        recursive: true,
      });
      writeFileSync(destination as string, object.body);
      return this.json({
        ChecksumSHA256: "checksum",
        ContentLength: object.body.length,
        SSEKMSKeyId: config.kmsKeyArn,
        ServerSideEncryption: "aws:kms",
        VersionId: versionId,
      });
    }
    return { status: 1, stdout: "" };
  }

  private json(value: unknown): CommandResult {
    return { status: 0, stdout: JSON.stringify(value) };
  }
}

async function retainedFixture(): Promise<{
  readonly manifest: ProductionBackupManifest;
  readonly objects: ReadonlyMap<
    string,
    { readonly body: Buffer; readonly versionId: string }
  >;
  readonly source: string;
}> {
  const source = mkdtempSync(path.join(tmpdir(), "provena-recovery-source-"));
  mkdirSync(path.join(source, "database"));
  mkdirSync(path.join(source, "storage", "documents"), { recursive: true });
  writeFileSync(path.join(source, "database", "app-data.dump"), "archive");
  writeFileSync(
    path.join(source, "storage", "documents", "00000000.bin"),
    "stored",
  );
  const database = await createBackupFileRecord(
    source,
    "database/app-data.dump",
  );
  const stored = await createBackupFileRecord(
    source,
    "storage/documents/00000000.bin",
  );
  const manifest: ProductionBackupManifest = {
    appVersion: "a".repeat(40),
    backupId,
    createdAt: "2026-08-28T12:00:00.000Z",
    database: {
      archivePath: "database/app-data.dump",
      excludedTables: ["app.schema_revisions"],
      exportedTables: [],
    },
    files: [database, stored],
    formatVersion: 1,
    projectRef: "abcdefghijklmnopqrst",
    schema: {
      currentRevision: "20260828115502",
      minimumRuntimeRevision: "20260827114317",
    },
    storageBuckets: [
      {
        disposition: "exported",
        name: "documents",
        objects: [
          {
            archivePath: stored.path,
            bytes: stored.bytes,
            etag: '"etag"',
            key: "original.txt",
            sha256: stored.sha256,
          },
        ],
      },
    ],
  };
  await writeProductionBackupManifest(source, manifest);

  const runPrefix = `runs/${backupId}`;
  const manifestPath = path.join(source, "manifest.json");
  const manifestDigest = await hashFile(manifestPath);
  const evidence = [
    ...manifest.files.map((file, index) => ({
      bytes: file.bytes,
      key: `${runPrefix}/${file.path}`,
      versionId: `version-${index}`,
    })),
    {
      bytes: manifestDigest.bytes,
      key: `${runPrefix}/manifest.json`,
      versionId: "version-manifest",
    },
  ].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );
  const completion: ProductionBackupCompletion = {
    appVersion: manifest.appVersion,
    backupId,
    completedAt: "2026-08-28T12:30:00.000Z",
    formatVersion: 1,
    manifestKey: `${runPrefix}/manifest.json`,
    manifestSha256: manifestDigest.sha256,
    objectCount: evidence.length,
    objects: evidence,
    projectRef: manifest.projectRef,
    runPrefix,
    schemaRevision: manifest.schema.currentRevision,
    status: "complete",
  };
  const objects = new Map<
    string,
    { readonly body: Buffer; readonly versionId: string }
  >();
  for (const object of evidence) {
    const relative = object.key.slice(runPrefix.length + 1);
    objects.set(object.key, {
      body: readFileSync(path.join(source, relative)),
      versionId: object.versionId,
    });
  }
  objects.set(`completions/${backupId}.json`, {
    body: Buffer.from(`${JSON.stringify(completion, null, 2)}\n`),
    versionId: "version-completion",
  });
  return { manifest, objects, source };
}

test("downloads exact encrypted versions and verifies the retained bundle", async () => {
  const fixture = await retainedFixture();
  const root = mkdtempSync(path.join(tmpdir(), "provena-recovery-download-"));
  try {
    writeFileSync(path.join(root, "completion.json"), "unrelated");
    const runner = new FakeRecoveryAwsRunner(fixture.objects);
    const bundle = path.join(root, "bundle");
    assert.deepEqual(
      await downloadProductionBackup(backupId, bundle, config, runner),
      fixture.manifest,
    );
    assert.equal(
      readFileSync(path.join(root, "completion.json"), "utf8"),
      "unrelated",
    );
    assert.equal(
      readFileSync(
        path.join(bundle, "storage", "documents", "00000000.bin"),
        "utf8",
      ),
      "stored",
    );
    const gets = runner.calls.filter(
      (arguments_) => arguments_.slice(1, 3).join(" ") === "s3api get-object",
    );
    assert.equal(gets.length, 4);
    assert.equal(
      gets.every(
        (arguments_) =>
          arguments_.includes("--version-id") &&
          arguments_.includes("--checksum-mode") &&
          arguments_.includes(config.kmsKeyArn) === false,
      ),
      true,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(fixture.source, { force: true, recursive: true });
  }
});

test("rejects retained bytes that do not match the manifest", async () => {
  const fixture = await retainedFixture();
  const root = mkdtempSync(path.join(tmpdir(), "provena-recovery-corrupt-"));
  try {
    const objects = new Map(fixture.objects);
    const key = `runs/${backupId}/database/app-data.dump`;
    const original = objects.get(key);
    assert.ok(original);
    objects.set(key, { ...original, body: Buffer.from("corrupt") });
    await assert.rejects(
      downloadProductionBackup(
        backupId,
        path.join(root, "bundle"),
        config,
        new FakeRecoveryAwsRunner(objects),
      ),
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(fixture.source, { force: true, recursive: true });
  }
});

test("builds a pinned read-only isolated PostgreSQL restore command", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-recovery-command-"));
  try {
    const databaseName = `provena_recovery_${"a".repeat(32)}`;
    const arguments_ = postgresRestoreArguments(root, databaseName);
    assert.deepEqual(arguments_.slice(0, 2), ["run", "--rm"]);
    assert.match(arguments_.join("\n"), /postgres:17[.]6-bookworm@sha256:/u);
    assert.equal(arguments_.includes("--network"), true);
    assert.equal(arguments_.includes("host"), false);
    assert.equal(arguments_.includes(`${root}:/backup:ro`), true);
    for (const option of [
      "--exit-on-error",
      "--single-transaction",
      "--data-only",
      "--schema",
      "--no-owner",
      "--no-privileges",
    ]) {
      assert.equal(arguments_.includes(option), true);
    }
    for (const forbidden of ["--clean", "--create", "--disable-triggers"]) {
      assert.equal(arguments_.includes(forbidden), false);
    }
    assert.doesNotMatch(arguments_.join("\n"), /postgresql:|PGPASSWORD/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("bootstraps only the empty managed Auth key catalog for template0 recovery", async () => {
  const statements: string[] = [];

  await bootstrapManagedAuthCatalogForRecovery({
    query: async (statement) => {
      statements.push(statement);
    },
  });

  assert.deepEqual(statements, [
    "create schema auth authorization supabase_admin",
    `create table auth.users (
    id uuid not null,
    constraint users_pkey primary key (id)
  )`,
    "alter table auth.users owner to supabase_auth_admin",
  ]);
  assert.equal(
    statements.some((statement) => /\binsert\b/iu.test(statement)),
    false,
  );
});

test("accepts exactly one backup ID at the recovery CLI boundary", async () => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  let calls = 0;
  const dependencies = {
    loadConfig: () => config,
    runner: new FakeRecoveryAwsRunner(new Map()),
    stderr: (message: string) => stderr.push(message),
    stdout: (message: string) => stdout.push(message),
    verify: async (suppliedBackupId: string) => {
      calls += 1;
      assert.equal(suppliedBackupId, backupId);
      return { databaseRows: Object.freeze({}), storageFiles: 1 };
    },
  };
  assert.equal(
    await runProductionBackupRecoveryCli(["--", backupId], dependencies),
    0,
  );
  assert.equal(calls, 1);
  assert.match(
    stdout[0] ?? "",
    /passed \(0 database tables, 1 Storage files\)/u,
  );
  assert.equal(
    await runProductionBackupRecoveryCli([], {
      ...dependencies,
      loadConfig: () => {
        throw new Error("must not load");
      },
    }),
    2,
  );
  assert.equal(calls, 1);
  assert.match(stderr.at(-1) ?? "", /Usage:/u);
});
