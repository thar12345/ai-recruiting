import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

function harness(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "provena-codex-install-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = path.join(root, "provena-os");
  cpSync(
    fileURLToPath(new URL("./", import.meta.url)),
    path.join(repository, "scripts/codex"),
    { recursive: true, filter: (file) => !file.endsWith(".test.ts") },
  );
  writeFileSync(path.join(repository, ".node-version"), "24.19.0\n");
  writeFileSync(
    path.join(repository, "package.json"),
    '{\n  "packageManager": "pnpm@11.24.0+sha512.synthetic",\n}\n',
  );
  const bin = path.join(root, "fakes");
  mkdirSync(bin);
  for (const tool of ["cat", "dirname", "mkdir", "sed"]) {
    const source = ["/usr/bin", "/bin"]
      .map((system) => path.join(system, tool))
      .find((candidate) => existsSync(candidate));
    assert.ok(source, `${tool} is required by the install script`);
    symlinkSync(source, path.join(bin, tool));
  }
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
    "pnpm",
    `if [ "$*" = --version ]; then echo "\${PROVENA_PNPM_VERSION:-11.24.0}"; exit 0; fi
printf 'pnpm %s|%s|%s|%s|%s\\n' "$*" "$OPENAI_API_KEY" "$EXA_API_KEY" "$INSTANTLY_PROVIDER_EXECUTION_ENABLED" "$PLAYWRIGHT_BROWSERS_PATH" >> "$PROVENA_TEST_TRACE"`,
  );
  const trace = path.join(root, "calls");
  const run = (
    env: Record<string, string> = {},
    args: readonly string[] = [],
  ) =>
    spawnSync(
      "/bin/bash",
      [path.join(repository, "scripts/codex/install.sh"), ...args],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
        env: {
          PATH: bin,
          PROVENA_TEST_TRACE: trace,
          OPENAI_API_KEY: "synthetic-do-not-use",
          EXA_API_KEY: "synthetic-do-not-use",
          INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
          ...env,
        },
      },
    );
  return {
    root,
    run,
    executable,
    calls: () => (existsSync(trace) ? readFileSync(trace, "utf8") : ""),
  };
}

test("installs pinned tooling beside the checkout, keeps provider credentials and turns real sends off", (t) => {
  const fixture = harness(t);
  const result = fixture.run();
  assert.equal(result.status, 0, result.stderr);
  const tools = path.join(fixture.root, ".provena-tools");
  assert.deepEqual(fixture.calls().trim().split("\n"), [
    `corepack enable --install-directory ${tools}/bin pnpm`,
    "corepack install",
    `pnpm install --frozen-lockfile|synthetic-do-not-use|synthetic-do-not-use||${tools}/playwright`,
    `pnpm db:generate|synthetic-do-not-use|synthetic-do-not-use||${tools}/playwright`,
    `pnpm --filter @provena/web exec playwright install --no-shell chromium|synthetic-do-not-use|synthetic-do-not-use||${tools}/playwright`,
    `pnpm --filter @provena/web exec node --input-type=module -e import { chromium } from "@playwright/test"; const browser = await chromium.launch({ channel: "chromium", headless: true }); console.log("CHROMIUM_SMOKE_PASSED " + browser.version()); await browser.close();|synthetic-do-not-use|synthetic-do-not-use||${tools}/playwright`,
  ]);
  const environment = readFileSync(path.join(tools, "env.sh"), "utf8");
  for (const line of [
    `export PATH=${tools}/bin:"$PATH"`,
    `export PLAYWRIGHT_BROWSERS_PATH=${tools}/playwright`,
    "export INSTANTLY_PROVIDER_EXECUTION_ENABLED=",
    "export TRIAGE_REPLY_SEND_ENABLED=",
    "export SLACK_CLIENT_APPROVAL_ENABLED=",
    "export HEYREACH_MANUAL_REPLY_ENABLED=",
    "export HEYREACH_DELIVERY_ENABLED=",
    'export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}"',
  ])
    assert.ok(environment.split("\n").includes(line), line);
  // Credentials come from the environment's variables, never overwritten here.
  assert.doesNotMatch(environment, /(?:_API_KEY|_TOKEN|_SECRET)=/u);
});

test("a wrong Node version fails before anything is installed", (t) => {
  const fixture = harness(t);
  fixture.executable("node", "echo v22.22.1");
  const result = fixture.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Node version to 24\.19\.0/u);
  assert.equal(fixture.calls(), "");
});

test("a pnpm that does not match packageManager fails before installing", (t) => {
  const fixture = harness(t);
  const result = fixture.run({ PROVENA_PNPM_VERSION: "10.0.0" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match package\.json packageManager/u);
  assert.doesNotMatch(fixture.calls(), /pnpm install/u);
});

test("unexpected arguments are refused", (t) => {
  const fixture = harness(t);
  assert.equal(fixture.run({}, ["--reset"]).status, 1);
  assert.equal(fixture.calls(), "");
});
