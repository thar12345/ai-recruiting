import assert from "node:assert/strict";
import test from "node:test";
import {
  contextBrainBuildLaneReason,
  parseContextBrainBuildConcurrencyArguments,
} from "./verify-context-brain-build-concurrency.ts";

test("context brain build concurrency only runs against the disposable local port with confirmation", () => {
  assert.equal(
    parseContextBrainBuildConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    [
      "--database-port=54322",
      "--confirm-disposable-local",
      "--host=production",
    ],
    ["--database-port=54322", "--database-port=54322"],
    ["--confirm-disposable-local", "--confirm-disposable-local"],
  ])
    assert.equal(parseContextBrainBuildConcurrencyArguments(args), false);
});

test("a failed case is named by its reason: a SQLSTATE, an outcome code or counts, never text", () => {
  const sqlstate = Object.assign(new Error("secret statement text"), {
    code: "40P01",
    name: "DatabaseError",
  });
  assert.equal(
    contextBrainBuildLaneReason(sqlstate),
    "error:40P01:DatabaseError",
  );
  assert.equal(
    contextBrainBuildLaneReason(new Error("free text here")),
    "error:none:Error",
  );
  let counts = "";
  try {
    assert.deepEqual({ total: 0, queued: 0 }, { total: 1, queued: 1 });
  } catch (error) {
    counts = contextBrainBuildLaneReason(error);
  }
  assert.equal(
    counts,
    "assertion:got(total=0,queued=0):want(total=1,queued=1)",
  );
  let outcome = "";
  try {
    assert.equal("queued", "Some free text with spaces");
  } catch (error) {
    outcome = contextBrainBuildLaneReason(error);
  }
  assert.equal(outcome, "assertion:got(queued):want(text)");
});
