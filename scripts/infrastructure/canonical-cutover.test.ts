import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

function runStep(source: string, name: string): string {
  const start = source.indexOf(`      - name: ${name}\n`);
  assert.notEqual(start, -1);
  const end = source.indexOf("      - name:", start + 10);
  const step = source.slice(start, end === -1 ? undefined : end);
  const script = step.slice(step.indexOf("        run: |\n") + 15);
  return script
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
}

function fixture(script: string, staleForever = false) {
  const root = mkdtempSync(path.join(tmpdir(), "provena-cutover-test-"));
  try {
    const ready = {
      status: "ready",
      schemaRevision: "20261014222656",
      minimumRuntimeSchemaRevision: "20261014222656",
      runtimeMinimumSchemaRevision: "20261014222656",
      runtimeMaximumSchemaRevision: "20261014222656",
      contactEnrichmentEnabled: false,
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: true,
      slackClientApprovalEnabled: true,
      snd06InactiveCampaignEnabled: true,
    };
    writeFileSync(path.join(root, "ready.json"), JSON.stringify(ready));
    writeFileSync(
      path.join(root, "stale.json"),
      JSON.stringify({
        ...ready,
        runtimeMaximumSchemaRevision: "20261012220000",
      }),
    );
    writeFileSync(
      path.join(root, "deployment.json"),
      JSON.stringify({
        id: "dpl_candidate",
        name: "provena-workflows-production",
        url: "candidate.vercel.app",
        readyState: "READY",
        target: "production",
      }),
    );
    const commands = {
      pnpm: `#!/usr/bin/env bash\nif [[ "$*" == *" inspect "* ]]; then cat "$PROBE_FIXTURE/deployment.json"; else printf 'synthetic-signature'; fi\n`,
      timeout: '#!/usr/bin/env bash\nshift\nexec "$@"\n',
      sleep: "#!/usr/bin/env bash\nexit 0\n",
      curl: `#!/usr/bin/env bash
set -euo pipefail
output=''
url=''
while (($#)); do
  if [[ "$1" == '--output' ]]; then output="$2"; shift 2
  elif [[ "$1" == https://* ]]; then url="$1"; shift
  else shift; fi
done
case "$url" in
  */api/health) printf '{"status":"ok"}' > "$output" ;;
  */api/ready)
    count=0
    if [[ -f "$PROBE_FIXTURE/count" ]]; then count="$(cat "$PROBE_FIXTURE/count")"; fi
    printf '%s' "$((count + 1))" > "$PROBE_FIXTURE/count"
    if [[ "$count" == 0 || "$STALE_FOREVER" == 1 ]]; then cat "$PROBE_FIXTURE/stale.json" > "$output"
    else cat "$PROBE_FIXTURE/ready.json" > "$output"; fi ;;
  */api/inngest) printf '{"authentication_succeeded":true,"function_count":102,"has_event_key":true,"has_signing_key":true,"mode":"cloud"}' > "$output" ;;
  *) exit 89 ;;
esac
printf '200'
`,
    };
    for (const [name, content] of Object.entries(commands)) {
      const destination = path.join(root, name);
      writeFileSync(destination, content);
      chmodSync(destination, 0o700);
    }
    const result = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        PROBE_FIXTURE: root,
        STALE_FOREVER: staleForever ? "1" : "0",
        RUNNER_TEMP: root,
        GITHUB_OUTPUT: path.join(root, "outputs"),
        VERCEL_CLI_VERSION: "synthetic",
        VERCEL_TOKEN: "synthetic",
        VERCEL_WORKFLOWS_ORIGIN: "https://canonical.vercel.app",
        CANDIDATE_DEPLOYMENT_ID: "dpl_candidate",
        CANDIDATE_DEPLOYMENT_URL: "https://candidate.vercel.app",
        HEALTHCHECK_TOKEN: "synthetic",
        INNGEST_SIGNING_KEY: "synthetic",
        TARGET_SCHEMA_HEAD: "20261014222656",
        TARGET_SCHEMA_MINIMUM_RUNTIME: "20261014222656",
        TARGET_RUNTIME_MAXIMUM: "20261014222656",
        TARGET_RUNTIME_MINIMUM: "20261014222656",
        EXPECTED_CONTACT_ENRICHMENT_ENABLED: "0",
        EXPECTED_TRIAGE_REPLY_DRILL_SEND_ID: "",
        EXPECTED_TRIAGE_REPLY_DRILL_EXPIRES_AT: "",
        EXPECTED_INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
        EXPECTED_SENDING_RELEASE_ENABLED: "1",
        EXPECTED_SLACK_CLIENT_APPROVAL_ENABLED: "1",
        EXPECTED_SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
      },
    });
    const attempts = Number(readFileSync(path.join(root, "count"), "utf8"));
    return { status: result.status, stderr: result.stderr, attempts };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const environment of ["staging", "production"]) {
  const workflow = readFileSync(
    fileURLToPath(
      new URL(
        `../../.github/workflows/deploy-${environment}.yml`,
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const script = runStep(
    workflow,
    `Check canonical ${environment} workflow`,
  ).replaceAll("provena-workflows-staging", "provena-workflows-production");
  test(`${environment} canonical probe waits for serving readiness after metadata promotion`, () => {
    const result = fixture(script);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.attempts, 2);
    assert.match(script, /canonical_probe_deadline=\$\(\(SECONDS \+ 60\)\)/u);
    assert.match(script, /--max-time "\$\{probe_timeout\}"/u);
  });
  test(`${environment} canonical probe refuses a permanently stale runtime`, () => {
    const result = fixture(script, true);
    assert.equal(result.status, 1);
    assert.equal(result.attempts, 12);
  });
}
