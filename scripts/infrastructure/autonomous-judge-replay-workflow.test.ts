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

const replayWorkflow = read("autonomous-judge-replay-production.yml");
const chatRolloutWorkflow = read("chat-rollout-production.yml");

function stepBlock(source: string, name: string, nextName: string): string {
  const start = source.indexOf(`      - name: ${name}`);
  const end = source.indexOf(`      - name: ${nextName}`, start);
  assert.notEqual(start, -1, `missing step: ${name}`);
  assert.notEqual(end, -1, `missing next step: ${nextName}`);
  return source.slice(start, end);
}

test("the replay workflow is a protected production dispatch with a closed action list", () => {
  assert.match(replayWorkflow, /on:\n {2}workflow_dispatch:/u);
  assert.doesNotMatch(
    replayWorkflow,
    /\n {2}(push|pull_request|schedule|workflow_call):/u,
  );
  assert.match(replayWorkflow, /permissions:\n {2}contents: read\n/u);
  assert.match(replayWorkflow, /environment: production/u);
  assert.match(
    replayWorkflow,
    /group: production-autonomous-judge-replay\n\s+cancel-in-progress: false/u,
  );
  assert.match(
    replayWorkflow,
    /type: choice\n\s+options:\n\s+- estimate\n\s+- request\n\s+- report\n/u,
  );
  assert.match(replayWorkflow, /PROVENA_GITHUB_ENVIRONMENT: production/u);
  assert.match(
    replayWorkflow,
    /confirm_production_project_ref:\n\s+description: [^\n]+\n\s+required: true\n\s+type: string/u,
  );
  assert.deepEqual(
    [...replayWorkflow.matchAll(/^ {6}([a-z_]+):\n {8}description:/gmu)].map(
      (match) => match[1],
    ),
    ["action", "request_json", "confirm_production_project_ref"],
  );
});

test("the production guard is the chat rollout guard, word for word", () => {
  const replayGuard = stepBlock(
    replayWorkflow,
    "Authorize the exact production target",
    "Set up Node.js",
  );
  const chatGuard = stepBlock(
    chatRolloutWorkflow,
    "Authorize the exact production target",
    "Set up Node.js",
  );
  assert.equal(replayGuard, chatGuard);
  assert.match(
    replayGuard,
    /test "\$\{GITHUB_REF\}" = "refs\/heads\/production-release"/u,
  );
  assert.doesNotMatch(replayWorkflow, /GITHUB_REF.*refs\/heads\/main/u);
  assert.match(
    replayGuard,
    /test "\$\(git rev-parse HEAD\)" = "\$\{GITHUB_SHA\}"/u,
  );
  assert.match(
    replayGuard,
    /test "\$\{GITHUB_REPOSITORY\}" = "provena-eng\/provena-os"/u,
  );
  assert.match(
    replayGuard,
    /test "\$\{CONFIRM_PRODUCTION_PROJECT_REF\}" = "\$\{PRODUCTION_SUPABASE_PROJECT_REF\}"/u,
  );
  assert.match(replayGuard, /test "\$\{SUPABASE_REGION\}" = "us-east-1"/u);
  const setup = (source: string) =>
    stepBlock(source, "Set up Node.js", "Run the chosen");
  assert.equal(
    setup(replayWorkflow.replace("replay action", "chat rollout action")),
    setup(chatRolloutWorkflow),
    "the runner, Node and pnpm steps are the chat rollout's",
  );
});

test("every input crosses only the environment, never a script, and only the database secret is read", () => {
  const scripts = [
    ...replayWorkflow.matchAll(/ {8}run: \|\n((?: {10}.*\n|\n)+)/gu),
  ].map((match) => match[1] ?? "");
  assert.equal(scripts.length, 3);
  for (const script of scripts) assert.doesNotMatch(script, /\$\{\{/u);
  assert.deepEqual(
    [...replayWorkflow.matchAll(/\$\{\{ inputs\.([a-z_]+) \}\}/gu)].map(
      (match) => match[1],
    ),
    ["confirm_production_project_ref", "action", "request_json"],
  );
  for (const line of replayWorkflow
    .split("\n")
    .filter((candidate) => candidate.includes("${{ inputs."))) {
    assert.match(line, /^ {10}[A-Z_]+: \$\{\{ inputs\.[a-z_]+ \}\}$/u);
  }
  assert.deepEqual(
    [...replayWorkflow.matchAll(/\$\{\{ secrets\.([A-Z_]+) \}\}/gu)].map(
      (match) => match[1],
    ),
    ["DIRECT_URL"],
  );
  assert.doesNotMatch(
    replayWorkflow,
    /CRUSTDATA_API_KEY|OPENAI_API_KEY|EXA_API_KEY|INSTANTLY_API_KEY|SLACK|upload-artifact|CHAT_PILOT/u,
    "a replay is queued from here and run by the worker, which holds the provider key",
  );
});

test("the chosen action runs the operator command with the request in a file, never in argv", () => {
  const start = replayWorkflow.indexOf("- name: Run the chosen replay action");
  const marker = "        run: |\n";
  const script = replayWorkflow
    .slice(replayWorkflow.indexOf(marker, start) + marker.length)
    .replace(/^ {10}/gmu, "");
  const root = mkdtempSync(path.join(tmpdir(), "provena-replay-workflow-"));
  const temporary = path.join(root, "tmp");
  mkdirSync(temporary);
  const callsFile = path.join(root, "calls.bin");
  const requestCopy = path.join(root, "request-copy.txt");
  const requestPathFile = path.join(root, "request-path.txt");
  // The stub records each word of its command line and, for the word after --request-file, copies
  // the file's content and remembers its path, because the workflow removes the file afterwards.
  writeFileSync(
    path.join(root, "pnpm"),
    [
      "#!/bin/sh",
      'previous=""',
      'for word in "$@"; do',
      '  printf "%s\\0" "$word" >> "$CALLS_FILE"',
      '  if [ "$previous" = "--request-file" ]; then',
      '    cat "$word" > "$REQUEST_COPY"',
      '    printf "%s" "$word" > "$REQUEST_PATH"',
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
    request: string,
  ): {
    calls: string[][];
    requestFile: string | null;
    requestText: string | null;
    status: number | null;
  } {
    for (const file of [callsFile, requestCopy, requestPathFile]) {
      rmSync(file, { force: true });
    }
    writeFileSync(callsFile, "");
    const result = spawnSync("bash", ["-eu", "-c", script], {
      cwd: root,
      encoding: "utf8",
      env: {
        CALLS_FILE: callsFile,
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        REPLAY_ACTION: action,
        REPLAY_REQUEST_JSON: request,
        REQUEST_COPY: requestCopy,
        REQUEST_PATH: requestPathFile,
        TMPDIR: temporary,
      },
    });
    return {
      calls: readFileSync(callsFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").filter((word) => word !== "")),
      requestFile: existsSync(requestPathFile)
        ? readFileSync(requestPathFile, "utf8")
        : null,
      requestText: existsSync(requestCopy)
        ? readFileSync(requestCopy, "utf8")
        : null,
      status: result.status,
    };
  }
  try {
    const request = JSON.stringify({
      actorAuthUserId: "00000000-0000-4000-8000-000000662002",
      actorMemberId: "00000000-0000-4000-8000-000000662001",
      correlationId: "00000000-0000-4000-8000-000000662006",
      costCapMicroUsd: 2_000_000,
      idempotencyKey: "00000000-0000-4000-8000-000000662005",
      maxDecisions: 100,
      promptVersionId: "00000000-0000-4000-8000-000000662003",
      roleId: null,
    });
    for (const action of ["estimate", "request", "report"]) {
      const result = run(action, request);
      assert.equal(result.status, 0, action);
      assert.ok(result.requestFile);
      assert.deepEqual(result.calls, [
        [
          "--silent",
          "ai:judge-replay",
          action,
          "--environment",
          "production",
          "--request-file",
          result.requestFile,
        ],
      ]);
      assert.equal(
        result.requestText,
        request,
        "the file holds the request exactly",
      );
      assert.equal(
        result.calls.flat().some((word) => word.includes("costCapMicroUsd")),
        false,
        "no word of the command line holds the request",
      );
      assert.deepEqual(
        readdirSync(temporary),
        [],
        "the request file is removed",
      );
    }
    const hostile = [
      '{"a":"$(touch pwned-request)"}',
      '{"a":"`touch pwned-tick`; touch pwned-semicolon"}',
      '{"a":"\\"; touch pwned-quote; \\""}',
      "--request-file /etc/passwd --environment staging",
      "{}\n{}",
    ];
    for (const text of hostile) {
      const hostileRun = run("estimate", text);
      assert.equal(hostileRun.status, 0);
      assert.equal(hostileRun.requestText, text);
      assert.equal(hostileRun.calls[0]?.length, 7);
      assert.equal(
        hostileRun.calls.flat().includes(text),
        false,
        "the request is never a word of the command line",
      );
      assert.deepEqual(readdirSync(temporary), []);
    }
    for (const name of [
      "pwned-request",
      "pwned-tick",
      "pwned-semicolon",
      "pwned-quote",
    ]) {
      assert.equal(existsSync(path.join(root, name)), false, name);
    }
    for (const action of [
      "",
      "rollback",
      "ESTIMATE",
      "estimate request",
      "request;report",
    ]) {
      assert.deepEqual(
        run(action, request),
        { calls: [], requestFile: null, requestText: null, status: 1 },
        action,
      );
    }
    for (const text of ["", "x", "x".repeat(4097)]) {
      assert.deepEqual(
        run("request", text),
        { calls: [], requestFile: null, requestText: null, status: 1 },
        `a request of ${String(text.length)} characters is refused`,
      );
    }
    assert.equal(
      run("request", "x".repeat(4096)).status,
      0,
      "4096 characters is the bound",
    );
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

test("the replay workflow is never dispatched by anything else in the repository", () => {
  const workflowsDirectory = fileURLToPath(
    new URL("../../.github/workflows/", import.meta.url),
  );
  for (const name of readdirSync(workflowsDirectory)) {
    if (name === "autonomous-judge-replay-production.yml") continue;
    assert.doesNotMatch(
      readFileSync(path.join(workflowsDirectory, name), "utf8"),
      /autonomous-judge-replay-production|ai:judge-replay/u,
      name,
    );
  }
});
