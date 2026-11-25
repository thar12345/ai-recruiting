import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseAutonomousSourcingJudgeReplayConcurrencyArguments } from "./verify-autonomous-sourcing-judge-replay-concurrency.js";

test("the judge replay race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingJudgeReplayConcurrencyArguments([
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
      parseAutonomousSourcingJudgeReplayConcurrencyArguments(args),
      false,
    );
});

test("the judge replay lane never writes a prompt row, calls a provider or leaves a replay active", () => {
  const source = readFileSync(
    new URL(
      "./verify-autonomous-sourcing-judge-replay-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /(insert into|update|delete from)\s+app\.ai_prompt_versions/iu,
  );
  assert.doesNotMatch(source, /OPENAI|EXA_API_KEY|CRUSTDATA|fetch\(|inngest/iu);
  assert.match(
    source,
    /await count\(owner, activeCount\),\s*0,\s*"every replay the lane made is ended"/u,
  );
  assert.match(
    source,
    /const judgePromptId = "a7000000-0000-4000-8000-000000000001";/u,
  );
  // Every contended step is proven with pg_blocking_pids.
  assert.equal(
    (source.match(/await blocked\(owner,/gu) ?? []).length,
    5,
    "five contenders are each proven blocked",
  );
});
