import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("./verify-production-maintenance-source.sh", import.meta.url),
);
const sha = "a".repeat(40);
const runs = ["CI", "Database"].map((name) => ({
  name,
  head_sha: sha,
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success",
  created_at: "2026-10-20T00:00:00Z",
  run_attempt: 1,
}));

test("maintenance source admission rejects mismatched source, branch, project workflow and failed checks", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-maintenance-source-"));
  try {
    writeFileSync(
      path.join(root, "git"),
      '#!/bin/bash\nset -eu\nif [[ "$*" = "rev-parse HEAD" ]]; then printf "%s" "$TEST_HEAD"; else exit 90; fi\n',
      { mode: 0o700 },
    );
    writeFileSync(
      path.join(root, "gh"),
      `#!/bin/bash
set -eu
case "$2" in
  */git/ref/heads/main) printf '%s' "$TEST_MAIN" ;;
  */git/ref/heads/release-candidate/*) printf '%s' "$TEST_BRANCH" ;;
  */actions/runs\\?*) printf '%s' "$TEST_RUNS" ;;
  *) exit 90 ;;
esac
`,
      { mode: 0o700 },
    );
    const execute = (patch: Record<string, string> = {}) =>
      spawnSync("bash", [script], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: `${root}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
          GITHUB_EVENT_NAME: "workflow_dispatch",
          GITHUB_REPOSITORY: "provena-eng/provena-os",
          GITHUB_SHA: sha,
          GITHUB_REF: `refs/heads/release-candidate/${sha}`,
          SOURCE_PROFILE: "outreach",
          TEST_HEAD: sha,
          TEST_MAIN: sha,
          TEST_BRANCH: sha,
          TEST_RUNS: JSON.stringify({ workflow_runs: runs }),
          ...patch,
        },
      });
    const valid = execute();
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(valid.stdout, "");
    assert.equal(execute({ SOURCE_PROFILE: "weekly_sending" }).status, 0);
    assert.equal(execute({ SOURCE_PROFILE: "blank_subjects" }).status, 0);
    assert.equal(execute({ SOURCE_PROFILE: "company_brain" }).status, 0);
    assert.equal(execute({ SOURCE_PROFILE: "chat_sourcing_exa" }).status, 0);
    assert.equal(
      execute({ SOURCE_PROFILE: "client_mailbox_production" }).status,
      0,
    );
    assert.equal(execute({ SOURCE_PROFILE: "linkedin" }).status, 0);
    assert.notEqual(
      execute({ SOURCE_PROFILE: "client_mailbox_staging" }).status,
      0,
    );
    for (const patch of [
      { GITHUB_REF: "refs/heads/main" },
      { GITHUB_REF: `refs/heads/release-candidate/${"b".repeat(40)}` },
      { GITHUB_SHA: "main" },
      { GITHUB_EVENT_NAME: "push" },
      { GITHUB_REPOSITORY: "other/repository" },
      { SOURCE_PROFILE: "review" },
      { TEST_HEAD: "b".repeat(40) },
      { TEST_MAIN: "b".repeat(40) },
      { TEST_BRANCH: "b".repeat(40) },
      { TEST_RUNS: JSON.stringify({ workflow_runs: [runs[0]] }) },
      {
        TEST_RUNS: JSON.stringify({
          workflow_runs: runs.map((run) => ({
            ...run,
            head_branch: "feature",
          })),
        }),
      },
      {
        TEST_RUNS: JSON.stringify({
          workflow_runs: runs.map((run) => ({ ...run, conclusion: "skipped" })),
        }),
      },
      {
        TEST_RUNS: JSON.stringify({
          workflow_runs: [
            ...runs,
            { ...runs[1], run_attempt: 2, conclusion: "failure" },
          ],
        }),
      },
    ])
      assert.notEqual(execute(patch).status, 0, JSON.stringify(patch));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("production preparation, snapshot and explicit bridge retain source and release-lane checks", () => {
  for (const file of [
    "prepare-production-sourcing-maintenance.yml",
    "backup-production-sourcing-maintenance.yml",
  ]) {
    const source = readFileSync(
      new URL(`../../.github/workflows/${file}`, import.meta.url),
      "utf8",
    );
    assert.match(
      source,
      /WORKERS_DRAINED.*[\s\S]*test "\$\{WORKERS_DRAINED\}" = "true"/u,
    );
    assert.match(source, /SOURCE_PROFILE: \$\{\{ inputs.source_profile \}\}/u);
    assert.match(
      source,
      /bash scripts\/infrastructure\/verify-production-maintenance-source.sh/u,
    );
    assert.match(source, /release-batches-cli.ts manual/u);
  }
  const deploy = readFileSync(
    new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    deploy,
    /test -z "\$\{RELEASE_BATCH\}"[\s\S]*SOURCE_PROFILE="\$\{REVIEWED_SOURCE_PROFILE\}" bash scripts\/infrastructure\/verify-production-maintenance-source.sh/u,
  );
  assert.match(deploy, /\.head_sha == \$sha and \.head_branch == \$branch/u);
  assert.match(deploy, /--arg branch "\$\{GITHUB_REF#refs\/heads\/\}"/u);
  assert.match(deploy, /SOURCING_MAINTENANCE_RESTORE_EVIDENCE/u);
});

test("gate restoration requires prior successful production for the exact candidate and excludes bridge mode", () => {
  const deploy = readFileSync(
    new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
    "utf8",
  );
  const modeStart = deploy.indexOf(
    'case "${LINKEDIN_PRODUCTION_BRIDGE}:${RESTORE_OUTREACH_GATES}"',
  );
  assert.ok(modeStart > 0);
  const mode = deploy.slice(modeStart, deploy.indexOf("esac", modeStart) + 4);
  for (const [bridge, restore, expected] of [
    ["true", "false", 0],
    ["false", "true", 0],
    ["true", "true", 1],
    ["false", "false", 1],
    ["", "true", 1],
    ["false", "invalid", 1],
  ] as const) {
    const result = spawnSync("bash", ["-eu", "-c", mode], {
      env: {
        LINKEDIN_PRODUCTION_BRIDGE: bridge,
        RESTORE_OUTREACH_GATES: restore,
      },
      encoding: "utf8",
    });
    assert.equal(result.status, expected, result.stderr);
  }
  const proofStart = deploy.indexOf(
    'if [[ "${RESTORE_OUTREACH_GATES}" == "true" ]]',
  );
  assert.ok(proofStart > 0);
  const proof = deploy.slice(
    proofStart,
    deploy.indexOf("            fi", proofStart),
  );
  assert.match(proof, /actions\/workflows\/deploy-production.yml\/runs/u);
  const query = proof.slice(
    proof.indexOf("'\n") + 2,
    proof.lastIndexOf("' > /dev/null"),
  );
  const prior = {
    name: "Deploy production",
    head_sha: sha,
    head_branch: `release-candidate/${sha}`,
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
  };
  const accepts = (workflowRuns: unknown[]) =>
    spawnSync(
      "jq",
      [
        "--exit-status",
        "--arg",
        "sha",
        sha,
        "--arg",
        "branch",
        prior.head_branch,
        query,
      ],
      {
        input: JSON.stringify({ workflow_runs: workflowRuns }),
        encoding: "utf8",
      },
    );
  assert.equal(accepts([prior]).status, 0);
  assert.notEqual(accepts([]).status, 0);
  for (const patch of [
    { head_sha: "b".repeat(40) },
    { head_branch: "main" },
    { name: "Deploy staging" },
    { event: "push" },
    { status: "in_progress" },
    { conclusion: "failure" },
    { conclusion: "skipped" },
  ])
    assert.notEqual(accepts([{ ...prior, ...patch }]).status, 0);
  assert.match(
    deploy,
    /sourcing_contract_bridge="\$\{LINKEDIN_PRODUCTION_BRIDGE\}"/u,
  );
});

test("weekly sending preparation and snapshot workflows expose the exact new source profile", () => {
  for (const name of [
    "prepare-staging-maintenance",
    "backup-staging-maintenance",
    "prepare-production-sourcing-maintenance",
    "backup-production-sourcing-maintenance",
  ]) {
    const source = readFileSync(
      new URL(`../../.github/workflows/${name}.yml`, import.meta.url),
      "utf8",
    );
    assert.match(source, /- weekly_sending/u);
    assert.match(source, /- blank_subjects/u);
    assert.match(source, /- company_brain/u);
    assert.match(source, /- chat_sourcing_exa/u);
    assert.match(source, /WORKERS_DRAINED/u);
    assert.match(source, /release-batches-cli.ts manual/u);
    assert.doesNotMatch(source, /db:hosted:provision/u);
  }
});
