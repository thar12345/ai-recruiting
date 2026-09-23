import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const databaseWorkflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/database.yml", import.meta.url),
  ),
  "utf8",
);
const packageJson = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../package.json", import.meta.url)),
    "utf8",
  ),
) as { readonly scripts: Readonly<Record<string, string>> };

/** Every single-command root script step, in workflow order. */
function workflowScriptSteps(): readonly string[] {
  return [...databaseWorkflow.matchAll(/^ {8}run: pnpm ([a-z][^\r\n]+)$/gmu)]
    .map((match) => match[1] ?? "")
    .filter((script) => !script.startsWith("install "));
}

// Local runs repeat exactly what CI provisions, in CI's order, because the
// lanes leave state for one another: a concurrency suite leaves gate rows the
// sourcing browser journey refuses, the recovery drill clears the runtime
// logins, and the browser suite leaves rows the pgTAP suites read as
// unexpected. `pnpm check` is the only local addition, and it runs first so it
// can neither disturb nor be disturbed by that state.
test("check:foundation runs pnpm check, then the Database workflow's exact sequence", () => {
  const local = (packageJson.scripts["check:foundation"] ?? "")
    .split(" && ")
    .map((command) => {
      const match = /^pnpm ([a-z][a-z:-]*(?: --[a-z-]+)*)$/u.exec(command);
      assert.ok(match, `unexpected check:foundation command: ${command}`);
      return match[1];
    });
  assert.equal(local[0], "check");
  assert.deepEqual(local.slice(1), workflowScriptSteps());
});

test("the Database workflow re-provisions after drift, after the recovery drill and before integration", () => {
  const steps = workflowScriptSteps();
  assert.equal(steps[0], "local:setup");
  const setups = steps.flatMap((step, index) =>
    step === "local:setup" ? [index] : [],
  );
  assert.deepEqual(setups.map((index) => steps[index - 1]).slice(1), [
    "test:candidate-review-concurrency --confirm-disposable-local",
    "db:drift",
    "backup:recovery:smoke",
  ]);
  assert.equal(setups.length, 4);
  assert.equal(steps[(setups[3] ?? -2) + 1], "test:integration");
  assert.match(
    databaseWorkflow,
    /run: pnpm local:setup\s+- name: Install the acceptance browser\s+run: pnpm --filter @provena\/web exec playwright install --with-deps chromium\s+- name: Smoke-test the local workflow runtime\s+run: pnpm test:integration/u,
  );
});

test("the checked enrollment-control lane executes reply/Resume, Triage decision and reply-send concurrency too", () => {
  assert.equal(
    packageJson.scripts["test:enrollment-control-concurrency"],
    "tsx scripts/local/verify-enrollment-control-concurrency.ts --database-port=54322 && tsx scripts/local/verify-reply-handoff-concurrency.ts --database-port=54322 --confirm-disposable-local && tsx scripts/local/verify-triage-decision-concurrency.ts --database-port=54322 --confirm-disposable-local && tsx scripts/local/verify-triage-reply-send-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("the Triage acceptance lane runs the phase 1 and phase 2 stories against the local database", () => {
  assert.equal(
    packageJson.scripts["test:triage-acceptance"],
    "tsx scripts/local/verify-triage-acceptance.ts --database-port=54322 --confirm-disposable-local",
  );
});
