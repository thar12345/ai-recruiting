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
const webPackageJson = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../apps/web/package.json", import.meta.url)),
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
      "test:autonomous-sourcing-review-decision-concurrency",
      "db:drift",
      "test:slack-decision-concurrency",
    ],
  );
  assert.deepEqual(steps.slice(steps.lastIndexOf("local:setup") + 1), [
    "test:linkedin-stage-preparation-foundation",
    "test:linkedin-reply-capture-concurrency-foundation",
    "test:linkedin-triage-reply-concurrency-foundation",
    "test:linkedin-delivery-concurrency-foundation",
    "test:linkedin-admission-concurrency-foundation",
    "test:linkedin-inbox-concurrency-foundation",
    "test:linkedin-delivery-ledger-concurrency-foundation",
    "test:linkedin-control-concurrency-foundation",
    "test:linkedin-remote-control-concurrency-foundation",
    "test:linkedin-sender-incident-concurrency-foundation",
    "test:talent-intelligence-spend-concurrency",
    "test:talent-intelligence-outcome-events-concurrency",
    "test:talent-pool-concurrency",
  ]);
  assert.doesNotMatch(
    databaseWorkflow.slice(0, databaseWorkflow.indexOf("  recovery:")),
    /backup:recovery:smoke|test:integration/u,
  );
});

test("the full regression retains recovery, integration and later concurrency in their safe order", () => {
  const foundation = regressionWorkflow.slice(
    0,
    regressionWorkflow.indexOf("\n  browser:"),
  );
  const full = scriptSteps(foundation);
  assert.deepEqual(localSteps("check:foundation"), ["check", ...full]);
  assert.deepEqual(
    full.slice(0, 41),
    scriptSteps(databaseWorkflow).slice(0, 41),
  );
  assert.deepEqual(full.slice(41), [
    "local:setup",
    "test:sending-observation-concurrency",
    "backup:recovery:smoke",
    "local:setup",
    "test:integration",
    "test:enrollment-control-concurrency",
    "test:triage-acceptance",
    "test:slack-decision-concurrency",
    "local:setup",
    "test:linkedin-stage-preparation-foundation",
    "test:linkedin-reply-capture-concurrency-foundation",
    "test:linkedin-triage-reply-concurrency-foundation",
    "test:linkedin-delivery-concurrency-foundation",
    "test:linkedin-admission-concurrency-foundation",
    "test:linkedin-inbox-concurrency-foundation",
    "test:linkedin-delivery-ledger-concurrency-foundation",
    "test:linkedin-control-concurrency-foundation",
    "test:linkedin-remote-control-concurrency-foundation",
    "test:linkedin-sender-incident-concurrency-foundation",
    "test:talent-intelligence-spend-concurrency",
    "test:talent-intelligence-outcome-events-concurrency",
    "test:talent-pool-concurrency",
  ]);
  assert.match(regressionWorkflow, /schedule:[\s\S]*workflow_dispatch:/u);
});

test("full browser regression splits production into two isolated shards and retains the gate lane", () => {
  const browser = regressionWorkflow.slice(
    regressionWorkflow.indexOf("  browser:"),
  );
  assert.match(browser, /runs-on: ubuntu-24\.04/u);
  assert.match(browser, /timeout-minutes: 75/u);
  assert.match(
    browser,
    /strategy:\n {6}fail-fast: false\n {6}max-parallel: 2\n {6}matrix:\n {8}include:/u,
  );
  const matrixEntries = [
    ...browser.matchAll(
      /^ {10}- lane: (production|gates)\n(?: {12}shard: "([12]\/2)"\n)? {12}artifact: ([a-z0-9-]+)$/gmu,
    ),
  ].map((match) => ({
    lane: match[1],
    shard: match[2] ?? null,
    artifact: match[3],
  }));
  assert.deepEqual(matrixEntries, [
    { lane: "production", shard: "1/2", artifact: "production-1-of-2" },
    { lane: "production", shard: "2/2", artifact: "production-2-of-2" },
    { lane: "gates", shard: null, artifact: "gates" },
  ]);
  assert.equal(new Set(matrixEntries.map((entry) => entry.artifact)).size, 3);
  assert.match(
    browser,
    /- run: pnpm local:setup\n {6}- run: pnpm test:e2e:install/u,
  );
  assert.match(
    browser,
    /- name: Run full production browser shard\n {8}if: matrix\.lane == 'production'\n {8}run: pnpm test:e2e:ci:production --shard=\$\{\{ matrix\.shard \}\}/u,
  );
  assert.match(
    browser,
    /- name: Run full gate browser matrix\n {8}if: matrix\.lane == 'gates'\n {8}run: pnpm test:e2e:ci:gates/u,
  );
  assert.match(
    browser,
    /if: always\(\)[\s\S]*name: regression-browser-\$\{\{ matrix\.artifact \}\}-\$\{\{ github\.run_attempt \}\}/u,
  );
});

test("browser CI groups partition all eight configurations and the sequential entry builds once", () => {
  const expectedGroups = {
    production: ["playwright.config.ts"],
    gates: [
      "playwright.publish.config.ts",
      "playwright.sending-release.config.ts",
      "playwright.slack.config.ts",
      "playwright.triage.config.ts",
      "playwright.triage-reply-gate-off.config.ts",
      "playwright.linkedin-tasks.config.ts",
      "playwright.dev.config.ts",
    ],
  };
  const configurations: string[] = [];
  for (const [lane, expected] of Object.entries(expectedGroups)) {
    const script = `test:e2e:ci:${lane}`;
    const commands = (webPackageJson.scripts[script] ?? "").split(" && ");
    assert.deepEqual(
      commands,
      expected.map((config) => `playwright test --config=${config}`),
    );
    configurations.push(
      ...commands.map((command) =>
        command.replace("playwright test --config=", ""),
      ),
    );
    assert.equal(
      packageJson.scripts[script],
      `tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty && pnpm build:test && pnpm --filter @provena/web ${script}`,
    );
  }
  assert.equal(configurations.length, 8);
  assert.equal(new Set(configurations).size, 8);
  assert.equal(
    packageJson.scripts["test:e2e:ci"],
    "tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty && pnpm --filter @provena/web test:e2e:ci",
  );
  assert.equal(
    webPackageJson.scripts["test:e2e:ci"],
    "pnpm --workspace-root run build:test && pnpm test:e2e:ci:production && pnpm test:e2e:ci:gates",
  );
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

test("LinkedIn stage SQL interoperability uses public exports under the server condition and explicit disposable target", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-stage-preparation-foundation"],
    "node --conditions=react-server --import tsx scripts/local/verify-linkedin-stage-preparation.ts --database-port=54322 --confirm-disposable-local",
  );
  const source = readFileSync(
    new URL("../local/verify-linkedin-stage-preparation.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /from "@provena\/database"/u);
  assert.match(source, /from "@provena\/application"/u);
  assert.match(source, /from "@provena\/testkit"/u);
  assert.doesNotMatch(source, /@provena\/integrations|HEYREACH_API_KEY/u);
  assert.ok(
    source.indexOf("await requireEmptyLocalMembers()") <
      source.indexOf("await owner.connect()"),
  );
  assert.ok(
    source.indexOf("await verifyLocalSupabaseTopology(") <
      source.indexOf("await owner.connect()"),
  );
  assert.match(source, /process\.argv\[2\] !== "--database-port=54322"/u);
  assert.match(source, /process\.argv\[3\] !== "--confirm-disposable-local"/u);
});

test("LinkedIn inbox contention requires explicit disposable admission", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-inbox-concurrency-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-linkedin-inbox-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("LinkedIn delivery ledger races require an explicit disposable target", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-delivery-ledger-concurrency-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-linkedin-delivery-ledger-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("LinkedIn control races require explicit disposable admission", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-control-concurrency-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-linkedin-control-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("LinkedIn remote control races require explicit disposable admission", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-remote-control-concurrency-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-linkedin-remote-control-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});

test("LinkedIn sender incident races require explicit disposable admission", () => {
  assert.equal(
    packageJson.scripts["test:linkedin-sender-incident-concurrency-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-linkedin-sender-incident-concurrency.ts --database-port=54322 --confirm-disposable-local",
  );
});
