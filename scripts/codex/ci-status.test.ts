import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const head = "a".repeat(40);
const script = fileURLToPath(new URL("./ci-status.sh", import.meta.url));
const run = (overrides: Record<string, unknown> = {}) => ({
  id: 10,
  head_sha: head,
  event: "pull_request",
  pull_requests: [{ number: 42 }],
  run_attempt: 1,
  status: "completed",
  conclusion: "success",
  html_url: "https://github.com/provena-eng/provena-os/actions/runs/10",
  ...overrides,
});

function harness(t: TestContext) {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-ci-status-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const write = (file: string, value: unknown) =>
    writeFileSync(path.join(directory, file), JSON.stringify(value));
  write("ci.json", { workflow_runs: [run()] });
  write("database.json", { workflow_runs: [run()] });
  writeFileSync(
    path.join(directory, "gh"),
    `#!/bin/sh
if [ -f unavailable ]; then exit 4; fi
case "$2" in
  repos/provena-eng/provena-os/pulls/42)
    if [ -f head-read ] && [ -f moved ]; then echo ${"b".repeat(40)}; else echo ${head}; fi
    touch head-read ;;
  repos/provena-eng/provena-os/actions/workflows/ci.yml/runs) cat ci.json ;;
  repos/provena-eng/provena-os/actions/workflows/database.yml/runs) cat database.json ;;
  *) exit 5 ;;
esac
`,
    { mode: 0o700 },
  );
  return {
    write,
    execute: () =>
      spawnSync("bash", [script, "42"], {
        cwd: directory,
        encoding: "utf8",
        timeout: 10_000,
        env: { PATH: `${directory}:/usr/bin:/bin` },
      }),
  };
}

test("both current PR workflows must succeed", (t) => {
  const fixture = harness(t);
  const result = fixture.execute();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout) as {
    head: string;
    workflows: { workflow: string }[];
  };
  assert.equal(report.head, head);
  assert.deepEqual(
    report.workflows.map((workflow) => workflow.workflow),
    ["ci.yml", "database.yml"],
  );
});

test("an older success cannot hide the latest failure or rerun", (t) => {
  const fixture = harness(t);
  fixture.write("ci.json", {
    workflow_runs: [run({ id: 11, conclusion: "failure" }), run()],
  });
  assert.equal(fixture.execute().status, 1);
  fixture.write("ci.json", {
    workflow_runs: [
      run({ id: 11, run_attempt: 2, status: "queued", conclusion: null }),
      run(),
    ],
  });
  assert.equal(fixture.execute().status, 2);
});

test("another head, PR or trigger cannot supply a missing database result", (t) => {
  const fixture = harness(t);
  fixture.write("database.json", {
    workflow_runs: [
      run({ head_sha: "b".repeat(40) }),
      run({ pull_requests: [{ number: 43 }] }),
      run({ event: "push" }),
    ],
  });
  const result = fixture.execute();
  assert.equal(result.status, 2);
  assert.match(result.stdout, /"missing"/u);
});

test("skipped or cancelled workflows are not reported as green", (t) => {
  const fixture = harness(t);
  for (const conclusion of ["skipped", "cancelled", "neutral", "timed_out"]) {
    fixture.write("database.json", { workflow_runs: [run({ conclusion })] });
    assert.equal(fixture.execute().status, 1);
  }
});

test("a PR changed during inspection must be checked again", (t) => {
  const fixture = harness(t);
  fixture.write("moved", true);
  const result = fixture.execute();
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /PR changed/u);
});

test("authentication and malformed API responses fail closed", (t) => {
  const fixture = harness(t);
  fixture.write("database.json", {});
  assert.equal(fixture.execute().status, 3);
  fixture.write("unavailable", true);
  assert.equal(fixture.execute().status, 3);
});
