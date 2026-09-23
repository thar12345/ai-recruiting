import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  decisionConcurrencyPort,
  pendingFixtureSql,
} from "./slack-decision-concurrency";

test("local execution admits only the named private disposable database", () => {
  assert.equal(
    decisionConcurrencyPort(
      ["--database-port=55832", "--confirm-disposable-local"],
      false,
    ),
    55832,
  );
  for (const port of [54322, 54321, 55922, 5432, 1, 65536, Number.NaN]) {
    assert.throws(() =>
      decisionConcurrencyPort(
        [`--database-port=${port}`, "--confirm-disposable-local"],
        false,
      ),
    );
  }
  assert.throws(() =>
    decisionConcurrencyPort(["--database-port=55832"], false),
  );
  assert.throws(() =>
    decisionConcurrencyPort(
      [
        "--database-port=55832",
        "--database-port=54322",
        "--confirm-disposable-local",
      ],
      false,
    ),
  );
});

test("shared port requires both centralized GitHub CI admission and its explicit flag", () => {
  const args = ["--database-port=54322", "--confirm-disposable-local"];
  assert.throws(() => decisionConcurrencyPort(args, true));
  assert.throws(() =>
    decisionConcurrencyPort([...args, "--ci-owned-database"], false),
  );
  assert.equal(
    decisionConcurrencyPort([...args, "--ci-owned-database"], true),
    54322,
  );
  assert.throws(() =>
    decisionConcurrencyPort(
      ["--database-port=54322", "--ci-owned-database"],
      true,
    ),
  );
});

test("the committed pgTAP lineage supplies pending cards without running assertions", async () => {
  const source = await readFile(
    new URL(
      "../../supabase/tests/173_slack_decisions.test.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const sql = pendingFixtureSql(source, "aabbccdd");
  assert.match(sql, /^--[^\n]*\nbegin;/u);
  assert.doesNotMatch(sql, /select plan\(|select ok\(|select is\(|rollback;/u);
  assert.match(sql, /private\.submit_from_triage/u);
  assert.match(sql, /private\.settle_submission_delivery/u);
  assert.match(sql, /'instantly', 'workspace', 'aabbccdd'/u);
  assert.match(sql, /CAABBCCDD/u);
  assert.doesNotMatch(sql, /1700000000/u);
  assert.notEqual(sql, pendingFixtureSql(source, "aabbccde"));
  assert.doesNotMatch(sql, /17300000|C0SYNCH01|delivery-cpl-|slack-delivery/u);
  assert.throws(() => pendingFixtureSql(source, "not-an-id"));
  assert.throws(() => pendingFixtureSql("begin;", "aabbccdd"));
});
