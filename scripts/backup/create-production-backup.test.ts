import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  postgresDumpArguments,
  postgresDumpImage,
  runProductionBackupCreateCli,
} from "./create-production-backup.js";

const implementation = readFileSync(
  fileURLToPath(new URL("./create-production-backup.ts", import.meta.url)),
  "utf8",
);

test("uses the pinned PostgreSQL 17 client as the read-only backup login", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-pg-dump-"));
  try {
    const arguments_ = postgresDumpArguments(root, ["app.schema_revisions"]);
    assert.ok(arguments_.includes(postgresDumpImage));
    assert.ok(arguments_.includes("--format=custom"));
    assert.ok(arguments_.includes("--data-only"));
    assert.ok(arguments_.includes("--enable-row-security"));
    assert.ok(arguments_.includes("--no-owner"));
    assert.ok(arguments_.includes("--no-privileges"));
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
