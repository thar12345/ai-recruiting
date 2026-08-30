import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { Client } from "pg";

import {
  postgresDumpArguments,
  postgresDumpImage,
  productionBackupClientConfig,
  runProductionBackupCreateCli,
  withExportedPostgresSnapshot,
} from "./create-production-backup.js";

const implementation = readFileSync(
  fileURLToPath(new URL("./create-production-backup.ts", import.meta.url)),
  "utf8",
);

test("uses the reviewed transport projection for backup snapshot clients", () => {
  const clientConfig = productionBackupClientConfig(
    "postgresql://postgres.abcdefghijklmnopqrst:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
  );
  assert.equal(
    new URL(String(clientConfig.connectionString)).searchParams.has("sslmode"),
    false,
  );
  assert.equal(
    typeof clientConfig.ssl === "object" && clientConfig.ssl.rejectUnauthorized,
    true,
  );
});

test("uses the pinned PostgreSQL 17 client as the read-only backup login", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-pg-dump-"));
  try {
    const snapshotId = "00000049-00000004-1";
    const rootCertificatePath = path.join(root, "supabase-root.crt");
    const arguments_ = postgresDumpArguments(
      root,
      ["app.schema_revisions"],
      snapshotId,
      rootCertificatePath,
    );
    assert.ok(arguments_.includes(postgresDumpImage));
    assert.ok(arguments_.includes("--format=custom"));
    assert.ok(arguments_.includes("--data-only"));
    assert.ok(arguments_.includes("--enable-row-security"));
    assert.ok(arguments_.includes(`--snapshot=${snapshotId}`));
    assert.ok(arguments_.includes("--no-owner"));
    assert.ok(arguments_.includes("--no-privileges"));
    assert.ok(arguments_.includes("PGSSLMODE=verify-full"));
    assert.ok(
      arguments_.includes("PGSSLROOTCERT=/tmp/provena-supabase-root-2021.crt"),
    );
    assert.ok(
      arguments_.includes(
        `${rootCertificatePath}:/tmp/provena-supabase-root-2021.crt:ro`,
      ),
    );
    assert.deepEqual(
      arguments_.slice(
        arguments_.indexOf("--exclude-table"),
        arguments_.indexOf("--exclude-table") + 2,
      ),
      ["--exclude-table", "app.schema_revisions"],
    );
    assert.equal(
      arguments_.some((value) => value === "--role"),
      false,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("holds one exported repeatable-read snapshot through capture", async () => {
  const calls: string[] = [];
  let ended = false;
  const client = {
    connect: async () => {
      calls.push("connect");
    },
    end: async () => {
      calls.push("end");
      ended = true;
    },
    query: async (statement: string) => {
      calls.push(statement);
      return statement.includes("pg_export_snapshot")
        ? { rows: [{ snapshot_id: "00000049-00000004-1" }] }
        : { rows: [] };
    },
  } as unknown as Client;

  await assert.rejects(
    withExportedPostgresSnapshot(
      client,
      async (_snapshotClient, snapshotId) => {
        calls.push(`capture:${snapshotId}`);
        throw new Error("capture failed");
      },
    ),
  );

  assert.deepEqual(calls, [
    "connect",
    "begin isolation level repeatable read read only",
    "select pg_catalog.pg_export_snapshot() as snapshot_id",
    "capture:00000049-00000004-1",
    "rollback",
    "end",
  ]);
  assert.equal(ended, true);
});

test("verifies returned Storage metadata instead of relying on unsupported conditional reads", () => {
  assert.doesNotMatch(implementation, /["']--if-match["']/u);
  assert.match(implementation, /response\.ETag !== object\.ETag/u);
  assert.match(implementation, /response\.ContentLength !== object\.Size/u);
});

test("requires an immutable backup ID and absolute output target", async () => {
  const output: string[] = [];
  const dependencies = {
    loadConfig: () => {
      throw new Error("must not load");
    },
    readClassification: () => {
      throw new Error("must not read");
    },
    runner: { run: () => ({ status: 1, stdout: "" }) },
    stderr: (message: string) => output.push(message),
    stdout: (message: string) => output.push(message),
  };

  assert.equal(await runProductionBackupCreateCli([], dependencies), 2);
  assert.equal(
    await runProductionBackupCreateCli(["not-a-backup", "relative"], {
      ...dependencies,
      loadConfig: () => ({}) as never,
      readClassification: () => ({
        databaseTables: [],
        formatVersion: 1,
        storageBuckets: [],
      }),
    }),
    1,
  );
  assert.equal(
    output.some((message) => message.includes("must not")),
    false,
  );
});
