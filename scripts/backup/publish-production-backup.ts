import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  loadProductionBackupDestinationConfig,
  type ProductionBackupDestinationConfig,
} from "../../packages/config/src/backup.js";

import {
  hashFile,
  isBackupId,
  verifyProductionBackupBundle,
} from "./manifest.js";
import {
  systemCommandRunner,
  type CommandRunner,
} from "./create-production-backup.js";

const failureMessage = "Production backup publication failed.";

interface DestinationObjectEvidence {
  readonly bytes: number;
  readonly key: string;
  readonly versionId: string;
}

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
): string {
  const result = runner.run(command, arguments_);
  if (result.status !== 0) throw new Error(failureMessage);
  return result.stdout;
}

function awsJson(
  runner: CommandRunner,
  arguments_: readonly string[],
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      checked(runner, "aws", [
        "--no-cli-pager",
        ...arguments_,
        "--output",
        "json",
      ]),
    ) as unknown;
  } catch {
    throw new Error(failureMessage);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(failureMessage);
  }
  return parsed as Record<string, unknown>;
}

function accountFromRole(roleArn: string): string {
  const match = /^arn:aws:iam::([0-9]{12}):role\/(.+)$/u.exec(roleArn);
  if (match?.[1] === undefined) throw new Error(failureMessage);
  return match[1];
}

function validateDestination(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
): void {
  const accountId = accountFromRole(config.roleArn);
  const identity = awsJson(runner, ["sts", "get-caller-identity"]);
  const expectedRoleName = config.roleArn.split("/").at(-1);
  if (
    identity.Account !== accountId ||
    typeof identity.Arn !== "string" ||
    expectedRoleName === undefined ||
    !identity.Arn.startsWith(
      `arn:aws:sts::${accountId}:assumed-role/${expectedRoleName}/`,
    )
  ) {
    throw new Error(failureMessage);
  }

  const location = awsJson(runner, [
    "s3api",
    "get-bucket-location",
    "--bucket",
    config.bucket,
    "--region",
    config.region,
  ]);
  if (
    location.LocationConstraint !== null &&
    location.LocationConstraint !== "us-east-1"
  ) {
    throw new Error(failureMessage);
  }
  const versioning = awsJson(runner, [
    "s3api",
    "get-bucket-versioning",
    "--bucket",
    config.bucket,
    "--region",
    config.region,
  ]);
  if (versioning.Status !== "Enabled") throw new Error(failureMessage);

  const publicAccess = awsJson(runner, [
    "s3api",
    "get-public-access-block",
    "--bucket",
    config.bucket,
    "--region",
    config.region,
  ]);
  const publicConfiguration = publicAccess.PublicAccessBlockConfiguration;
  if (
    typeof publicConfiguration !== "object" ||
    publicConfiguration === null ||
    Array.isArray(publicConfiguration) ||
    ![
      "BlockPublicAcls",
      "BlockPublicPolicy",
      "IgnorePublicAcls",
      "RestrictPublicBuckets",
    ].every(
      (name) => (publicConfiguration as Record<string, unknown>)[name] === true,
    )
  ) {
    throw new Error(failureMessage);
  }

  const encryption = awsJson(runner, [
    "s3api",
    "get-bucket-encryption",
    "--bucket",
    config.bucket,
    "--region",
    config.region,
  ]);
  const encryptionText = JSON.stringify(encryption);
  if (
    !encryptionText.includes('"SSEAlgorithm":"aws:kms"') ||
    !encryptionText.includes(JSON.stringify(config.kmsKeyArn))
  ) {
    throw new Error(failureMessage);
  }

  const key = awsJson(runner, [
    "kms",
    "describe-key",
    "--key-id",
    config.kmsKeyArn,
    "--region",
    config.region,
  ]);
  const metadata = key.KeyMetadata;
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    Array.isArray(metadata) ||
    (metadata as Record<string, unknown>).Arn !== config.kmsKeyArn ||
    (metadata as Record<string, unknown>).Enabled !== true ||
    (metadata as Record<string, unknown>).KeyState !== "Enabled" ||
    (metadata as Record<string, unknown>).KeyUsage !== "ENCRYPT_DECRYPT"
  ) {
    throw new Error(failureMessage);
  }
}

function requireUnusedPrefix(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  prefix: string,
): void {
  const listing = awsJson(runner, [
    "s3api",
    "list-objects-v2",
    "--bucket",
    config.bucket,
    "--prefix",
    prefix,
    "--max-items",
    "1",
    "--region",
    config.region,
  ]);
  const contents = listing.Contents;
  if (
    contents !== undefined &&
    (!Array.isArray(contents) || contents.length > 0)
  ) {
    throw new Error(failureMessage);
  }
}

function uploadObject(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  source: string,
  key: string,
): void {
  checked(runner, "aws", [
    "--no-cli-pager",
    "s3",
    "cp",
    source,
    `s3://${config.bucket}/${key}`,
    "--region",
    config.region,
    "--sse",
    "aws:kms",
    "--sse-kms-key-id",
    config.kmsKeyArn,
    "--checksum-algorithm",
    "SHA256",
    "--only-show-errors",
  ]);
}

function inspectObject(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  key: string,
  expectedBytes: number,
): DestinationObjectEvidence {
  const head = awsJson(runner, [
    "s3api",
    "head-object",
    "--bucket",
    config.bucket,
    "--key",
    key,
    "--checksum-mode",
    "ENABLED",
    "--region",
    config.region,
  ]);
  if (
    head.ContentLength !== expectedBytes ||
    head.ServerSideEncryption !== "aws:kms" ||
    head.SSEKMSKeyId !== config.kmsKeyArn ||
    typeof head.ChecksumSHA256 !== "string" ||
    head.ChecksumSHA256.length === 0 ||
    typeof head.VersionId !== "string" ||
    head.VersionId === "" ||
    head.VersionId === "null"
  ) {
    throw new Error(failureMessage);
  }
  return { bytes: expectedBytes, key, versionId: head.VersionId };
}

function downloadObject(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  key: string,
  destination: string,
): void {
  mkdirSync(path.dirname(destination), { mode: 0o700, recursive: true });
  checked(runner, "aws", [
    "--no-cli-pager",
    "s3",
    "cp",
    `s3://${config.bucket}/${key}`,
    destination,
    "--region",
    config.region,
    "--checksum-mode",
    "ENABLED",
    "--only-show-errors",
  ]);
}

export async function publishProductionBackup(
  backupId: string,
  bundleRoot: string,
  config: ProductionBackupDestinationConfig,
  runner: CommandRunner,
  completedAt = new Date(),
): Promise<void> {
  if (!isBackupId(backupId) || !path.isAbsolute(bundleRoot)) {
    throw new Error(failureMessage);
  }
  const manifest = await verifyProductionBackupBundle(bundleRoot);
  if (manifest.backupId !== backupId) throw new Error(failureMessage);
  validateDestination(runner, config);

  const runPrefix = `runs/${backupId}`;
  const completionKey = `completions/${backupId}.json`;
  requireUnusedPrefix(runner, config, `${runPrefix}/`);
  requireUnusedPrefix(runner, config, completionKey);

  const evidence: DestinationObjectEvidence[] = [];
  for (const file of manifest.files) {
    const key = `${runPrefix}/${file.path}`;
    uploadObject(runner, config, path.join(bundleRoot, file.path), key);
    evidence.push(inspectObject(runner, config, key, file.bytes));
  }
  const manifestPath = path.join(bundleRoot, "manifest.json");
  const manifestDigest = await hashFile(manifestPath);
  const manifestKey = `${runPrefix}/manifest.json`;
  uploadObject(runner, config, manifestPath, manifestKey);
  evidence.push(
    inspectObject(runner, config, manifestKey, manifestDigest.bytes),
  );

  const verificationRoot = mkdtempSync(
    path.join(tmpdir(), "provena-backup-roundtrip-"),
  );
  try {
    const downloadedBundle = path.join(verificationRoot, "bundle");
    mkdirSync(downloadedBundle, { mode: 0o700 });
    for (const file of [...manifest.files, { path: "manifest.json" }]) {
      downloadObject(
        runner,
        config,
        `${runPrefix}/${file.path}`,
        path.join(downloadedBundle, file.path),
      );
    }
    const downloadedManifest =
      await verifyProductionBackupBundle(downloadedBundle);
    if (JSON.stringify(downloadedManifest) !== JSON.stringify(manifest)) {
      throw new Error(failureMessage);
    }

    const completionPath = path.join(verificationRoot, "completion.json");
    const completion = {
      appVersion: manifest.appVersion,
      backupId,
      completedAt: completedAt.toISOString(),
      formatVersion: 1,
      manifestKey,
      manifestSha256: manifestDigest.sha256,
      objectCount: evidence.length,
      objects: [...evidence].sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
      ),
      projectRef: manifest.projectRef,
      runPrefix,
      schemaRevision: manifest.schema.currentRevision,
      status: "complete",
    } as const;
    writeFileSync(completionPath, `${JSON.stringify(completion, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    const completionDigest = await hashFile(completionPath);
    uploadObject(runner, config, completionPath, completionKey);
    inspectObject(runner, config, completionKey, completionDigest.bytes);
    const downloadedCompletion = path.join(
      verificationRoot,
      "downloaded-completion.json",
    );
    downloadObject(runner, config, completionKey, downloadedCompletion);
    const downloadedDigest = await hashFile(downloadedCompletion);
    if (
      downloadedDigest.bytes !== completionDigest.bytes ||
      downloadedDigest.sha256 !== completionDigest.sha256
    ) {
      throw new Error(failureMessage);
    }
  } finally {
    rmSync(verificationRoot, { force: true, recursive: true });
  }
}

interface PublishDependencies {
  readonly loadConfig: () => ProductionBackupDestinationConfig;
  readonly runner: CommandRunner;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export async function runProductionBackupPublishCli(
  arguments_: readonly string[],
  dependencies: PublishDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  if (
    normalized.length !== 2 ||
    normalized[0] === undefined ||
    normalized[1] === undefined
  ) {
    dependencies.stderr(
      "Usage: pnpm backup:production:publish -- <backup-id> <absolute-bundle-directory>",
    );
    return 2;
  }
  try {
    await publishProductionBackup(
      normalized[0],
      normalized[1],
      dependencies.loadConfig(),
      dependencies.runner,
    );
    dependencies.stdout("Production backup publication passed.");
    return 0;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runProductionBackupPublishCli(process.argv.slice(2), {
    loadConfig: loadProductionBackupDestinationConfig,
    runner: systemCommandRunner(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
