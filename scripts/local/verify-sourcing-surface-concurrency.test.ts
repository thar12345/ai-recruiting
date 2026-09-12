import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseError } from "pg";

import { describeCaughtDiagnostic } from "./cleanup-diagnostics.ts";
import {
  formatSourcingSurfaceFailure,
  sourcingSurfaceStages,
} from "./verify-sourcing-surface-concurrency.ts";

test("a surface failure names its closed stage and the redacted refusal", () => {
  const refusal = new DatabaseError(
    "synthetic-private lock status row",
    0,
    "error",
  );
  Object.assign(refusal, { code: "40P01", routine: "DeadLockReport" });
  assert.equal(
    formatSourcingSurfaceFailure(
      "contact-proof-race",
      describeCaughtDiagnostic(refusal),
    ),
    "Sourcing surface concurrency failed: stage=contact-proof-race cause=DatabaseError code:40P01 routine:DeadLockReport.",
  );
  assert.equal(
    formatSourcingSurfaceFailure("target-dispose", null),
    "Sourcing surface concurrency failed: stage=target-dispose.",
  );
});

test("an assertion's message never reaches the surface diagnostic", () => {
  let caught: unknown;
  try {
    assert.equal("synthetic-private-row", "expected", "private detail");
  } catch (error) {
    caught = error;
  }
  const line = formatSourcingSurfaceFailure(
    "identity-race",
    describeCaughtDiagnostic(caught),
  );
  assert.doesNotMatch(line, /synthetic|private/u);
  assert.match(line, /stage=identity-race cause=AssertionError/u);
});

test("a forged cause is withheld and the stage vocabulary is closed", () => {
  assert.equal(
    formatSourcingSurfaceFailure("cleanup", "Error stage=forged"),
    "Sourcing surface concurrency failed: stage=cleanup cause=withheld.",
  );
  assert.equal(
    new Set(sourcingSurfaceStages).size,
    sourcingSurfaceStages.length,
  );
});
