import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createBackupFileRecord,
  isBackupId,
  parseProductionBackupCompletion,
  parseProductionBackupManifest,
  parseBoundAuthUserIds,
  readBoundAuthUserIds,
  verifyProductionBackupBundle,
  writeBoundAuthUserIds,
  writeProductionBackupManifest,
  type ProductionBackupCompletion,
  type ProductionBackupManifest,
} from "./manifest.js";

function completionFixture(): ProductionBackupCompletion {
  const backupId = "2026-08-28/1234-1";
  const runPrefix = `runs/${backupId}`;
  return {
    appVersion: "a".repeat(40),
    backupId,
    completedAt: "2026-08-28T12:00:00.000Z",
    formatVersion: 1,
    manifestKey: `${runPrefix}/manifest.json`,
    manifestSha256: "b".repeat(64),
    objectCount: 3,
    objects: [
      {
        bytes: 7,
        key: `${runPrefix}/database/app-data.dump`,
        versionId: "database-version",
      },
      {
        bytes: 24,
        key: `${runPrefix}/database/bound-auth-user-ids.json`,
        versionId: "auth-catalog-version",
      },
      {
        bytes: 1024,
        key: `${runPrefix}/manifest.json`,
        versionId: "manifest-version",
      },
    ],
    projectRef: "abcdefghijklmnopqrst",
    runPrefix,
    schemaRevision: "20260828115502",
    status: "complete",
  };
}

async function fixture(): Promise<{
  readonly manifest: ProductionBackupManifest;
  readonly root: string;
}> {
  const root = mkdtempSync(path.join(tmpdir(), "provena-backup-manifest-"));
  mkdirSync(path.join(root, "database"));
  writeFileSync(path.join(root, "database", "app-data.dump"), "archive");
  await writeBoundAuthUserIds(root, []);
  const database = await createBackupFileRecord(root, "database/app-data.dump");
  const boundAuthUsers = await createBackupFileRecord(
    root,
    "database/bound-auth-user-ids.json",
  );
  const manifest: ProductionBackupManifest = {
    appVersion: "a".repeat(40),
    backupId: "2026-08-28/1234-1",
    createdAt: "2026-08-28T12:00:00.000Z",
    database: {
      archivePath: "database/app-data.dump",
      boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
      excludedTables: ["app.schema_revisions"],
      exportedTables: [],
    },
    files: [database, boundAuthUsers].sort((left, right) =>
      left.path.localeCompare(right.path, "en"),
    ),
    formatVersion: 2,
    projectRef: "abcdefghijklmnopqrst",
    schema: {
      currentRevision: "20260828115502",
      minimumRuntimeRevision: "20260827114317",
    },
    storageBuckets: [],
  };
  await writeProductionBackupManifest(root, manifest);
  return { manifest, root };
}

test("writes and verifies an exact backup bundle", async () => {
  const { manifest, root } = await fixture();
  try {
    assert.deepEqual(await verifyProductionBackupBundle(root), manifest);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("detects changed and unexpected files", async () => {
  const { root } = await fixture();
  try {
    writeFileSync(path.join(root, "database", "app-data.dump"), "changed");
    await assert.rejects(verifyProductionBackupBundle(root));

    rmSync(root, { force: true, recursive: true });
    const second = await fixture();
    try {
      writeFileSync(path.join(second.root, "unexpected"), "data");
      await assert.rejects(verifyProductionBackupBundle(second.root));
    } finally {
      rmSync(second.root, { force: true, recursive: true });
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("rejects unsafe or inconsistent remote manifest paths", async () => {
  const { manifest, root } = await fixture();
  try {
    for (const invalid of [
      { ...manifest, backupId: "../escape" },
      {
        ...manifest,
        files: [{ ...manifest.files[0], path: "../archive" }],
      },
      { ...manifest, formatVersion: 1 },
      {
        ...manifest,
        schema: {
          currentRevision: "20260827114317",
          minimumRuntimeRevision: "20260828115502",
        },
      },
    ]) {
      assert.throws(() => parseProductionBackupManifest(invalid));
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("writes and validates only a sorted UUID-only Auth binding catalog", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-auth-catalog-"));
  mkdirSync(path.join(root, "database"));
  const ids = [
    "123e4567-e89b-42d3-a456-426614174000",
    "223e4567-e89b-42d3-a456-426614174000",
  ];
  try {
    await writeBoundAuthUserIds(root, ids);
    const { manifest, root: fixtureRoot } = await fixture();
    try {
      assert.deepEqual(await readBoundAuthUserIds(root, manifest), ids);
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }

  for (const invalid of [
    { authUserIds: [ids[1], ids[0]], schemaVersion: 1 },
    { authUserIds: [ids[0], ids[0]], schemaVersion: 1 },
    { authUserIds: ["not-a-uuid"], schemaVersion: 1 },
    { authUserIds: ids, schemaVersion: 2 },
    { authUserIds: ids, schemaVersion: 1, unexpected: true },
  ]) {
    assert.throws(() => parseBoundAuthUserIds(invalid));
  }
});

test("accepts only date and immutable run-attempt backup IDs", () => {
  assert.equal(isBackupId("2026-08-28/1234-1"), true);
  assert.equal(isBackupId("2026-08-28/latest"), false);
  assert.equal(isBackupId("../1234-1"), false);
});

test("parses a self-consistent production backup completion record", () => {
  const completion = completionFixture();
  assert.deepEqual(parseProductionBackupCompletion(completion), completion);
});

test("rejects malformed production backup completion fields", () => {
  const completion = completionFixture();
  for (const invalid of [
    { ...completion, unexpected: true },
    { ...completion, appVersion: "A".repeat(40) },
    { ...completion, backupId: "../1234-1" },
    { ...completion, completedAt: "2026-08-28T12:00:00Z" },
    { ...completion, manifestSha256: "B".repeat(64) },
    { ...completion, objectCount: 1 },
    { ...completion, projectRef: "ABCDefghijklmnopqrst" },
    { ...completion, schemaRevision: "2026082811550" },
    { ...completion, status: "pending" },
  ]) {
    assert.throws(() => parseProductionBackupCompletion(invalid));
  }
});

test("rejects inconsistent production backup completion evidence", () => {
  const completion = completionFixture();
  const [database, manifest] = completion.objects;
  assert.ok(database !== undefined && manifest !== undefined);
  for (const invalid of [
    { ...completion, runPrefix: "runs/2026-08-28/9999-1" },
    {
      ...completion,
      manifestKey: `${completion.runPrefix}/other-manifest.json`,
    },
    { ...completion, objects: [database] },
    { ...completion, objects: [manifest, database] },
    {
      ...completion,
      objects: [database, { ...manifest, key: database.key }],
    },
    {
      ...completion,
      objects: [{ ...database, bytes: Number.MAX_SAFE_INTEGER + 1 }, manifest],
    },
    {
      ...completion,
      objects: [{ ...database, versionId: "" }, manifest],
    },
    {
      ...completion,
      objects: [
        database,
        { ...manifest, key: `${completion.runPrefix}/../manifest.json` },
      ],
    },
  ]) {
    assert.throws(() => parseProductionBackupCompletion(invalid));
  }
});
