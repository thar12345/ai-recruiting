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
    15,
    "fifteen contenders are each proven blocked",
  );
  // PRO-663. The learning kind: the same fixed learning prompt row is only read, no lock is taken on the
  // Role's learnings pointer by the replay (a Member's edit completes within five seconds beside the
  // open begin and complete doors), and nothing of a learning's text is read.
  assert.match(
    source,
    /const learningPromptId = "a9000000-0000-4000-8000-000000000001";/u,
  );
  assert.equal(
    (source.match(/await completesWithin\(/gu) ?? []).length,
    2,
    "a Member's edit is proven unblocked beside the begin door and the complete door",
  );
  assert.equal(
    (
      source.match(
        /nothing blocks the (begin|complete) door's transaction/gu,
      ) ?? []
    ).length,
    2,
  );
  // PRO-794. The fit kind: the fit judge's seeded prompt row is only read, and a fit replay is held to
  // the same one active key as the others.
  assert.match(
    source,
    /const fitPromptId = "ad000000-0000-4000-8000-000000000001";/u,
  );
  assert.match(source, /autonomous_sourcing\.fit_judge_replay/u);
  assert.doesNotMatch(source, /learnings_json\s*(::text)?\s*like/iu);
  assert.doesNotMatch(source, /for update.*autonomous_sourcing_learnings\b/isu);
});
