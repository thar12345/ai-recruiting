import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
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
  const directory = mkdtempSync(path.join(tmpdir(), "provena-claude-setup-"));
  const scripts = path.join(directory, "scripts/claude-cloud");
  mkdirSync(scripts, { recursive: true });
  copyFileSync(
    fileURLToPath(new URL("./setup.sh", import.meta.url)),
    path.join(scripts, "setup.sh"),
  );
  const bin = path.join(directory, "bin");
  mkdirSync(bin);
  for (const tool of ["bash", "cat", "dirname", "nohup", "rm", "sh", "sleep"]) {
    const source = ["/usr/bin", "/bin"]
      .map((system) => path.join(system, tool))
      .find((candidate) => existsSync(candidate));
    assert.ok(source, `${tool} is required by setup`);
    symlinkSync(source, path.join(bin, tool));
  }
  const runDirectory = path.join(directory, "run");
  const daemonPidFile = path.join(runDirectory, "docker.pid");
  const containerdPidFile = path.join(
    runDirectory,
    "docker/containerd/containerd.pid",
  );
  mkdirSync(path.dirname(containerdPidFile), { recursive: true });
  // "PID name" lines; the fake ps answers from them for live PIDs only.
  const processes = path.join(directory, "processes");
  writeFileSync(processes, "");
  const signals = path.join(directory, "signals");
  // Signals go through the shell: the environment-access lint keeps tests off
  // the global process object.
  const signal = (pid: string, name: "0" | "KILL") =>
    spawnSync("/bin/sh", ["-c", `kill -${name} "$0" 2>/dev/null`, pid])
      .status === 0;
  const recorded = (name?: string) =>
    readFileSync(processes, "utf8")
      .split("\n")
      .filter((line) => line !== "" && (!name || line.endsWith(` ${name}`)))
      .map((line) => line.split(" ")[0] ?? "");
  t.after(() => {
    for (const pid of recorded()) signal(pid, "KILL");
    rmSync(directory, { recursive: true, force: true });
  });
  const executable = (file: string, body: string) =>
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  executable(path.join(bin, "apt-get"), "exit 0");
  executable(
    path.join(bin, "ps"),
    `kill -0 "$4" 2>/dev/null || exit 1
while read -r pid name; do [ "$pid" != "$4" ] || { echo "$name"; exit 0; }; done < "$PROVENA_PROCESSES"
exit 1`,
  );
  // Like the real daemons, containerd takes a while to stop after SIGTERM and
  // each removes its PID file only once it has exited.
  executable(
    path.join(bin, "containerd"),
    `echo "$$ containerd" >> "$PROVENA_PROCESSES"
echo "$$" > "$PROVENA_DOCKER_RUN_DIRECTORY/docker/containerd/containerd.pid"
trap 'sleep 3; rm -f "$PROVENA_DOCKER_RUN_DIRECTORY/docker/containerd/containerd.pid"; exit 0' TERM
while :; do sleep 1 & wait $!; done`,
  );
  executable(
    path.join(bin, "dockerd"),
    `echo "$$ dockerd" >> "$PROVENA_PROCESSES"
echo "$$" > "$PROVENA_DOCKER_RUN_DIRECTORY/docker.pid"
containerd &
containerd_pid=$!
trap 'echo "dockerd $$ TERM" >> "$PROVENA_SIGNALS"; kill -TERM "$containerd_pid"; wait "$containerd_pid"; rm -f "$PROVENA_DOCKER_RUN_DIRECTORY/docker.pid"; exit 0' TERM
while :; do sleep 1 & wait $!; done`,
  );
  const waitForDaemons = `i=0
while [ ! -f "$PROVENA_DOCKER_RUN_DIRECTORY/docker/containerd/containerd.pid" ] && [ $i -lt 50 ]; do
  sleep 0.1; i=$((i + 1))
done`;
  // Stands in for the hook: it starts Docker only when none is recorded.
  executable(
    path.join(scripts, "session-start.sh"),
    `[ ! -f "$PROVENA_DOCKER_RUN_DIRECTORY/docker.pid" ] || exit 0
nohup dockerd >/dev/null 2>&1 </dev/null &
${waitForDaemons}`,
  );
  const env = {
    PATH: bin,
    PROVENA_DOCKER_RUN_DIRECTORY: runDirectory,
    PROVENA_PROCESSES: processes,
    PROVENA_SIGNALS: signals,
  };
  const startDocker = () => {
    spawn(path.join(bin, "dockerd"), {
      env,
      detached: true,
      stdio: "ignore",
    }).unref();
    spawnSync("/bin/sh", ["-c", waitForDaemons], { env });
  };
  const run = () =>
    spawnSync("/bin/bash", [path.join(scripts, "setup.sh")], {
      cwd: directory,
      encoding: "utf8",
      timeout: 45_000,
      env,
    });
  const running = (name: string) =>
    recorded(name).some((pid) => signal(pid, "0"));
  return {
    run,
    startDocker,
    signals: () => (existsSync(signals) ? readFileSync(signals, "utf8") : ""),
    running,
    daemonPidFile,
    containerdPidFile,
  };
}

test("setup waits for dockerd and containerd to exit before the snapshot", (t) => {
  const fixture = harness(t);
  const result = fixture.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /SETUP COMPLETE/u);
  assert.doesNotMatch(result.stdout, /had not fully stopped/u);
  assert.ok(!fixture.running("dockerd"), "dockerd still running");
  assert.ok(!fixture.running("containerd"), "containerd still running");
  assert.match(fixture.signals(), /^dockerd \d+ TERM\n$/u);
  assert.ok(!existsSync(fixture.daemonPidFile), "docker.pid left behind");
  assert.ok(
    !existsSync(fixture.containerdPidFile),
    "containerd.pid left behind",
  );
});

test("setup leaves a Docker Engine it did not start running", (t) => {
  const fixture = harness(t);
  fixture.startDocker();
  const recorded = readFileSync(fixture.daemonPidFile, "utf8");
  const result = fixture.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fixture.signals(), "", "dockerd was signalled");
  assert.ok(fixture.running("dockerd"), "dockerd was stopped");
  assert.ok(fixture.running("containerd"), "containerd was stopped");
  assert.equal(readFileSync(fixture.daemonPidFile, "utf8"), recorded);
});
