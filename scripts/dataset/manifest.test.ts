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

type ManifestOverrides = Partial<
  Omit<TrainingDatasetManifest, "formatVersion">
>;

function manifestFor(
  files: TrainingDatasetManifest["files"],
  overrides: ManifestOverrides = {},
): TrainingDatasetManifest {
  return {
    acceptProjectionMismatch: false,
    asOf: "2026-10-12T00:00:00.000Z",
    codeSha: "a".repeat(40),
    consentPolicyRule: "company_training_use_allowed_at:v1",
    dryRun: true,
    evaluatorVersion: 1,
    files,
    formatVersion: 2,
    projectionVersion: 1,
    projectionVersions: [1],
    pseudonymKeyId: "0123456789abcdef",
    redactionVersion: 2,
    rowCounts: { decisionsSelected: 1, files: { "tables/decisions.jsonl": 1 } },
    schemaRevision: "20261012220000",
    selection: { asOf: "2026-10-12T00:00:00.000Z" },
    sourceEnvironment: "local",
    sourceProjectRef: null,
    ...overrides,
  } as TrainingDatasetManifest;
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
    { ...valid, formatVersion: 3 },
    { ...valid, acceptProjectionMismatch: "no" },
    { ...valid, acceptProjectionMismatch: undefined },
    { ...valid, projectionVersions: [] },
    { ...valid, projectionVersions: [2] },
    { ...valid, projectionVersions: [1, 1] },
    { ...valid, projectionVersions: ["1"] },
    { ...valid, projectionVersions: undefined },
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

test("still parses and verifies a format 1 bundle, and refuses format 1 with format 2 keys", async () => {
  await withBundle(async (root, files) => {
    const { acceptProjectionMismatch, projectionVersions, ...v1Keys } =
      manifestFor(files) as Extract<
        TrainingDatasetManifest,
        { formatVersion: 2 }
      >;
    assert.equal(acceptProjectionMismatch, false);
    assert.deepEqual(projectionVersions, [1]);
    const v1 = { ...v1Keys, formatVersion: 1, redactionVersion: 1 };
    assert.deepEqual(parseTrainingDatasetManifest(v1), v1);
    await writeTrainingDatasetJson(
      root,
      "manifest.json",
      serializeTrainingDatasetManifest(v1 as TrainingDatasetManifest),
    );
    const verified = await verifyTrainingDatasetBundle(root);
    assert.equal(verified.manifest.formatVersion, 1);
    assert.throws(
      () =>
        parseTrainingDatasetManifest({
          ...v1,
          acceptProjectionMismatch: false,
          projectionVersions: [1],
        }),
      /Invalid training dataset manifest/u,
    );
    assert.throws(
      () => parseTrainingDatasetManifest({ ...v1, formatVersion: 2 }),
      /Invalid training dataset manifest/u,
    );
  });
});

test("sorts the accepted projection versions and records the accept flag", () => {
  const parsed = parseTrainingDatasetManifest(
    manifestFor([], {
      acceptProjectionMismatch: true,
      projectionVersion: 2,
      projectionVersions: [10, 2],
    } as ManifestOverrides),
  );
  assert.equal(parsed.formatVersion, 2);
  if (parsed.formatVersion === 2) {
    assert.deepEqual(parsed.projectionVersions, [2, 10]);
    assert.equal(parsed.acceptProjectionMismatch, true);
  }
});
