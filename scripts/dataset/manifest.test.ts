import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  parseTrainingDatasetEvidence,
  parseTrainingDatasetManifest,
  serializeTrainingDatasetManifest,
  trainingDatasetManifestChecksum,
  verifyTrainingDatasetBundle,
  writeJsonl,
  writeTrainingDatasetJson,
  type TrainingDatasetManifest,
} from "./manifest.js";

function manifestFor(
  files: TrainingDatasetManifest["files"],
  overrides: Partial<TrainingDatasetManifest> = {},
): TrainingDatasetManifest {
  return {
    asOf: "2026-10-12T00:00:00.000Z",
    codeSha: "a".repeat(40),
    consentPolicyRule: "company_training_use_allowed_at:v1",
    dryRun: true,
    evaluatorVersion: 1,
    files,
    formatVersion: 1,
    projectionVersion: 1,
    pseudonymKeyId: "0123456789abcdef",
    redactionVersion: 1,
    rowCounts: { decisionsSelected: 1, files: { "tables/decisions.jsonl": 1 } },
    schemaRevision: "20261012190000",
    selection: { asOf: "2026-10-12T00:00:00.000Z" },
    sourceEnvironment: "local",
    sourceProjectRef: null,
    ...overrides,
  };
}

async function withBundle(
  operation: (
    root: string,
    files: TrainingDatasetManifest["files"],
  ) => Promise<void>,
): Promise<void> {
  const parent = mkdtempSync(path.join(tmpdir(), "provena-dataset-"));
  const root = path.join(parent, "bundle");
  try {
    const files = [
      await writeJsonl(root, "tables/decisions.jsonl", ['{"id":"x"}']),
    ];
    await operation(root, files);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
}

test("writes JSONL once, owner-only, and records its digest", async () => {
  await withBundle(async (root, files) => {
    assert.equal(files[0]?.bytes, 11);
    assert.equal(
      statSync(path.join(root, "tables/decisions.jsonl")).mode & 0o777,
      0o600,
    );
    assert.equal(statSync(path.join(root, "tables")).mode & 0o777, 0o700);
    await assert.rejects(writeJsonl(root, "tables/decisions.jsonl", []));
    await assert.rejects(writeJsonl(root, "../escape.jsonl", []));
  });
});

test("verifies a dry-run bundle and rejects tampering or stray files", async () => {
  await withBundle(async (root, files) => {
    const serialized = serializeTrainingDatasetManifest(manifestFor(files));
    await writeTrainingDatasetJson(root, "manifest.json", serialized);
    const verified = await verifyTrainingDatasetBundle(root);
    assert.equal(
      verified.manifestChecksum,
      trainingDatasetManifestChecksum(serialized),
    );
    assert.equal(verified.evidence, null);

    writeFileSync(path.join(root, "tables/decisions.jsonl"), '{"id":"y"}\n');
    await assert.rejects(verifyTrainingDatasetBundle(root), /checksum/u);
    writeFileSync(path.join(root, "tables/decisions.jsonl"), '{"id":"x"}\n');
    writeFileSync(path.join(root, "tables/extra.jsonl"), "");
    await assert.rejects(verifyTrainingDatasetBundle(root), /inventory/u);
  });
});

test("requires production evidence that names the manifest and its counts", async () => {
  await withBundle(async (root, files) => {
    const manifest = manifestFor(files, {
      dryRun: false,
      sourceEnvironment: "production",
      sourceProjectRef: "rnhlaavrhzcjalzhsomi",
    });
    const serialized = serializeTrainingDatasetManifest(manifest);
    await writeTrainingDatasetJson(root, "manifest.json", serialized);
    await assert.rejects(verifyTrainingDatasetBundle(root), /inventory/u);
    const evidence = {
      completedAt: "2026-10-13T00:00:00.000Z",
      confirmedProjectRef: "rnhlaavrhzcjalzhsomi",
      formatVersion: 1,
      manifestSha256: trainingDatasetManifestChecksum(serialized),
      operatorMemberPseudonym: "0".repeat(32),
      releaseId: "00000000-0000-4000-8000-000000000001",
      rowCounts: manifest.rowCounts,
      signOffReference: "Legal decision",
      status: "complete",
    };
    await writeTrainingDatasetJson(
      root,
      "evidence.json",
      JSON.stringify({ ...evidence, manifestSha256: "f".repeat(64) }),
    );
    await assert.rejects(verifyTrainingDatasetBundle(root), /evidence/u);
    rmSync(path.join(root, "evidence.json"));
    await writeTrainingDatasetJson(
      root,
      "evidence.json",
      JSON.stringify(evidence),
    );
    assert.equal(
      (await verifyTrainingDatasetBundle(root)).evidence?.releaseId,
      evidence.releaseId,
    );
  });
});

test("parses only the exact manifest and evidence shapes", () => {
  const valid = manifestFor([
    { bytes: 1, path: "tables/decisions.jsonl", sha256: "0".repeat(64) },
  ]);
  assert.deepEqual(parseTrainingDatasetManifest(valid), valid);
  const invalid: unknown[] = [
    { ...valid, extra: true },
    { ...valid, asOf: "2026-10-12" },
    { ...valid, codeSha: "abc" },
    { ...valid, pseudonymKeyId: "secret" },
    { ...valid, sourceProjectRef: "rnhlaavrhzcjalzhsomi" },
    { ...valid, dryRun: false },
    { ...valid, consentPolicyRule: "anything" },
    { ...valid, rowCounts: { decisions: -1 } },
    { ...valid, rowCounts: { decisions: "1" } },
    {
      ...valid,
      files: [{ bytes: 1, path: "../decisions.jsonl", sha256: "0".repeat(64) }],
    },
    {
      ...valid,
      files: [
        { bytes: 1, path: "tables/b.jsonl", sha256: "0".repeat(64) },
        { bytes: 1, path: "tables/a.jsonl", sha256: "0".repeat(64) },
      ],
    },
  ];
  for (const value of invalid) {
    assert.throws(
      () => parseTrainingDatasetManifest(value),
      /Invalid training dataset manifest/u,
    );
  }
  assert.throws(
    () =>
      parseTrainingDatasetEvidence({
        completedAt: "2026-10-13T00:00:00.000Z",
        confirmedProjectRef: "rnhlaavrhzcjalzhsomi",
        formatVersion: 1,
        manifestSha256: "0".repeat(64),
        operatorMemberPseudonym: "00000000-0000-4000-8000-000000000001",
        releaseId: "00000000-0000-4000-8000-000000000001",
        rowCounts: {},
        signOffReference: "Legal decision",
        status: "complete",
      }),
    /Invalid training dataset evidence/u,
  );
});
