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

import type { Client } from "pg";

import type { ProductionBackupDestinationConfig } from "../../packages/config/src/backup.js";
import {
  createBackupFileRecord,
  hashFile,
  writeBoundAuthUserIds,
  writeProductionBackupManifest,
  type ProductionBackupCompletion,
  type ProductionBackupManifest,
} from "./manifest.js";
import type {
  CommandResult,
  CommandRunner,
} from "./create-production-backup.js";
import {
  bootstrapManagedCatalogsForRecovery,
  clearRecoveryAuthUserPlaceholders,
  createRecoveryAuthUserPlaceholders,
  downloadProductionBackup,
  postgresRestoreArguments,
  runProductionBackupRecoveryCli,
  verifyModernStrategyRecoveryFixture,
  verifyModernStrategyRecoveryReplays,
  type ModernStrategyRecoveryFixtureExpectation,
} from "./verify-production-backup-recovery.js";

const accountId = "123456789012";
const backupId = "2026-08-28/1234-1";
const config: ProductionBackupDestinationConfig = {
  bucket: `provena-production-backups-${accountId}-us-east-1`,
  kmsKeyArn: `arn:aws:kms:us-east-1:${accountId}:key/12345678-1234-1234-1234-123456789abc`,
  region: "us-east-1",
  roleArn: `arn:aws:iam::${accountId}:role/provena-production-backup-github`,
};

function fixtureUuid(value: number): string {
  return `00000000-0000-4000-8000-${value.toString().padStart(12, "0")}`;
}

function modernStrategyExpectation(): ModernStrategyRecoveryFixtureExpectation {
  const filtersJson = {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_title",
          id: "title",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "Principal Engineer",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  };
  const criteriaJson = {
    items: [
      {
        description: "Synthetic criterion.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "engineering_fit",
        label: "Engineering fit",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  };
  const groundingJson = {
    entries: [
      {
        block: "filters",
        itemKey: "title",
        sources: [
          {
            contentChecksum: "e".repeat(64),
            sourceKey: "member_message_0001",
            sourceKind: "member_message",
          },
        ],
      },
    ],
    schemaVersion: 1,
  };
  return {
    actorAuthUserId: fixtureUuid(1),
    actorMemberId: fixtureUuid(2),
    companyBrain: {
      contentChecksum: "b".repeat(64),
      id: fixtureUuid(3),
      itemContentChecksum: "c".repeat(64),
      itemId: fixtureUuid(4),
      itemText: "Synthetic Company Brain item.",
      lockVersion: "1",
      versionId: fixtureUuid(5),
    },
    companyId: fixtureUuid(6),
    companyName: "Synthetic Company",
    generation: {
      aiRunId: fixtureUuid(7),
      bucketDate: "2026-09-04",
      bucketId: fixtureUuid(8),
      correlationId: fixtureUuid(9),
      coverageChecksum: "7".repeat(64),
      idempotencyKey: fixtureUuid(10),
      inputManifestChecksum: "8".repeat(64),
      jobId: fixtureUuid(11),
      outboxEventId: fixtureUuid(12),
      providerResponseId: "synthetic-generation-response",
      workflowRunId: "synthetic-generation-workflow",
    },
    roleBrain: {
      approvalCorrelationId: fixtureUuid(13),
      approvalId: fixtureUuid(14),
      contentChecksum: "a".repeat(64),
      id: fixtureUuid(15),
      itemContentChecksum: "d".repeat(64),
      itemId: fixtureUuid(16),
      itemText: "Synthetic Role Brain item.",
      lockVersion: "1",
      versionId: fixtureUuid(17),
    },
    roleId: fixtureUuid(18),
    roleTitle: "Synthetic Role",
    strategy: {
      appliedContentChecksum: "f".repeat(64),
      appliedGroundingChecksum: "0".repeat(64),
      appliedVersionId: fixtureUuid(19),
      approvalId: fixtureUuid(20),
      criteriaJson,
      filtersJson,
      generatedContentChecksum: "1".repeat(64),
      generatedGroundingChecksum: "2".repeat(64),
      generatedVersionId: fixtureUuid(21),
      groundingJson,
      id: fixtureUuid(22),
      rootLockVersion: "3",
    },
    agent: {
      aiRunId: fixtureUuid(23),
      approvalCorrelationId: fixtureUuid(24),
      approvalIdempotencyKey: fixtureUuid(25),
      assistantMessage: "Synthetic assistant response.",
      assistantMessageId: fixtureUuid(26),
      bucketDate: "2026-09-04",
      bucketId: fixtureUuid(27),
      confirmCorrelationId: fixtureUuid(28),
      confirmIdempotencyKey: fixtureUuid(29),
      conversationId: fixtureUuid(30),
      correlationId: fixtureUuid(31),
      diffChecksum: "3".repeat(64),
      feedbackEventId: fixtureUuid(32),
      historyManifestChecksum: "4".repeat(64),
      idempotencyKey: fixtureUuid(33),
      inputCodePointCount: 800,
      inputEnvelopeChecksum: "5".repeat(64),
      inputUtf8ByteCount: 900,
      jobId: fixtureUuid(34),
      memberMessage: "Synthetic member request.",
      memberMessageContentChecksum: "e".repeat(64),
      memberMessageId: fixtureUuid(35),
      outboxEventId: fixtureUuid(36),
      proposalChecksum: "6".repeat(64),
      proposalId: fixtureUuid(37),
      providerResponseId: "synthetic-agent-response",
      workflowRunId: "synthetic-agent-workflow",
    },
  };
}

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
  await writeBoundAuthUserIds(source, ["123e4567-e89b-42d3-a456-426614174000"]);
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
  const boundAuthUsers = await createBackupFileRecord(
    source,
    "database/bound-auth-user-ids.json",
  );
  const manifest: ProductionBackupManifest = {
    appVersion: "a".repeat(40),
    backupId,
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
    assert.equal(gets.length, 5);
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

test("bootstraps only the empty managed catalogs required for template0 recovery", async () => {
  const statements: string[] = [];

  await bootstrapManagedCatalogsForRecovery({
    query: async (statement) => {
      statements.push(statement);
    },
  });

  assert.deepEqual(statements, [
    "create extension if not exists pgcrypto with schema extensions",
    "create schema auth authorization supabase_admin",
    "grant usage on schema auth to supabase_auth_admin",
    `create table auth.users (
    id uuid not null,
    constraint users_pkey primary key (id)
  )`,
    "alter table auth.users owner to supabase_auth_admin",
    `create table auth.identities (
    id text not null,
    constraint identities_pkey primary key (id)
  )`,
    "alter table auth.identities owner to supabase_auth_admin",
    `create function auth.uid()
returns uuid
language sql
stable
as $function$
  select nullif(
    pg_catalog.current_setting('request.jwt.claim.sub', true),
    ''
  )::uuid
$function$`,
    "create schema storage authorization supabase_admin",
    `create table storage.buckets (
    id text not null,
    name text not null,
    public boolean not null default false,
    file_size_limit bigint,
    allowed_mime_types text[],
    constraint buckets_pkey primary key (id),
    constraint buckets_name_key unique (name)
  )`,
    `create table storage.objects (
    id uuid not null default pg_catalog.gen_random_uuid(),
    bucket_id text,
    name text,
    constraint objects_pkey primary key (id)
  )`,
    "alter table storage.objects enable row level security",
  ]);
  assert.equal(
    statements.some((statement) => /\binsert\b/iu.test(statement)),
    false,
  );
});

test("uses UUID-only placeholders and removes every Auth binding after restore", async () => {
  const authUserIds = ["123e4567-e89b-42d3-a456-426614174000"];
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const client = {
    query: async (statement: string, parameters?: readonly unknown[]) => {
      calls.push({ parameters, statement });
      if (statement.startsWith("insert into auth.users")) {
        return { rowCount: 1, rows: [] };
      }
      if (statement.startsWith("update app.members")) {
        return { rowCount: 1, rows: [] };
      }
      if (statement.startsWith("delete from auth.users")) {
        return { rowCount: 1, rows: [] };
      }
      if (statement.startsWith("select pg_catalog.count")) {
        return {
          rowCount: 1,
          rows: [{ bound_member_count: "0" }],
        };
      }
      if (statement.startsWith("select\n")) {
        return {
          rowCount: 1,
          rows: [
            {
              auth_identity_count: "0",
              auth_user_count: "0",
            },
          ],
        };
      }
      return { rowCount: null, rows: [] };
    },
  } as unknown as Client;

  await createRecoveryAuthUserPlaceholders(client, authUserIds);
  await clearRecoveryAuthUserPlaceholders(client, authUserIds);

  const insert = calls.find(({ statement }) =>
    statement.startsWith("insert into auth.users"),
  );
  const remove = calls.find(({ statement }) =>
    statement.startsWith("delete from auth.users"),
  );
  assert.deepEqual(insert?.parameters, [authUserIds]);
  assert.deepEqual(remove?.parameters, [authUserIds]);
  assert.equal(
    calls.some(({ statement }) => statement.includes(authUserIds[0] ?? "")),
    false,
  );
  assert.match(insert?.statement ?? "", /insert into auth[.]users \(id\)/u);
  assert.match(
    calls.find(({ statement }) => statement.startsWith("update app.members"))
      ?.statement ?? "",
    /set auth_user_id = null/u,
  );
  assert.equal(calls[2]?.statement, "set local role provena_migrator");
  const resetRoleIndex = calls.findIndex(
    ({ statement }) => statement === "reset role",
  );
  const updateIndex = calls.findIndex(({ statement }) =>
    statement.startsWith("update app.members"),
  );
  const deleteIndex = calls.findIndex(({ statement }) =>
    statement.startsWith("delete from auth.users"),
  );
  assert.ok(updateIndex > 0 && resetRoleIndex > updateIndex);
  assert.ok(deleteIndex > resetRoleIndex);
  assert.match(calls.at(-2)?.statement ?? "", /auth_identity_count/u);
  assert.equal(calls.at(-1)?.statement, "commit");
});

test("rolls back when the restored bindings differ from the versioned catalog", async () => {
  const calls: string[] = [];
  const client = {
    query: async (statement: string) => {
      calls.push(statement);
      return statement.startsWith("update app.members")
        ? { rowCount: 0, rows: [] }
        : { rowCount: null, rows: [] };
    },
  } as unknown as Client;

  await assert.rejects(
    clearRecoveryAuthUserPlaceholders(client, [
      "123e4567-e89b-42d3-a456-426614174000",
    ]),
  );
  assert.deepEqual(calls, [
    "begin",
    "set local role provena_migrator",
    `update app.members
       set auth_user_id = null
       where auth_user_id is not null`,
    "rollback",
  ]);
});

test("replays every restored modern Strategy command before clearing Auth bindings", async () => {
  const expected = modernStrategyExpectation();
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const client = {
    query: async (statement: string, parameters?: readonly unknown[]) => {
      calls.push({ parameters, statement });
      if (statement.includes("private.request_strategy_generation")) {
        return {
          rowCount: 1,
          rows: [
            {
              attempt_number: 1,
              company_id: expected.companyId,
              correlation_id: expected.generation.correlationId,
              job_id: expected.generation.jobId,
              outbox_event_id: expected.generation.outboxEventId,
              outcome: "replayed",
              replayed: true,
              role_id: expected.roleId,
              strategy_id: expected.strategy.id,
            },
          ],
        };
      }
      if (statement.includes("private.submit_strategy_agent_message")) {
        return {
          rowCount: 1,
          rows: [
            {
              attempt_number: 1,
              conversation_id: expected.agent.conversationId,
              job_id: expected.agent.jobId,
              member_message_id: expected.agent.memberMessageId,
              outbox_event_id: expected.agent.outboxEventId,
              outcome: "replayed",
              replayed: true,
            },
          ],
        };
      }
      if (statement.includes("private.confirm_strategy_change_proposal")) {
        return {
          rowCount: 1,
          rows: [
            {
              content_checksum: expected.strategy.appliedContentChecksum,
              feedback_event_id: expected.agent.feedbackEventId,
              grounding_checksum: expected.strategy.appliedGroundingChecksum,
              outcome: "replayed",
              proposal_id: expected.agent.proposalId,
              proposal_status: "confirmed",
              replayed: true,
              strategy_root_lock_version: "2",
              strategy_version_id: expected.strategy.appliedVersionId,
              strategy_version_number: 2,
            },
          ],
        };
      }
      if (statement.includes("private.approve_strategy")) {
        return {
          rowCount: 1,
          rows: [
            {
              approval_id: expected.strategy.approvalId,
              outcome: "replayed",
              replayed: true,
              strategy_root_lock_version: expected.strategy.rootLockVersion,
              strategy_version_id: expected.strategy.appliedVersionId,
              strategy_version_number: 2,
            },
          ],
        };
      }
      return { rowCount: null, rows: [] };
    },
  } as unknown as Client;

  await verifyModernStrategyRecoveryReplays(client, expected);

  assert.equal(calls[0]?.statement, "begin");
  assert.equal(calls[1]?.statement, "set local role provena_web");
  assert.equal(calls.at(-1)?.statement, "commit");
  assert.equal(
    calls.filter(({ statement }) => statement.includes("from private.")).length,
    4,
  );
  assert.equal(
    calls.some(({ statement }) =>
      statement.includes(expected.agent.memberMessage),
    ),
    false,
  );
  assert.equal(
    calls.some(({ parameters }) =>
      parameters?.includes(expected.agent.memberMessage),
    ),
    true,
  );
});

test("verifies the restored modern graph and exact worker-ready snapshot", async () => {
  const expected = modernStrategyExpectation();
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const client = {
    query: async (statement: string, parameters?: readonly unknown[]) => {
      calls.push({ parameters, statement });
      if (statement.startsWith("with expected as")) {
        return {
          rowCount: 1,
          rows: [
            {
              agent_job_valid: true,
              audit_valid: true,
              bucket_valid: true,
              catalog_valid: true,
              conversation_valid: true,
              generation_job_valid: true,
              idempotency_valid: true,
              root_valid: true,
            },
          ],
        };
      }
      if (statement.includes("private.load_approved_strategy_for_sourcing")) {
        return {
          rowCount: 1,
          rows: [
            {
              approval_id: expected.strategy.approvalId,
              company_brain_version_id: expected.companyBrain.versionId,
              company_id: expected.companyId,
              content_checksum: expected.strategy.appliedContentChecksum,
              criteria_json: expected.strategy.criteriaJson,
              filters_json: expected.strategy.filtersJson,
              grounding_checksum: expected.strategy.appliedGroundingChecksum,
              grounding_json: expected.strategy.groundingJson,
              outcome: "ready",
              role_brain_version_id: expected.roleBrain.versionId,
              role_id: expected.roleId,
              strategy_id: expected.strategy.id,
              strategy_root_lock_version: expected.strategy.rootLockVersion,
              strategy_version_id: expected.strategy.appliedVersionId,
            },
          ],
        };
      }
      return { rowCount: null, rows: [] };
    },
  } as unknown as Client;

  await verifyModernStrategyRecoveryFixture(client, expected);

  const graph = calls[0];
  assert.deepEqual(graph?.parameters, [JSON.stringify(expected)]);
  for (const table of [
    "app.ai_prompt_versions",
    "app.strategy_ai_submission_policies",
    "app.strategy_generation_jobs",
    "app.strategy_agent_turns",
    "app.strategy_change_proposals",
    "app.strategy_message_sources",
    "app.feedback_events",
    "app.idempotency_records",
    "app.audit_events",
  ]) {
    assert.match(
      graph?.statement ?? "",
      new RegExp(table.replace(".", "[.]"), "u"),
    );
  }
  assert.equal(calls[1]?.statement, "begin transaction read only");
  assert.equal(calls[2]?.statement, "set local role provena_worker");
  assert.equal(calls.at(-1)?.statement, "commit");
});

test("fails closed before the worker read when a modern graph check differs", async () => {
  const expected = modernStrategyExpectation();
  const calls: string[] = [];
  const client = {
    query: async (statement: string) => {
      calls.push(statement);
      return {
        rowCount: 1,
        rows: [
          {
            agent_job_valid: true,
            audit_valid: false,
            bucket_valid: true,
            catalog_valid: true,
            conversation_valid: true,
            generation_job_valid: true,
            idempotency_valid: true,
            root_valid: true,
          },
        ],
      };
    },
  } as unknown as Client;

  await assert.rejects(verifyModernStrategyRecoveryFixture(client, expected));
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0] ?? "", /load_approved_strategy_for_sourcing/u);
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
