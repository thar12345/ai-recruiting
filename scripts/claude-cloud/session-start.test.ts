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
  // A version no machine has under /opt: a real pinned install (as in a
  // Claude cloud session) would otherwise put real pnpm ahead of the fakes.
  writeFileSync(path.join(directory, ".node-version"), "0.0.0\n");
  const bin = path.join(directory, "bin");
  mkdirSync(bin);
  // The PATH holds only fakes and these system tools: CI runners ship a real
  // dockerd in /usr/bin, which must never stand in for a missing fake.
  for (const tool of [
    "cat",
    "dirname",
    "mktemp",
    "nohup",
    "rm",
    "sleep",
    "tar",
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
  const runDirectory = path.join(directory, "run");
  const containerdPidFile = path.join(
    runDirectory,
    "docker/containerd/containerd.pid",
  );
  mkdirSync(path.dirname(containerdPidFile), { recursive: true });
  // "PID name" lines; ps and pgrep answer from them as from the process table.
  const processes = path.join(directory, "processes");
  writeFileSync(processes, "");
  const executable = (name: string, body: string) =>
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o700,
    });
  // Like the real CLI, `docker info` prints its template with an empty version
  // and fails until the fake daemon marker exists.
  executable(
    "docker",
    `printf 'docker %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
[ -f "$PROVENA_DAEMON_MARKER" ] || { echo; exit 1; }
echo 29.6.2`,
  );
  // Like the real daemon, it refuses to start while containerd's PID file
  // remains, as it does when the recorded PID is alive.
  executable(
    "dockerd",
    `printf 'dockerd %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
[ ! -f "$PROVENA_DOCKER_RUN_DIRECTORY/docker/containerd/containerd.pid" ] || exit 1
sleep 1
touch "$PROVENA_DAEMON_MARKER"
sleep 5`,
  );
  executable("timeout", 'shift; exec "$@"');
  executable(
    "ps",
    `while read -r pid name; do [ "$pid" != "$4" ] || { echo "$name"; exit 0; }; done < "$PROVENA_PROCESSES"
exit 1`,
  );
  executable(
    "pgrep",
    `printf 'pgrep %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
while read -r pid name; do case "$name" in dockerd|containerd) exit 0;; esac; done < "$PROVENA_PROCESSES"
exit 1`,
  );
  // The fixture's Node is never installed, so the download is always
  // attempted; it fails here and the hook must carry on.
  executable(
    "curl",
    `printf 'curl %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
exit 22`,
  );
  executable(
    "corepack",
    `printf 'corepack %s\\n' "$*" >> "$PROVENA_TEST_TRACE"`,
  );
  executable(
    "pnpm",
    `printf 'pnpm %s|%s|%s|%s|%s\\n' "$*" "$OPENAI_API_KEY" "$CRUSTDATA_API_KEY" "$EXA_API_KEY" "$INSTANTLY_PROVIDER_EXECUTION_ENABLED" >> "$PROVENA_TEST_TRACE"
[ ! -f "$PROVENA_INSTALL_FAILS" ] || [ "$*" != 'install --frozen-lockfile' ]`,
  );
  const run = (env: Record<string, string>) =>
    spawnSync("/bin/bash", [path.join(scripts, "session-start.sh")], {
      cwd: directory,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        PATH: bin,
        PROVENA_TEST_TRACE: trace,
        PROVENA_DAEMON_MARKER: daemonMarker,
        PROVENA_DOCKER_RUN_DIRECTORY: runDirectory,
        PROVENA_PROCESSES: processes,
        PROVENA_INSTALL_FAILS: path.join(directory, "install-fails"),
        ...env,
      },
    });
  return {
    directory,
    executable,
    run,
    daemonMarker,
    runDirectory,
    containerdPidFile,
    processes,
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
  // The fake daemon answers a second late, so earlier empty probes must stay silent.
  assert.equal(result.stdout.match(/Docker Engine/gu)?.length, 1);
  assert.match(result.stdout, /Docker Engine 29\.6\.2 started/u);
  assert.ok(
    fixture
      .calls()
      .includes(
        `dockerd --host=unix:///var/run/docker.sock --pidfile=${fixture.runDirectory}/docker.pid`,
      ),
    fixture.calls(),
  );
  assert.doesNotMatch(fixture.calls(), /tcp:/u);
});

test("a resumed session removes PID files left by daemons that did not survive", (t) => {
  const fixture = harness(t);
  // After a resume the recorded PIDs belong to unrelated processes.
  writeFileSync(fixture.processes, "481 node\n1207 bash\n");
  writeFileSync(fixture.containerdPidFile, "481");
  const daemonPidFile = path.join(fixture.runDirectory, "docker.pid");
  writeFileSync(daemonPidFile, "1207\n");
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(fixture.containerdPidFile));
  assert.ok(!existsSync(daemonPidFile));
  assert.match(
    result.stdout,
    /Removed stale Docker PID file .*containerd\.pid/u,
  );
  assert.match(result.stdout, /Docker Engine 29\.6\.2 started/u);
});

test("PID files of a running daemon stay and a refused start is reported promptly", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.processes, "481 containerd\n");
  writeFileSync(fixture.containerdPidFile, "481\n");
  const started = Date.now();
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(fixture.containerdPidFile, "utf8"), "481\n");
  assert.doesNotMatch(result.stdout, /Removed stale/u);
  assert.match(result.stdout, /Docker Engine exited during startup/u);
  assert.ok(Date.now() - started < 10_000);
});

test("a cloud session without dockerd reports the gap and still exits 0", (t) => {
  const fixture = harness(t);
  rmSync(path.join(fixture.directory, "bin/dockerd"));
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /not installed/u);
});

test("a cloud session reinstalls from the repository, keeps provider credentials and turns real sends off", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    OPENAI_API_KEY: "synthetic-do-not-use",
    CRUSTDATA_API_KEY: "synthetic-do-not-use",
    EXA_API_KEY: "synthetic-do-not-use",
    INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dependencies match pnpm-lock\.yaml/u);
  assert.match(
    fixture.calls(),
    /curl .*https:\/\/nodejs\.org\/dist\/v0\.0\.0\/node-v0\.0\.0-linux-/u,
  );
  assert.match(result.stdout, /Node 0\.0\.0 could not be installed/u);
  const pnpmCalls = fixture
    .calls()
    .split("\n")
    .filter((line) => line.startsWith("pnpm "));
  assert.deepEqual(pnpmCalls, [
    "pnpm install --frozen-lockfile|synthetic-do-not-use|synthetic-do-not-use|synthetic-do-not-use|",
    "pnpm test:e2e:install|synthetic-do-not-use|synthetic-do-not-use|synthetic-do-not-use|",
  ]);
});

test("a failed install is reported and Docker still starts", (t) => {
  const fixture = harness(t);
  writeFileSync(path.join(fixture.directory, "install-fails"), "");
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pnpm install failed; see \/tmp\//u);
  assert.match(result.stdout, /Docker Engine 29\.6\.2 started/u);
});

test("the session environment is written to the offered env file", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  const envFile = path.join(fixture.directory, "claude-env");
  writeFileSync(envFile, "");
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    CLAUDE_ENV_FILE: envFile,
  });
  assert.equal(result.status, 0, result.stderr);
  const exported = readFileSync(envFile, "utf8").split("\n");
  assert.match(
    exported[0] ?? "",
    /^export PATH=\/opt\/node-v0\.0\.0-linux-\w+\/bin:"\$PATH"$/u,
  );
  for (const line of [
    "export CI=1",
    "export INSTANTLY_PROVIDER_EXECUTION_ENABLED=",
    "export TRIAGE_REPLY_SEND_ENABLED=",
    "export SLACK_CLIENT_APPROVAL_ENABLED=",
    "export HEYREACH_MANUAL_REPLY_ENABLED=",
    "export HEYREACH_DELIVERY_ENABLED=",
  ])
    assert.ok(exported.includes(line), line);
  // Credentials come from the environment's variables, never overwritten here.
  assert.equal(
    exported.some((line) => /(?:_API_KEY|_TOKEN|_SECRET)=/u.test(line)),
    false,
  );
});

test("without GH_TOKEN the session leaves gh alone", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  fixture.executable("gh", `printf 'gh %s\\n' "$*" >> "$PROVENA_TEST_TRACE"`);
  const result = fixture.run({ CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /GH_TOKEN is not set/u);
  assert.doesNotMatch(fixture.calls(), /^gh /mu);
});

test("with GH_TOKEN the session installs the gh-stack extension", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  fixture.executable("gh", `printf 'gh %s\\n' "$*" >> "$PROVENA_TEST_TRACE"`);
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    GH_TOKEN: "synthetic-do-not-use",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /gh stack is ready/u);
  assert.match(fixture.calls(), /^gh extension install github\/gh-stack$/mu);
  assert.doesNotMatch(result.stdout, /synthetic-do-not-use/u);
});

test("an installed gh-stack extension is not reinstalled", (t) => {
  const fixture = harness(t);
  writeFileSync(fixture.daemonMarker, "");
  fixture.executable(
    "gh",
    `printf 'gh %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
[ "$*" != "extension list" ] || printf 'gh stack\\tgithub/gh-stack\\tv0.1.0\\n'`,
  );
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    GH_TOKEN: "synthetic-do-not-use",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /gh stack is ready/u);
  assert.doesNotMatch(fixture.calls(), /gh extension install/u);
});

test("a gh that cannot be installed is reported and Docker still starts", (t) => {
  const fixture = harness(t);
  fixture.executable(
    "apt-get",
    `printf 'apt-get %s\\n' "$*" >> "$PROVENA_TEST_TRACE"
exit 100`,
  );
  const result = fixture.run({
    CLAUDE_CODE_REMOTE: "true",
    GH_TOKEN: "synthetic-do-not-use",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(fixture.calls(), /^apt-get install .* gh$/mu);
  assert.match(result.stdout, /gh could not be installed; see \/tmp\//u);
  assert.match(result.stdout, /Docker Engine 29\.6\.2 started/u);
});
