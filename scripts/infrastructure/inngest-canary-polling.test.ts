import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runId = "01M1TESTCANARYRUN0000000000";
const workflows = {
  production: readFileSync(
    fileURLToPath(
      new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
    ),
    "utf8",
  ),
  staging: readFileSync(
    fileURLToPath(
      new URL("../../.github/workflows/deploy-staging.yml", import.meta.url),
    ),
    "utf8",
  ),
};

function pollingLoop(workflow: string, runFileMarker: string): string {
  const start = workflow.indexOf(runFileMarker);
  assert.notEqual(start, -1, `missing polling marker: ${runFileMarker}`);
  const endMarker = 'test "${completed}" = true';
  const end = workflow.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing polling terminator: ${runFileMarker}`);

  const source = workflow.slice(start, end + endMarker.length);
  const indentation = source.match(/^\s*/u)?.[0].length ?? 0;
  return source
    .split("\n")
    .map((line) => line.slice(Math.min(indentation, line.length)))
    .join("\n");
}

const loops = [
  {
    name: "staging release",
    source: pollingLoop(
      workflows.staging,
      'run_file="${RUNNER_TEMP}/staging-inngest-canary-run.json"',
    ),
  },
  {
    name: "production release",
    source: pollingLoop(
      workflows.production,
      'run_file="${RUNNER_TEMP}/production-inngest-canary-run.json"',
    ),
  },
  {
    name: "production recovery",
    source: pollingLoop(
      workflows.production,
      'run_file="${RUNNER_TEMP}/production-inngest-recovery-canary-run.json"',
    ),
  },
] as const;

function runResponse({
  appId = "provena-workflows",
  functionId = "infrastructure-canary",
  id = runId,
  output,
  status = "COMPLETED",
  withOutput = true,
}: {
  appId?: string;
  functionId?: string;
  id?: string;
  output?: unknown;
  status?: string;
  withOutput?: boolean;
} = {}): string {
  const data: Record<string, unknown> = {
    app: { id: appId },
    function: { id: functionId },
    id,
    status,
  };
  if (withOutput) {
    data.output = output;
  }
  return JSON.stringify({ data });
}

const mockCurl = `#!/usr/bin/env bash
set -euo pipefail
output_file=""
while ((\$#)); do
  if [[ "\$1" == "--output" ]]; then
    output_file="\$2"
    shift 2
  else
    shift
  fi
done
test -n "\${output_file}"
counter_file="\${MOCK_STATE_DIR}/poll-count"
poll_count=0
if [[ -f "\${counter_file}" ]]; then
  poll_count="\$(<"\${counter_file}")"
fi
poll_count=\$((poll_count + 1))
printf '%s' "\${poll_count}" > "\${counter_file}"
response="\${MOCK_RESPONSE_FIRST}"
if [[ "\${poll_count}" -gt 1 && -n "\${MOCK_RESPONSE_LATER:-}" ]]; then
  response="\${MOCK_RESPONSE_LATER}"
fi
printf '%s' "\${response}" > "\${output_file}"
printf '200'
`;

function executePollingLoop(
  source: string,
  firstResponse: string,
  laterResponse?: string,
): {
  polls: number;
  sleptSeconds: number;
  status: number | null;
  stderr: string;
} {
  const testDirectory = mkdtempSync(join(tmpdir(), "provena-canary-polling-"));
  try {
    const binaryDirectory = join(testDirectory, "bin");
    mkdirSync(binaryDirectory);
    writeFileSync(join(binaryDirectory, "curl"), mockCurl, { mode: 0o700 });
    writeFileSync(
      join(binaryDirectory, "sleep"),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$1" >> "${MOCK_STATE_DIR}/sleeps"\n',
      {
        mode: 0o700,
      },
    );

    const result = spawnSync(
      "bash",
      ["-e", "-c", `run_id="${runId}"\n${source}`],
      {
        encoding: "utf8",
        env: {
          INNGEST_API_KEY: "synthetic-api-key",
          INNGEST_ENVIRONMENT: "test",
          MOCK_RESPONSE_FIRST: firstResponse,
          MOCK_RESPONSE_LATER: laterResponse ?? "",
          MOCK_STATE_DIR: testDirectory,
          PATH: `${binaryDirectory}:/usr/bin:/bin`,
          RUNNER_TEMP: testDirectory,
        },
      },
    );
    assert.equal(result.error, undefined);
    const pollCount = Number.parseInt(
      readFileSync(join(testDirectory, "poll-count"), "utf8"),
      10,
    );
    assert.ok(Number.isSafeInteger(pollCount));
    const sleepsFile = join(testDirectory, "sleeps");
    const sleptSeconds = existsSync(sleepsFile)
      ? readFileSync(sleepsFile, "utf8")
          .trim()
          .split("\n")
          .reduce((total, seconds) => total + Number(seconds), 0)
      : 0;
    return {
      polls: pollCount,
      sleptSeconds,
      status: result.status,
      stderr: result.stderr,
    };
  } finally {
    rmSync(testDirectory, { force: true, recursive: true });
  }
}

for (const loop of loops) {
  test(`${loop.name} accepts only the exact completed output`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ output: { status: "ok" } }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.polls, 1);
  });

  test(`${loop.name} retries completed null output`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ output: null }),
      runResponse({ output: { status: "ok" } }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.polls, 2);
  });

  test(`${loop.name} retries completed missing output`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ withOutput: false }),
      runResponse({ output: { status: "ok" } }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.polls, 2);
  });

  test(`${loop.name} rejects a present wrong output immediately`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ output: { status: "wrong" } }),
    );
    assert.notEqual(result.status, 0);
    assert.equal(result.polls, 1);
  });

  test(`${loop.name} rejects a mismatched identity immediately`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ id: "01M1WRONGCANARYRUN000000000" }),
    );
    assert.notEqual(result.status, 0);
    assert.equal(result.polls, 1);
  });

  test(`${loop.name} rejects a terminal failure immediately`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ status: "FAILED", withOutput: false }),
    );
    assert.notEqual(result.status, 0);
    assert.equal(result.polls, 1);
  });

  test(`${loop.name} fails after the bounded missing-output poll`, () => {
    const result = executePollingLoop(
      loop.source,
      runResponse({ output: null }),
    );
    assert.notEqual(result.status, 0);
    assert.equal(result.polls, 30);
    // Inngest's run lookup has trailed a sub-second canary by over 78 s.
    assert.equal(result.sleptSeconds, 290);
  });
}
