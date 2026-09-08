import assert from "node:assert/strict";
import test from "node:test";

import {
  inngestContainerName,
  inngestDockerArguments,
  type InngestDevRuntime,
  type ProcessHandle,
  runInngestDev,
} from "./inngest-dev.ts";

const digest =
  "inngest/inngest@sha256:d5365a31f8bf504dc2d54ddd114fcdc1a0413f8b57a450365c095ab6234ad8c2";

class FakeProcess implements ProcessHandle {
  readonly killedWith: NodeJS.Signals[] = [];
  private errorListener: ((error: Error) => void) | undefined;
  private exitListener: ((code: number | null) => void) | undefined;

  kill(signal: NodeJS.Signals): boolean {
    this.killedWith.push(signal);
    return true;
  }

  once(event: "error" | "exit", listener: (value: never) => void): this {
    if (event === "error") {
      this.errorListener = listener as (error: Error) => void;
    } else {
      this.exitListener = listener as (code: number | null) => void;
    }
    return this;
  }

  emitError(): void {
    this.errorListener?.(new Error("synthetic spawn failure"));
  }

  emitExit(code: number | null): void {
    this.exitListener?.(code);
  }
}

function fixture() {
  const run = new FakeProcess();
  const cleanup = new FakeProcess();
  const calls: Array<{
    command: string;
    arguments_: readonly string[];
    stdio: "ignore" | "inherit";
  }> = [];
  const listeners = new Map<NodeJS.Signals, () => void>();
  const runtime: InngestDevRuntime = {
    platform: "linux",
    processId: 4242,
    spawnProcess(command, arguments_, stdio) {
      calls.push({ command, arguments_, stdio });
      if (calls.length === 1) return run;
      queueMicrotask(() => cleanup.emitExit(0));
      return cleanup;
    },
    onSignal: (signal, listener) => listeners.set(signal, listener),
    offSignal: (signal, listener) => {
      if (listeners.get(signal) === listener) listeners.delete(signal);
    },
  };
  return { calls, listeners, run, runtime };
}

test("Linux keeps both services on host loopback", () => {
  assert.deepEqual(inngestDockerArguments("linux", "test-container"), [
    "run",
    "--rm",
    "--name",
    "test-container",
    "--network",
    "host",
    digest,
    "inngest",
    "dev",
    "--host",
    "127.0.0.1",
    "--no-discovery",
    "--sdk-url",
    "http://127.0.0.1:3001/api/inngest",
  ]);
});

test("Docker Desktop publishes only loopback ports through its host gateway", () => {
  for (const platform of ["darwin", "win32"] satisfies NodeJS.Platform[]) {
    const arguments_ = inngestDockerArguments(platform, "test-container");
    assert.deepEqual(arguments_.slice(0, 5), [
      "run",
      "--rm",
      "--name",
      "test-container",
      "--add-host",
    ]);
    assert.ok(arguments_.includes("127.0.0.1:8288:8288"));
    assert.ok(arguments_.includes("127.0.0.1:8289:8289"));
    assert.equal(
      arguments_.at(-1),
      "http://host.docker.internal:3001/api/inngest",
    );
  }
});

test("normal Docker-client exit awaits exact named-container cleanup", async () => {
  const state = fixture();
  const result = runInngestDev(state.runtime);
  state.run.emitExit(0);
  assert.equal(await result, 0);
  assert.deepEqual(state.calls[1], {
    command: "docker",
    arguments_: ["rm", "--force", inngestContainerName(4242)],
    stdio: "ignore",
  });
  assert.equal(state.listeners.size, 0);
});

test("Docker-client error still awaits exact named-container cleanup", async () => {
  const state = fixture();
  const result = runInngestDev(state.runtime);
  state.run.emitError();
  assert.equal(await result, 1);
  assert.deepEqual(state.calls[1]?.arguments_, [
    "rm",
    "--force",
    inngestContainerName(4242),
  ]);
  assert.equal(state.listeners.size, 0);
});

test("termination is forwarded before exact named-container cleanup", async () => {
  const state = fixture();
  const result = runInngestDev(state.runtime);
  state.listeners.get("SIGTERM")?.();
  assert.deepEqual(state.run.killedWith, ["SIGTERM"]);
  state.run.emitExit(null);
  assert.equal(await result, 1);
  assert.deepEqual(state.calls[1]?.arguments_, [
    "rm",
    "--force",
    inngestContainerName(4242),
  ]);
});
