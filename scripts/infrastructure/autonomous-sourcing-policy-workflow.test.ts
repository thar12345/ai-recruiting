import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
  const temporary = path.join(root, "tmp");
  mkdirSync(temporary);
  const callsFile = path.join(root, "calls.bin");
  const reasonCopy = path.join(root, "reason-copy.txt");
  const reasonPathFile = path.join(root, "reason-path.txt");
  // The stub records each word of its command line and, for the word after --reason-file, copies
  // the file's content and remembers its path, because the workflow removes the file afterwards.
  writeFileSync(
    path.join(root, "pnpm"),
    [
      "#!/bin/sh",
      'previous=""',
      'for word in "$@"; do',
      '  printf "%s\\0" "$word" >> "$CALLS_FILE"',
      '  if [ "$previous" = "--reason-file" ]; then',
      '    cat "$word" > "$REASON_COPY"',
      '    printf "%s" "$word" > "$REASON_PATH"',
      "  fi",
      '  previous="$word"',
      "done",
      'printf "\\n" >> "$CALLS_FILE"',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  function run(
    action: string,
    inputs: Readonly<Record<string, string>> = {},
  ): {
    calls: string[][];
    reasonFile: string | null;
    reasonText: string | null;
    status: number | null;
  } {
    for (const file of [callsFile, reasonCopy, reasonPathFile])
      rmSync(file, { force: true });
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
        REASON_COPY: reasonCopy,
        REASON_PATH: reasonPathFile,
        TMPDIR: temporary,
      },
    });
    return {
      calls: readFileSync(callsFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").filter((word) => word !== "")),
      reasonFile: existsSync(reasonPathFile)
        ? readFileSync(reasonPathFile, "utf8")
        : null,
      reasonText: existsSync(reasonCopy)
        ? readFileSync(reasonCopy, "utf8")
        : null,
      status: result.status,
    };
  }
  try {
    assert.deepEqual(run("show"), {
      calls: [
        [
          "--silent",
          "autonomous-sourcing:policy",
          "show",
          "--environment",
          "production",
        ],
      ],
      reasonFile: null,
      reasonText: null,
      status: 0,
    });
    const actor = "00000000-0000-4000-8000-000000659002";
    const reason = "Lower the profiles kept per company.";
    const normal = run("set", {
      actor,
      changes: '{"profiles_per_company":20}',
      reason,
      version: "3",
    });
    assert.equal(normal.status, 0);
    assert.ok(normal.reasonFile);
    assert.deepEqual(normal.calls, [
      [
        "--silent",
        "autonomous-sourcing:policy",
        "set",
        "--environment",
        "production",
        "--expected-version",
        "3",
        "--actor-member-id",
        actor,
        "--reason-file",
        normal.reasonFile,
        "--changes",
        '{"profiles_per_company":20}',
      ],
    ]);
    assert.equal(
      normal.reasonText,
      reason,
      "the file holds the reason exactly",
    );
    assert.equal(
      normal.calls.flat().some((word) => word.includes(reason)),
      false,
      "no word of the command line holds the reason",
    );
    assert.deepEqual(readdirSync(temporary), [], "the reason file is removed");
    const hostile = [
      "$(touch pwned-reason) `touch pwned-tick` ; touch pwned-semicolon",
      '"; touch pwned-quote; "',
      "--changes {} --environment staging",
      "two\nlines and a trailing space ",
      "-n",
      "%s %d\\n",
    ];
    for (const hostileReason of hostile) {
      const hostileRun = run("set", {
        actor,
        changes: '{"a":"$(touch pwned-changes)"}',
        reason: hostileReason,
        version: "3",
      });
      assert.equal(hostileRun.status, 0);
      assert.equal(hostileRun.reasonText, hostileReason);
      assert.deepEqual(hostileRun.calls[0]?.slice(-3), [
        hostileRun.reasonFile,
        "--changes",
        '{"a":"$(touch pwned-changes)"}',
      ]);
      assert.equal(hostileRun.calls[0]?.length, 13);
      assert.equal(
        hostileRun.calls.flat().includes(hostileReason),
        false,
        "the reason is never a word of the command line",
      );
      assert.deepEqual(readdirSync(temporary), []);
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
      assert.deepEqual(
        run(action),
        { calls: [], reasonFile: null, reasonText: null, status: 1 },
        action,
      );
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

test("no line of the workflow puts the reason in a command line, and pnpm is silent", () => {
  assert.doesNotMatch(policyWorkflow, /--reason(?!-file)/u);
  const reasonUses = policyWorkflow
    .split("\n")
    .filter((line) => line.includes("POLICY_REASON"));
  assert.deepEqual(
    reasonUses.map((line) => line.trim()),
    [
      "POLICY_REASON: ${{ inputs.reason }}",
      'printf \'%s\' "${POLICY_REASON}" > "${reason_file}"',
    ],
  );
  const pnpmLines = policyWorkflow
    .split("\n")
    .filter((line) => /\bpnpm\b.*autonomous-sourcing:policy/u.test(line));
  assert.equal(pnpmLines.length, 2);
  for (const line of pnpmLines) assert.match(line, /pnpm --silent /u);
  assert.match(policyWorkflow, /trap 'rm -f "\$\{reason_file\}"' EXIT/u);
});
