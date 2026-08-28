import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createBackupFileRecord,
  isBackupId,
  parseProductionBackupManifest,
  verifyProductionBackupBundle,
  writeProductionBackupManifest,
  type ProductionBackupManifest,
} from "./manifest.js";

async function fixture(): Promise<{
  readonly manifest: ProductionBackupManifest;
  readonly root: string;
}> {
  const root = mkdtempSync(path.join(tmpdir(), "provena-backup-manifest-"));
  mkdirSync(path.join(root, "database"));
  writeFileSync(path.join(root, "database", "app-data.dump"), "archive");
  const database = await createBackupFileRecord(root, "database/app-data.dump");
  const manifest: ProductionBackupManifest = {
    appVersion: "a".repeat(40),
    backupId: "2026-08-28/1234-1",
    createdAt: "2026-08-28T12:00:00.000Z",
    database: {
      archivePath: "database/app-data.dump",
      excludedTables: ["app.schema_revisions"],
      exportedTables: [],
    },
    files: [database],
    formatVersion: 1,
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

test("accepts only date and immutable run-attempt backup IDs", () => {
  assert.equal(isBackupId("2026-08-28/1234-1"), true);
  assert.equal(isBackupId("2026-08-28/latest"), false);
  assert.equal(isBackupId("../1234-1"), false);
});
