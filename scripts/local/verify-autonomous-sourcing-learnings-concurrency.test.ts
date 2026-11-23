import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseAutonomousSourcingLearningsConcurrencyArguments } from "./verify-autonomous-sourcing-learnings-concurrency.js";

test("learnings race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingLearningsConcurrencyArguments([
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
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ])
    assert.equal(
      parseAutonomousSourcingLearningsConcurrencyArguments(args),
      false,
    );
});

test("the learnings lane starts the learning prompt inactive and leaves it as the activation migration did", () => {
  const source = readFileSync(
    new URL(
      "./verify-autonomous-sourcing-learnings-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const main = source.slice(source.indexOf("async function main("));
  const start = main.indexOf('setLearningPrompt(owner, "inactive")');
  const scenarios = main.indexOf("sameVersion(owner");
  const cleanup = main.lastIndexOf('setLearningPrompt(owner, "migrated")');
  assert.ok(start > -1 && start < scenarios);
  assert.ok(cleanup > scenarios);
  // The row goes back to the stamp the activation migration gave it, so the pgTAP suite that
  // runs after this lane still finds the database as migrated.
  assert.match(
    source,
    /select applied_at from app\.schema_revisions where revision='20261123161238'/u,
  );
});
