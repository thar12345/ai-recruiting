import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

function harness(t: TestContext) {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-cloud-scripts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const scripts = path.join(directory, "scripts/codex");
  cpSync(fileURLToPath(new URL("./", import.meta.url)), scripts, {
    recursive: true,
    filter: (file) => !file.endsWith(".test.ts"),
  });
  const bin = path.join(directory, "bin");
  mkdirSync(bin);
  mkdirSync(path.join(directory, "apps/web"), { recursive: true });
  mkdirSync(path.join(directory, "apps/workflows"), { recursive: true });
  writeFileSync(path.join(directory, ".node-version"), "24.19.0\n");
  const executable = (name: string, body: string) =>
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o700,
    });
  executable("node", "echo v24.19.0");
  executable(
    "corepack",
    'printf "corepack %s\\n" "$*" >> "$PROVENA_TEST_TRACE"',
  );
  executable(
    "docker",
    `
if [ -n "$DOCKER_HOST$DOCKER_CONTEXT$DOCKER_CONFIG$DOCKER_API_VERSION$DOCKER_TLS" ]; then exit 7; fi
echo 29.7.2
`,
  );
  executable("timeout", 'shift; exec "$@"');
  executable(
    "pnpm",
    `
printf 'pnpm %s|%s|%s|%s|%s|%s|%s|%s|%s\\n' "$*" "$OPENAI_API_KEY" "$INSTANTLY_API_KEY" "$INSTANTLY_PROVIDER_EXECUTION_ENABLED" "$A4_STRATEGY_GENERATION_AI_ENABLED" "$A4_STRATEGY_AGENT_AI_ENABLED" "$A5_CANDIDATE_SCORING_AI_ENABLED" "$A5_STRATEGY_EXPANSION_AI_ENABLED" "$A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED" >> "$PROVENA_TEST_TRACE"
if [ "$*" = 'install --frozen-lockfile' ] && [ -f install-fails ]; then exit 9; fi
if [ "$*" = 'local:setup' ]; then touch .env.local apps/web/.env.local apps/workflows/.env.local; fi
if [ "$*" = 'local:health' ] && [ -f health-fails ]; then exit 8; fi
`,
  );
  const trace = path.join(directory, "calls");
  const run = (script: "setup" | "maintenance", args: readonly string[] = []) =>
    spawnSync("bash", [path.join(scripts, `${script}.sh`), ...args], {
      cwd: directory,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        PROVENA_TEST_TRACE: trace,
        OPENAI_API_KEY: "synthetic-do-not-use",
        INSTANTLY_API_KEY: "synthetic-do-not-use",
        INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
        A4_STRATEGY_GENERATION_AI_ENABLED: "1",
        A4_STRATEGY_AGENT_AI_ENABLED: "1",
        A5_CANDIDATE_SCORING_AI_ENABLED: "1",
        A5_STRATEGY_EXPANSION_AI_ENABLED: "1",
        A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "1",
        DOCKER_HOST: "tcp://synthetic.invalid:2375",
        DOCKER_CONTEXT: "synthetic-remote",
        DOCKER_CONFIG: "/synthetic/untrusted",
        DOCKER_API_VERSION: "1.30",
        DOCKER_TLS: "1",
      },
    });
  return {
    directory,
    executable,
    run,
    calls: () => readFileSync(trace, "utf8"),
    file: (name: string) =>
      writeFileSync(path.join(directory, name), "synthetic\n"),
  };
}

test("cloud setup installs complete tools, provisions logins and disables provider credentials", (t) => {
  const fixture = harness(t);
  const result = fixture.run("setup");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fixture.calls().trim().split("\n"), [
    "corepack enable pnpm",
    "corepack install",
    "pnpm install --frozen-lockfile||||||||",
    "pnpm exec inngest version||||||||",
    "pnpm test:e2e:install||||||||",
    "pnpm local:setup||||||||",
    "pnpm local:health||||||||",
  ]);
});

test("maintenance preserves data and runs no reset after a healthy resume", (t) => {
  const fixture = harness(t);
  for (const file of [
    ".env.local",
    "apps/web/.env.local",
    "apps/workflows/.env.local",
  ])
    fixture.file(file);
  const result = fixture.run("maintenance");
  assert.equal(result.status, 0, result.stderr);
  assert.match(fixture.calls(), /pnpm supabase:start/u);
  assert.match(fixture.calls(), /pnpm local:health/u);
  assert.doesNotMatch(fixture.calls(), /local:setup|db:reset/u);
  assert.equal(
    readFileSync(path.join(fixture.directory, ".env.local"), "utf8"),
    "synthetic\n",
  );
});

test("maintenance refuses a stale database without destroying it", (t) => {
  const fixture = harness(t);
  fixture.file("health-fails");
  const result = fixture.run("maintenance");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Maintenance does not reset data/u);
  assert.doesNotMatch(fixture.calls(), /local:setup|db:reset/u);
});

test("maintenance reports missing generated configuration", (t) => {
  const fixture = harness(t);
  const result = fixture.run("maintenance");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /configuration is missing/u);
  assert.doesNotMatch(fixture.calls(), /local:setup|db:reset/u);
});

test("installation failure stops bootstrap instead of retrying with ignore-scripts", (t) => {
  const fixture = harness(t);
  fixture.file("install-fails");
  assert.equal(fixture.run("setup").status, 9);
  assert.doesNotMatch(fixture.calls(), /ignore-scripts|local:setup/u);
});

test("wrong Node versions and unexpected arguments fail before setup", (t) => {
  const fixture = harness(t);
  fixture.executable("node", "echo v22.22.1");
  const result = fixture.run("setup");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Node version to 24\.19\.0/u);
  assert.equal(fixture.run("maintenance", ["--reset"]).status, 1);
});
