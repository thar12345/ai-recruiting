import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
const database = readFileSync(
  join(root, ".github/workflows/database.yml"),
  "utf8",
);

function command(
  commandName: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
) {
  return spawnSync(commandName, args, { cwd, encoding: "utf8", env });
}

function git(cwd: string, ...args: string[]): string {
  const result = command("git", args, cwd);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("change classification selects prose only conservatively and recovery on backup changes", () => {
  const repo = mkdtempSync(join(tmpdir(), "provena-ci-classifier-"));
  try {
    const gitExecutable = command("bash", ["-c", "type -P git"], repo);
    assert.equal(gitExecutable.status, 0, gitExecutable.stderr);
    const gitDirectory = dirname(resolve(repo, gitExecutable.stdout.trim()));
    git(repo, "init", "-q");
    git(repo, "config", "user.name", "Synthetic CI");
    git(repo, "config", "user.email", "synthetic@example.invalid");
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "docs", "guide.md"), "original\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "base");
    const base = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "docs", "guide.md"), "changed\n");
    git(repo, "commit", "-qam", "docs");
    const docsHead = git(repo, "rev-parse", "HEAD");
    mkdirSync(join(repo, "scripts", "backup"), { recursive: true });
    writeFileSync(
      join(repo, "scripts", "backup", "restore.ts"),
      "export {};\n",
    );
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "backup");
    const backupHead = git(repo, "rev-parse", "HEAD");
    const classify = (
      event: "push" | "pull_request" | "workflow_dispatch",
      comparison: {
        CI_BASE_SHA?: string;
        CI_BEFORE_SHA?: string;
        CI_HEAD_SHA?: string;
      } = {},
    ) => {
      const result = command(
        "bash",
        [join(root, "scripts/ci-classify-changes.sh")],
        repo,
        {
          // Use the same Git as the fixture setup while isolating the CI inputs.
          PATH: [gitDirectory, "/usr/bin", "/bin"].join(delimiter),
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GITHUB_EVENT_NAME: event,
          ...comparison,
        },
      );
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    assert.match(
      classify("push", { CI_BEFORE_SHA: base, CI_HEAD_SHA: docsHead }),
      /run_code=false\nrun_recovery=false/u,
    );
    assert.match(
      classify("pull_request", { CI_BASE_SHA: base, CI_HEAD_SHA: docsHead }),
      /run_code=false\nrun_recovery=false/u,
    );
    assert.match(
      classify("push", { CI_BEFORE_SHA: docsHead, CI_HEAD_SHA: backupHead }),
      /run_code=true\nrun_recovery=true/u,
    );
    assert.match(
      classify("push", {
        CI_BEFORE_SHA: "0".repeat(40),
        CI_HEAD_SHA: docsHead,
      }),
      /run_code=true\nrun_recovery=true/u,
    );
    assert.match(
      classify("workflow_dispatch"),
      /run_code=true\nrun_recovery=true/u,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Verify requires every selected result and the independent Database workflow", () => {
  assert.match(ci, /on:\n  pull_request:\n  workflow_dispatch:\n  push:/u);
  assert.match(
    database,
    /on:\n  pull_request:\n  workflow_dispatch:\n  push:/u,
  );
  assert.match(ci, /name: Verify/u);
  assert.match(ci, /scripts\/ci-wait-database[.]sh/u);
  assert.match(database, /name: Database result/u);
  const match = ci.match(
    /- name: Require every selected CI lane[\s\S]*?        run: \|\n([\s\S]*?)\n      - uses: actions\/checkout/u,
  );
  assert.ok(match);
  const source = (match[1] ?? "")
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n");
  const basic = {
    CHANGE_RESULT: "success",
    RUN_CODE: "true",
    SECRET_RESULT: "success",
    STATIC_RESULT: "success",
    WEB_RESULT: "success",
    OTHER_RESULT: "success",
    BUILD_RESULT: "success",
    BROWSER_RESULT: "success",
    GATES_RESULT: "success",
    DOCS_RESULT: "skipped",
  };
  const run = (overrides: Record<string, string>) =>
    command("bash", ["-c", `set -euo pipefail\n${source}`], root, {
      ...basic,
      ...overrides,
    }).status;
  assert.equal(run({}), 0);
  for (const key of [
    "SECRET_RESULT",
    "STATIC_RESULT",
    "WEB_RESULT",
    "OTHER_RESULT",
    "BUILD_RESULT",
    "BROWSER_RESULT",
    "GATES_RESULT",
  ] as const) {
    assert.notEqual(run({ [key]: "failure" }), 0, key);
    assert.notEqual(run({ [key]: "cancelled" }), 0, key);
  }
  assert.equal(
    run({
      RUN_CODE: "false",
      STATIC_RESULT: "skipped",
      WEB_RESULT: "skipped",
      OTHER_RESULT: "skipped",
      BUILD_RESULT: "skipped",
      BROWSER_RESULT: "skipped",
      GATES_RESULT: "skipped",
      DOCS_RESULT: "success",
    }),
    0,
  );
  assert.notEqual(run({ RUN_CODE: "unknown" }), 0);
  assert.notEqual(run({ RUN_CODE: "false" }), 0);
  assert.match(ci, /--filter '!@provena\/web' --filter '!provena-os'/u);
});

test("Database workflow rejects failed, cancelled and unexpectedly skipped selected jobs", () => {
  const match = database.match(
    /- name: Require selected database lanes[\s\S]*?        run: \|\n([\s\S]*)$/u,
  );
  assert.ok(match);
  const source = (match[1] ?? "")
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n");
  const basic = {
    CHANGE_RESULT: "success",
    RUN_CODE: "true",
    RUN_RECOVERY: "false",
    CORE_RESULT: "success",
    RECOVERY_RESULT: "skipped",
  };
  const run = (overrides: Record<string, string>) =>
    command("bash", ["-c", `set -euo pipefail\n${source}`], root, {
      ...basic,
      ...overrides,
    }).status;
  assert.equal(run({}), 0);
  assert.notEqual(run({ CORE_RESULT: "failure" }), 0);
  assert.notEqual(run({ CORE_RESULT: "cancelled" }), 0);
  assert.notEqual(run({ CORE_RESULT: "skipped" }), 0);
  assert.equal(run({ RUN_CODE: "false", CORE_RESULT: "skipped" }), 0);
  assert.equal(run({ RUN_RECOVERY: "true", RECOVERY_RESULT: "success" }), 0);
  assert.notEqual(run({ RUN_RECOVERY: "true", RECOVERY_RESULT: "failure" }), 0);
  assert.notEqual(run({ RUN_RECOVERY: "true", RECOVERY_RESULT: "skipped" }), 0);
});

test("Database result waiter rejects wrong identity and terminal outcomes", () => {
  const bin = mkdtempSync(join(tmpdir(), "provena-ci-gh-"));
  try {
    writeFileSync(
      join(bin, "gh"),
      "#!/bin/sh\nprintf '%s' \"$CI_RUN_JSON\"\n",
      { mode: 0o755 },
    );
    const sha = "a".repeat(40);
    const selected = (
      conclusion: string,
      status = "completed",
      extra = {},
    ) => ({
      id: 2,
      head_sha: sha,
      event: "pull_request",
      pull_requests: [{ number: 42 }],
      status,
      conclusion,
      created_at: "2026-09-25T01:00:00Z",
      ...extra,
    });
    const run = (runs: unknown[]) =>
      command("bash", [join(root, "scripts/ci-wait-database.sh")], root, {
        PATH: `${bin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        GITHUB_TOKEN: "synthetic",
        GITHUB_REPOSITORY: "example/provena",
        GITHUB_EVENT_NAME: "pull_request",
        CI_REQUIRED_SHA: sha,
        CI_PR_NUMBER: "42",
        CI_WAIT_ATTEMPTS: "1",
        CI_RUN_JSON: JSON.stringify({ workflow_runs: runs }),
      }).status;
    assert.equal(run([selected("success")]), 0);
    for (const conclusion of ["failure", "cancelled", "skipped", "timed_out"]) {
      assert.notEqual(run([selected(conclusion)]), 0, conclusion);
    }
    assert.notEqual(
      run([selected("success", "completed", { head_sha: "b".repeat(40) })]),
      0,
    );
    assert.notEqual(
      run([selected("success", "completed", { event: "push" })]),
      0,
    );
    assert.notEqual(
      run([
        selected("success", "completed", { pull_requests: [{ number: 99 }] }),
      ]),
      0,
    );
    assert.notEqual(
      run([
        selected("success", "completed", {
          id: 1,
          created_at: "2026-09-25T00:00:00Z",
        }),
        selected("failure"),
      ]),
      0,
    );
    assert.notEqual(run([selected("success", "in_progress")]), 0);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("an empty browser smoke selection fails before executing tests", () => {
  const bin = mkdtempSync(join(tmpdir(), "provena-ci-pnpm-"));
  try {
    writeFileSync(
      join(bin, "pnpm"),
      "#!/bin/sh\nprintf 'Total: 0 tests in 0 files\\n'\n",
      { mode: 0o755 },
    );
    const result = command(
      "bash",
      [join(root, "scripts/ci-browser-smoke.sh"), "production"],
      root,
      {
        PATH: `${bin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Empty smoke selection/u);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("production smoke selects both narrow-screen client mailbox journeys", () => {
  const smoke = readFileSync(join(root, "scripts/ci-browser-smoke.sh"), "utf8");
  const mailboxSelections = smoke
    .split("\n")
    .filter((line) => line.includes("e2e/client-mailbox.spec.ts"));
  assert.deepEqual(mailboxSelections, [
    "    run_selected playwright.config.ts e2e/client-mailbox.spec.ts 'connects a company inbox without starting outreach at 320px$|reuses, transfers and disconnects a company inbox at 320px$' 'Client mailbox connection and reuse'",
  ]);
  assert.ok(
    smoke.indexOf(mailboxSelections[0]!) < smoke.indexOf("  gates)"),
    "the public connection journey belongs to production smoke",
  );
});
