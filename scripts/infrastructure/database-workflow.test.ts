import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

function workflow(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../../.github/workflows/${name}`, import.meta.url)),
    "utf8",
  );
}

const databaseWorkflow = workflow("database.yml");
const regressionWorkflow = workflow("regression.yml");
const packageJson = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../package.json", import.meta.url)),
    "utf8",
  ),
) as { readonly scripts: Readonly<Record<string, string>> };

function scriptSteps(source: string): readonly string[] {
  return [...source.matchAll(/^ {8}run: pnpm ([a-z][^\r\n]+)$/gmu)]
    .map((match) => match[1] ?? "")
    .filter((script) => !script.startsWith("install "));
}

function localSteps(script: string): readonly string[] {
  return (packageJson.scripts[script] ?? "").split(" && ").map((command) => {
    const match = /^pnpm ([a-z][a-z:-]*(?: --[a-z-]+)*)$/u.exec(command);
    assert.ok(match, `unexpected ${script} command: ${command}`);
    return match[1] ?? "";
  });
}

test("the fast Database workflow and local core script run the same stateful sequence", () => {
  assert.deepEqual(
    localSteps("check:database:core"),
    scriptSteps(databaseWorkflow),
  );
  const steps = scriptSteps(databaseWorkflow);
  assert.equal(steps[0], "local:setup");
  assert.deepEqual(
    steps
      .flatMap((step, index) =>
        step === "local:setup" ? [steps[index - 1]] : [],
      )
      .slice(1),
    [
      "test:candidate-review-concurrency --confirm-disposable-local",
      "db:drift",
    ],
  );
  assert.equal(steps.at(-1), "test:slack-decision-concurrency");
  assert.doesNotMatch(
    databaseWorkflow.slice(0, databaseWorkflow.indexOf("  recovery:")),
    /backup:recovery:smoke|test:integration/u,
  );
});

test("the full regression retains recovery, integration and later concurrency in their safe order", () => {
  const full = scriptSteps(regressionWorkflow);
  assert.deepEqual(localSteps("check:foundation"), ["check", ...full]);
  assert.deepEqual(
    full.slice(0, 14),
    scriptSteps(databaseWorkflow).slice(0, 14),
  );
  assert.deepEqual(full.slice(14), [
    "local:setup",
    "test:sending-observation-concurrency",
    "backup:recovery:smoke",
    "local:setup",
    "test:integration",
    "test:enrollment-control-concurrency",
    "test:triage-acceptance",
    "test:slack-decision-concurrency",
  ]);
  assert.match(regressionWorkflow, /schedule:[\s\S]*workflow_dispatch:/u);
  assert.match(regressionWorkflow, /pnpm test:e2e:ci/u);
});

test("the checked enrollment-control lane executes reply, Triage and reply-send concurrency", () => {
  assert.equal(
    packageJson.scripts["test:enrollment-control-concurrency"],
    "tsx scripts/local/verify-enrollment-control-concurrency.ts --database-port=54322 && tsx scripts/local/verify-reply-handoff-concurrency.ts --database-port=54322 --confirm-disposable-local && tsx scripts/local/verify-triage-decision-concurrency.ts --database-port=54322 --confirm-disposable-local && tsx scripts/local/verify-triage-reply-send-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("the Triage acceptance lane remains in full regression", () => {
  assert.equal(
    packageJson.scripts["test:triage-acceptance"],
    "tsx scripts/local/verify-triage-acceptance.ts --database-port=54322 --confirm-disposable-local",
  );
});
