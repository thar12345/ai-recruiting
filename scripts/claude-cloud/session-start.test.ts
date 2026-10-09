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
  const directory = mkdtempSync(path.join(tmpdir(), "provena-claude-cloud-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const scripts = path.join(directory, "scripts/claude-cloud");
  cpSync(fileURLToPath(new URL("./", import.meta.url)), scripts, {
    recursive: true,
    filter: (file) => !file.endsWith(".test.ts"),
  });
  writeFileSync(path.join(directory, ".node-version"), "24.19.0\n");
  const bin = path.join(directory, "bin");
  mkdirSync(bin);
  // The PATH holds only fakes and these system tools: CI runners ship a real
  // dockerd in /usr/bin, which must never stand in for a missing fake.
  for (const tool of [
    "cat",
    "dirname",
    "mktemp",
    "nohup",
    "sleep",
    "touch",
    "uname",
  ]) {
    const source = ["/usr/bin", "/bin"]
      .map((system) => path.join(system, tool))
      .find((candidate) => existsSync(candidate));
    assert.ok(source, `${tool} is required by the hook`);
    symlinkSync(source, path.join(bin, tool));
  }
  const trace = path.join(directory, "calls");
  const daemonMarker = path.join(directory, "daemon-running");
  const executable = (name: string, body: string) =>
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o700,
    });
  // `docker info` answers only while the fake daemon marker exists.
  executable(
    "docker",
    `printf 'docker %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
[ -f "$PROVENA_DAEMON_MARKER" ] || exit 1
echo "Docker Engine 29.6.2 started."`,
  );
  executable(
    "dockerd",
    `printf 'dockerd %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
touch "$PROVENA_DAEMON_MARKER"
sleep 5`,
  );
  executable("timeout", 'shift; exec "$@"');
  const run = (env: Record<string, string>) =>
    spawnSync("/bin/bash", [path.join(scripts, "session-start.sh")], {
      cwd: directory,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        PATH: bin,
        PROVENA_TEST_TRACE: trace,
        PROVENA_DAEMON_MARKER: daemonMarker,
        ...env,
      },
    });
  return {
    directory,
    run,
    daemonMarker,
    calls: () => (existsSync(trace) ? readFileSync(trace, "utf8") : ""),
  };
}

test("a local session exits immediately without touching Docker", (t) => {
  const fixture = harness(t);
  const result = fixture.run({});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(fixture.calls(), "");
});

test("a cloud session with Docker already running starts nothing", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /already running/u);
  assert.doesNotMatch(fixture.calls(), /dockerd/u);
});

test("a cloud session starts Docker Engine on a local Unix socket and waits for it", (t) => {
  const fixture = harness(t);
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Docker Engine 29\.6\.2 started/u);
  assert.match(
    fixture.calls(),
    /dockerd --host=unix:\/\/\/var\/run\/docker\.sock --pidfile=\/var\/run\/docker\.pid/u,
  );
  assert.doesNotMatch(fixture.calls(), /tcp:/u);
});

test("a cloud session without dockerd reports the gap and still exits 0", (t) => {
  const fixture = harness(t);
  rmSync(path.join(fixture.directory, "bin/dockerd"));
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /not installed/u);
});

test("the pinned Node is exported only when installed and an env file is offered", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  const envFile = path.join(fixture.directory, "claude-env");
  writeFileSync(envFile, "");
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    CLAUDE_ENV_FILE: envFile,
  });
  assert.equal(result.status, 0, result.stderr);
  // The harness has no /opt/node-v24.19.0 install, so nothing is exported.
  assert.equal(readFileSync(envFile, "utf8"), "");
});
