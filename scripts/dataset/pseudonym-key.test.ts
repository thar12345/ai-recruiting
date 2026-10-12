import assert from "node:assert/strict";
import test from "node:test";

import {
  createTrainingDatasetPseudonymizer,
  trainingDatasetEntityScopes,
} from "@provena/domain";

import { readTrainingDatasetColumnClassification } from "./classification.js";
import { trainingDatasetClassifiedScopes } from "./build-release.js";
import {
  requireTrainingDatasetExportSignOff,
  trainingDatasetExportSignOff,
} from "./export-sign-off.js";
import {
  trainingDatasetDryRunPseudonymKey,
  trainingDatasetHmac,
  trainingDatasetKeyId,
} from "./pseudonym-key.js";

// Bytes 0x00..0x1f; the digests below were computed independently of node:crypto.
const key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

test("computes HMAC-SHA256 under the 32-byte release key", () => {
  assert.equal(
    trainingDatasetHmac(key)("person:00000000-0000-4000-8000-000000000001"),
    "32ee646e56e753499a8979fc505c0fa3387f4d0a4a879dcebfb028895cd1778b",
  );
  assert.equal(
    createTrainingDatasetPseudonymizer(trainingDatasetHmac(key))(
      "person",
      "00000000-0000-4000-8000-000000000001",
    ),
    "32ee646e56e753499a8979fc505c0fa3",
  );
  assert.equal(trainingDatasetKeyId(key), "630dcd2966c43366");
});

test("refuses a key that is not 32 bytes of lowercase hex", () => {
  for (const malformed of [
    "",
    "00",
    key.toUpperCase(),
    `${key}00`,
    "zz".repeat(32),
  ]) {
    assert.throws(
      () => trainingDatasetHmac(malformed),
      /invalid_training_dataset_pseudonym_key/u,
    );
    assert.throws(
      () => trainingDatasetKeyId(malformed),
      /invalid_training_dataset_pseudonym_key/u,
    );
  }
});

test("keys dry runs with a fixed, non-secret key", () => {
  assert.match(trainingDatasetDryRunPseudonymKey, /^[0-9a-f]{64}$/u);
  assert.notEqual(trainingDatasetDryRunPseudonymKey, key);
});

test("knows every pseudonym scope the column classification names", () => {
  const known = new Set<string>(trainingDatasetEntityScopes);
  const classified = trainingDatasetClassifiedScopes(
    readTrainingDatasetColumnClassification(),
  );
  assert.ok(classified.length > 0);
  assert.deepEqual(
    classified.filter((scope) => !known.has(scope)),
    [],
  );
});

test("refuses production while the legal sign-off is unrecorded", () => {
  assert.equal(trainingDatasetExportSignOff, null);
  assert.throws(
    () => requireTrainingDatasetExportSignOff(null),
    /^Error: training_dataset_export_not_signed_off$/u,
  );
  for (const malformed of [
    { reference: " ", signedOffOn: "2026-10-12" },
    { reference: "Legal decision", signedOffOn: "12 October 2026" },
    { reference: "Legal decision", signedOffOn: "2026-13-40" },
  ]) {
    assert.throws(
      () => requireTrainingDatasetExportSignOff(malformed),
      /training_dataset_export_not_signed_off/u,
    );
  }
  const signed = { reference: "Legal decision", signedOffOn: "2026-10-12" };
  assert.equal(requireTrainingDatasetExportSignOff(signed), signed);
});
