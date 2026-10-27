import assert from "node:assert/strict";
import test from "node:test";

import {
  parseServingRuntimeEvidence,
  servingRuntimeEvidenceAdmitsFloor,
} from "./serving-runtime-evidence.js";

const current = { head: "20261026182753", floor: "20261021042258" };
const target = {
  environment: "production" as const,
  projectRef: "abcdefghijklmnopqrst",
  head: "20261027120000",
  floor: current.head,
};
const ready = {
  status: "ready",
  schemaRevision: current.head,
  minimumRuntimeSchemaRevision: current.floor,
  runtimeMinimumSchemaRevision: "20261023154803",
  runtimeMaximumSchemaRevision: current.head,
};
const evidence = {
  environment: target.environment,
  projectRef: target.projectRef,
  web: ready,
  worker: ready,
};

test("admits a later floor only when both serving runtimes already support it", () => {
  assert.equal(
    servingRuntimeEvidenceAdmitsFloor(evidence, target, current),
    true,
  );
  assert.equal(
    servingRuntimeEvidenceAdmitsFloor(
      {
        ...evidence,
        web: { ...ready, slackClientApprovalEnabled: true },
      },
      target,
      current,
    ),
    true,
  );
});

test("requires evidence from both runtimes in the verified environment and project", () => {
  for (const invalid of [
    undefined,
    null,
    {},
    { ...evidence, worker: undefined },
    { ...evidence, environment: "staging" },
    { ...evidence, projectRef: "bcdefghijklmnopqrstuv" },
    { ...evidence, unexpected: true },
  ])
    assert.equal(
      servingRuntimeEvidenceAdmitsFloor(invalid, target, current),
      false,
    );
});

test("rejects an old, unready, malformed or stale runtime on either side", () => {
  for (const key of ["web", "worker"] as const) {
    for (const invalid of [
      { ...ready, status: "unavailable" },
      { ...ready, runtimeMaximumSchemaRevision: "20261026070456" },
      { ...ready, schemaRevision: "20261026070456" },
      { ...ready, minimumRuntimeSchemaRevision: "20261019064524" },
      { ...ready, runtimeMinimumSchemaRevision: target.head },
      { ...ready, runtimeMaximumSchemaRevision: "invalid" },
      { ...ready, runtimeMaximumSchemaRevision: 20261026182753 },
    ])
      assert.equal(
        servingRuntimeEvidenceAdmitsFloor(
          { ...evidence, [key]: invalid },
          target,
          current,
        ),
        false,
      );
  }
});

test("requires the reader migration to exist and forbids backward or corrupt schema windows", () => {
  for (const invalid of [
    { head: "20261026070456", floor: current.floor },
    { head: null, floor: current.floor },
    { head: current.head, floor: null },
    { head: current.head, floor: target.head },
    { head: "20261028000000", floor: current.floor },
  ])
    assert.equal(
      servingRuntimeEvidenceAdmitsFloor(evidence, target, invalid),
      false,
    );
  for (const invalid of [
    { ...target, head: current.floor },
    { ...target, floor: "20261019064524" },
    { ...target, floor: target.head },
    { ...target, floor: "invalid" },
  ])
    assert.equal(
      servingRuntimeEvidenceAdmitsFloor(evidence, invalid, current),
      false,
    );
});

test("accepts only fresh evidence bound to the current GitHub release run and attempt", () => {
  const run = { githubActions: "true", id: "1234", attempt: "2" };
  const envelope = {
    runId: run.id,
    runAttempt: run.attempt,
    createdAt: 1000,
    proof: evidence,
  };
  assert.deepEqual(parseServingRuntimeEvidence(envelope, run, 1100), evidence);
  for (const invalid of [
    { ...envelope, runId: "1233" },
    { ...envelope, runAttempt: "1" },
    { ...envelope, createdAt: 699 },
    { ...envelope, createdAt: 1101 },
    { ...envelope, proof: null },
    evidence,
  ])
    assert.throws(() => parseServingRuntimeEvidence(invalid, run, 1100));
  for (const invalid of [
    { ...run, githubActions: undefined },
    { ...run, githubActions: "false" },
    { ...run, id: undefined },
    { ...run, attempt: undefined },
  ])
    assert.throws(() => parseServingRuntimeEvidence(envelope, invalid, 1100));
});
