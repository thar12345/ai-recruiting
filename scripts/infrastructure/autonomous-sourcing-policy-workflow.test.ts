import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

function read(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../../.github/workflows/${name}`, import.meta.url)),
    "utf8",
  );
}

const policyWorkflow = read("autonomous-sourcing-policy-production.yml");
const chatRolloutWorkflow = read("chat-rollout-production.yml");

function stepBlock(source: string, name: string, nextName: string): string {
  const start = source.indexOf(`      - name: ${name}`);
  const end = source.indexOf(`      - name: ${nextName}`, start);
  assert.notEqual(start, -1, `missing step: ${name}`);
  assert.notEqual(end, -1, `missing next step: ${nextName}`);
  return source.slice(start, end);
}

test("the policy workflow is a protected production dispatch with a closed action list", () => {
  assert.match(policyWorkflow, /on:\n {2}workflow_dispatch:/u);
  assert.doesNotMatch(
    policyWorkflow,
    /\n {2}(push|pull_request|schedule|workflow_call):/u,
  );
  assert.match(policyWorkflow, /permissions:\n {2}contents: read\n/u);
  assert.match(policyWorkflow, /environment: production/u);
  assert.match(
    policyWorkflow,
    /group: production-autonomous-sourcing-policy\n\s+cancel-in-progress: false/u,
  );
  assert.match(
    policyWorkflow,
    /type: choice\n\s+options:\n\s+- show\n\s+- set\n/u,
  );
  assert.match(policyWorkflow, /PROVENA_GITHUB_ENVIRONMENT: production/u);
  assert.match(
    policyWorkflow,
    /confirm_production_project_ref:\n\s+description: [^\n]+\n\s+required: true\n\s+type: string/u,
  );
  assert.deepEqual(
    [...policyWorkflow.matchAll(/^ {6}([a-z_]+):\n {8}description:/gmu)].map(
      (match) => match[1],
    ),
    [
      "action",
      "expected_version",
      "actor_member_id",
      "changes_json",
      "reason",
      "confirm_production_project_ref",
    ],
  );
});

test("the production guard is the chat rollout guard, word for word", () => {
  const policyGuard = stepBlock(
    policyWorkflow,
    "Authorize the exact production target",
    "Set up Node.js",
  );
  const chatGuard = stepBlock(
    chatRolloutWorkflow,
    "Authorize the exact production target",
    "Set up Node.js",
  );
  assert.equal(policyGuard, chatGuard);
  assert.match(
    policyGuard,
    /test "\$\{GITHUB_REF\}" = "refs\/heads\/production-release"/u,
  );
  assert.doesNotMatch(policyWorkflow, /GITHUB_REF.*refs\/heads\/main/u);
  assert.match(
    policyGuard,
    /test "\$\(git rev-parse HEAD\)" = "\$\{GITHUB_SHA\}"/u,
  );
  assert.match(
    policyGuard,
    /test "\$\{GITHUB_REPOSITORY\}" = "provena-eng\/provena-os"/u,
  );
  assert.match(
    policyGuard,
    /test "\$\{CONFIRM_PRODUCTION_PROJECT_REF\}" = "\$\{PRODUCTION_SUPABASE_PROJECT_REF\}"/u,
  );
  assert.match(policyGuard, /test "\$\{SUPABASE_REGION\}" = "us-east-1"/u);
  const setup = (source: string) =>
    stepBlock(source, "Set up Node.js", "Run the chosen");
  assert.equal(
    setup(policyWorkflow.replace("policy action", "chat rollout action")),
    setup(chatRolloutWorkflow),
    "the runner, Node and pnpm steps are the chat rollout's",
  );
});

test("every input crosses only the environment, never a script, and only the database secret is read", () => {
  const scripts = [
    ...policyWorkflow.matchAll(/ {8}run: \|\n((?: {10}.*\n|\n)+)/gu),
  ].map((match) => match[1] ?? "");
  assert.equal(scripts.length, 3);
  for (const script of scripts) assert.doesNotMatch(script, /\$\{\{/u);
  assert.deepEqual(
    [...policyWorkflow.matchAll(/\$\{\{ inputs\.([a-z_]+) \}\}/gu)].map(
      (match) => match[1],
    ),
    [
      "confirm_production_project_ref",
      "action",
      "actor_member_id",
      "changes_json",
      "expected_version",
      "reason",
    ],
  );
  for (const line of policyWorkflow
    .split("\n")
    .filter((candidate) => candidate.includes("${{ inputs."))) {
    assert.match(line, /^ {10}[A-Z_]+: \$\{\{ inputs\.[a-z_]+ \}\}$/u);
  }
  assert.deepEqual(
    [...policyWorkflow.matchAll(/\$\{\{ secrets\.([A-Z_]+) \}\}/gu)].map(
      (match) => match[1],
    ),
    ["DIRECT_URL"],
  );
  assert.doesNotMatch(
    policyWorkflow,
    /CRUSTDATA_API_KEY|OPENAI_API_KEY|EXA_API_KEY|INSTANTLY_API_KEY|SLACK|upload-artifact|CHAT_PILOT/u,
  );
});

test("the chosen action runs the operator command with each input as one argument", () => {
  const start = policyWorkflow.indexOf("- name: Run the chosen policy action");
  const marker = "        run: |\n";
  const script = policyWorkflow
    .slice(policyWorkflow.indexOf(marker, start) + marker.length)
    .replace(/^ {10}/gmu, "");
  const root = mkdtempSync(path.join(tmpdir(), "provena-policy-workflow-"));
  const callsFile = path.join(root, "calls.bin");
  writeFileSync(
    path.join(root, "pnpm"),
    '#!/bin/sh\nfor word in "$@"; do printf "%s\\0" "$word" >> "$CALLS_FILE"; done\nprintf "\\n" >> "$CALLS_FILE"\n',
    { mode: 0o755 },
  );
  function run(
    action: string,
    inputs: Readonly<Record<string, string>> = {},
  ): { calls: string[][]; status: number | null } {
    writeFileSync(callsFile, "");
    const result = spawnSync("bash", ["-eu", "-c", script], {
      cwd: root,
      encoding: "utf8",
      env: {
        CALLS_FILE: callsFile,
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        POLICY_ACTION: action,
        POLICY_ACTOR_MEMBER_ID: inputs.actor ?? "",
        POLICY_CHANGES_JSON: inputs.changes ?? "",
        POLICY_EXPECTED_VERSION: inputs.version ?? "",
        POLICY_REASON: inputs.reason ?? "",
      },
    });
    return {
      calls: readFileSync(callsFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").filter((word) => word !== "")),
      status: result.status,
    };
  }
  try {
    assert.deepEqual(run("show"), {
      calls: [
        ["autonomous-sourcing:policy", "show", "--environment", "production"],
      ],
      status: 0,
    });
    const actor = "00000000-0000-4000-8000-000000659002";
    assert.deepEqual(
      run("set", {
        actor,
        changes: '{"profiles_per_company":20}',
        reason: "Lower the profiles kept per company.",
        version: "3",
      }),
      {
        calls: [
          [
            "autonomous-sourcing:policy",
            "set",
            "--environment",
            "production",
            "--expected-version",
            "3",
            "--actor-member-id",
            actor,
            "--reason",
            "Lower the profiles kept per company.",
            "--changes",
            '{"profiles_per_company":20}',
          ],
        ],
        status: 0,
      },
    );
    const hostile = [
      "$(touch pwned-reason) `touch pwned-tick` ; touch pwned-semicolon",
      '"; touch pwned-quote; "',
      "--changes {} --environment staging",
    ];
    for (const reason of hostile) {
      const hostileRun = run("set", {
        actor,
        changes: '{"a":"$(touch pwned-changes)"}',
        reason,
        version: "3",
      });
      assert.equal(hostileRun.status, 0);
      assert.deepEqual(hostileRun.calls[0]?.slice(-4), [
        "--reason",
        reason,
        "--changes",
        '{"a":"$(touch pwned-changes)"}',
      ]);
      assert.equal(hostileRun.calls[0]?.length, 12);
    }
    for (const name of [
      "pwned-reason",
      "pwned-tick",
      "pwned-semicolon",
      "pwned-quote",
      "pwned-changes",
    ]) {
      assert.equal(existsSync(path.join(root, name)), false, name);
    }
    for (const action of ["", "rollback", "SHOW", "show set", "set;show"]) {
      assert.deepEqual(run(action), { calls: [], status: 1 }, action);
    }
    assert.equal(
      spawnSync("bash", ["-eu", "-c", script], {
        cwd: root,
        encoding: "utf8",
        env: { PATH: `${root}:/usr/bin:/bin` },
      }).status,
      1,
      "an unset action fails closed",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
