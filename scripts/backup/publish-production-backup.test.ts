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
  parseProductionBackupCompletion,
  writeBoundAuthUserIds,
  writeProductionBackupManifest,
} from "./manifest.js";
import { publishProductionBackup } from "./publish-production-backup.js";
import type {
  CommandResult,
  CommandRunner,
} from "./create-production-backup.js";

const accountId = "123456789012";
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

class FakeAwsRunner implements CommandRunner {
  readonly calls: {
    readonly arguments_: readonly string[];
    readonly command: string;
  }[] = [];
  readonly objects = new Map<string, Buffer>();
  readonly uploads: string[] = [];

  run(command: string, arguments_: readonly string[]): CommandResult {
    this.calls.push({ arguments_, command });
    if (command !== "aws") return { status: 1, stdout: "" };
    const joined = arguments_.join(" ");
    if (joined.includes("sts get-caller-identity")) {
      return this.json({
        Account: accountId,
        Arn: `arn:aws:sts::${accountId}:assumed-role/provena-production-backup-github/run`,
      });
    }
    if (joined.includes("s3api get-bucket-location")) {
      return this.json({ LocationConstraint: null });
    }
    if (joined.includes("s3api get-bucket-versioning")) {
      return this.json({ Status: "Enabled" });
    }
    if (joined.includes("s3api get-public-access-block")) {
      return this.json({
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      });
    }
    if (joined.includes("s3api get-bucket-encryption")) {
      return this.json({
        ServerSideEncryptionConfiguration: {
          Rules: [
            {
              ApplyServerSideEncryptionByDefault: {
                KMSMasterKeyID: config.kmsKeyArn,
                SSEAlgorithm: "aws:kms",
              },
            },
          ],
        },
      });
    }
    if (joined.includes("kms describe-key")) {
      return this.json({
        KeyMetadata: {
          Arn: config.kmsKeyArn,
          Enabled: true,
          KeyState: "Enabled",
          KeyUsage: "ENCRYPT_DECRYPT",
        },
      });
    }
    if (joined.includes("s3api list-objects-v2")) return this.json({});
    if (joined.includes("s3api head-object")) {
      const key = argumentValue(arguments_, "--key");
      const value = this.objects.get(key);
      assert.ok(value);
      return this.json({
        ChecksumSHA256: "checksum",
        ContentLength: value.length,
        SSEKMSKeyId: config.kmsKeyArn,
        ServerSideEncryption: "aws:kms",
        VersionId: `version-${this.uploads.length}`,
      });
    }
    const cpIndex = arguments_.indexOf("cp");
    if (cpIndex >= 0) {
      const source = arguments_[cpIndex + 1];
      const destination = arguments_[cpIndex + 2];
      assert.equal(typeof source, "string");
      assert.equal(typeof destination, "string");
      if ((destination as string).startsWith("s3://")) {
        const key = (destination as string).split(`${config.bucket}/`)[1];
        assert.ok(key);
        this.objects.set(key, readFileSync(source as string));
        this.uploads.push(key);
      } else {
        const key = (source as string).split(`${config.bucket}/`)[1];
        const value = key === undefined ? undefined : this.objects.get(key);
        assert.ok(value);
        writeFileSync(destination as string, value);
      }
      return { status: 0, stdout: "" };
    }
    return { status: 1, stdout: "" };
  }

  private json(value: unknown): CommandResult {
    return { status: 0, stdout: JSON.stringify(value) };
  }
}

test("round-trips every encrypted object before uploading completion last", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-publish-backup-"));
  try {
    mkdirSync(path.join(root, "database"));
    mkdirSync(path.join(root, "storage", "documents"), { recursive: true });
    writeFileSync(path.join(root, "database", "app-data.dump"), "archive");
    await writeBoundAuthUserIds(root, []);
    writeFileSync(
      path.join(root, "storage", "documents", "00000000.bin"),
      "stored",
    );
    const database = await createBackupFileRecord(
      root,
      "database/app-data.dump",
    );
    const stored = await createBackupFileRecord(
      root,
      "storage/documents/00000000.bin",
    );
    const boundAuthUsers = await createBackupFileRecord(
      root,
      "database/bound-auth-user-ids.json",
    );
    await writeProductionBackupManifest(root, {
      appVersion: "a".repeat(40),
      backupId: "2026-08-28/1234-1",
      createdAt: "2026-08-28T12:00:00.000Z",
      database: {
        archivePath: "database/app-data.dump",
        boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
        excludedTables: ["app.schema_revisions"],
        exportedTables: [],
      },
      files: [database, boundAuthUsers, stored].sort((left, right) =>
        left.path.localeCompare(right.path, "en"),
      ),
      formatVersion: 2,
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
    });
    const runner = new FakeAwsRunner();
    await publishProductionBackup(
      "2026-08-28/1234-1",
      root,
      config,
      runner,
      new Date("2026-08-28T12:30:00.000Z"),
    );

    assert.deepEqual(runner.uploads, [
      "runs/2026-08-28/1234-1/database/app-data.dump",
      "runs/2026-08-28/1234-1/database/bound-auth-user-ids.json",
      "runs/2026-08-28/1234-1/storage/documents/00000000.bin",
      "runs/2026-08-28/1234-1/manifest.json",
      "completions/2026-08-28/1234-1.json",
    ]);
    assert.equal(
      runner.calls.some(({ arguments_ }) => arguments_.includes("--delete")),
      false,
    );
    const completion = parseProductionBackupCompletion(
      JSON.parse(
        runner.objects
          .get("completions/2026-08-28/1234-1.json")
          ?.toString("utf8") ?? "null",
      ) as unknown,
    );
    assert.equal(completion.status, "complete");
    assert.equal(completion.objectCount, 4);
    assert.deepEqual(
      completion.objects.map(({ key }) => key),
      [
        "runs/2026-08-28/1234-1/database/app-data.dump",
        "runs/2026-08-28/1234-1/database/bound-auth-user-ids.json",
        "runs/2026-08-28/1234-1/manifest.json",
        "runs/2026-08-28/1234-1/storage/documents/00000000.bin",
      ],
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
