import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import test from "node:test";

import {
  prepareLocalDocker,
  type LocalDockerPreflightDependencies,
  type LocalDockerSpawnResult,
} from "./local-docker.js";

interface SpawnCall {
  readonly arguments_: readonly string[];
  readonly endpoint: string | undefined;
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface HarnessOptions {
  readonly clientVersion?: string;
  readonly context?: string;
  readonly endpoint?: string;
  readonly endpointPlatform?: NodeJS.Platform;
  readonly hostProbeError?: Error;
  readonly hostProbeSupported?: boolean;
  readonly operatingSystem?: string;
  readonly response?: (call: SpawnCall) => LocalDockerSpawnResult | undefined;
  readonly serverVersion?: string;
}

function result(stdout = "", status = 0): LocalDockerSpawnResult {
  return { signal: null, status, stdout };
}

function createHarness(options: HarnessOptions = {}) {
  const calls: SpawnCall[] = [];
  const endpointPlatform = options.endpointPlatform ?? "linux";
  const endpoint =
    options.endpoint ??
    (endpointPlatform === "win32"
      ? "npipe:////./pipe/docker_engine"
      : "unix:///var/run/docker.sock");
  const dependencies: LocalDockerPreflightDependencies = {
    endpointPlatform,
    hostProbeSupported: () => {
      if (options.hostProbeError !== undefined) throw options.hostProbeError;
      return options.hostProbeSupported ?? true;
    },
    spawn: (spawnEndpoint, arguments_, spawnOptions) => {
      const call = {
        arguments_,
        endpoint: spawnEndpoint,
        options: spawnOptions,
      };
      calls.push(call);
      const override = options.response?.(call);
      if (override !== undefined) return override;
      if (arguments_[0] === "context" && arguments_[1] === "show") {
        return result(`${options.context ?? "desktop-linux"}\n`);
      }
      if (arguments_[0] === "context" && arguments_[1] === "inspect") {
        return result(`${JSON.stringify(endpoint)}\n`);
      }
      if (arguments_[0] === "version") {
        return result(
          `${JSON.stringify(options.clientVersion ?? "29.0.0")}|${JSON.stringify(options.serverVersion ?? "29.0.0")}\n`,
        );
      }
      if (arguments_[0] === "info") {
        return result(
          `linux\t${options.operatingSystem ?? "Docker Desktop"}\n`,
        );
      }
      throw new Error("unexpected Docker preflight command");
    },
  };
  return { calls, dependencies, endpoint };
}

test("resolves and pins one local Docker endpoint with bounded quiet probes", () => {
  const harness = createHarness({
    endpoint: "unix:///private/var/run/docker.sock",
    endpointPlatform: "darwin",
  });
  const preparation = prepareLocalDocker(harness.dependencies);

  assert.deepEqual(preparation, {
    docker: {
      desktop: true,
      endpoint: "unix:///private/var/run/docker.sock",
    },
  });
  assert.equal(Object.isFrozen(preparation), true);
  assert.equal(
    "docker" in preparation && Object.isFrozen(preparation.docker),
    true,
  );
  assert.deepEqual(
    harness.calls.map(({ arguments_, endpoint }) => ({ arguments_, endpoint })),
    [
      { arguments_: ["context", "show"], endpoint: undefined },
      {
        arguments_: [
          "context",
          "inspect",
          "desktop-linux",
          "--format",
          "{{json .Endpoints.docker.Host}}",
        ],
        endpoint: undefined,
      },
      {
        arguments_: [
          "version",
          "--format",
          "{{json .Client.Version}}|{{json .Server.Version}}",
        ],
        endpoint: "unix:///private/var/run/docker.sock",
      },
      {
        arguments_: ["info", "--format", "{{.OSType}}\t{{.OperatingSystem}}"],
        endpoint: "unix:///private/var/run/docker.sock",
      },
    ],
  );
  for (const call of harness.calls) {
    assert.equal(call.options.encoding, "utf8");
    assert.equal(call.options.maxBuffer, 16_384);
    assert.equal(call.options.shell, false);
    assert.deepEqual(call.options.stdio, ["ignore", "pipe", "ignore"]);
    assert.equal(call.options.timeout, 10_000);
  }
});

test("accepts only canonical platform-local Docker endpoints", async (t) => {
  const cases = [
    { endpoint: "unix:///var/run/docker.sock", platform: "linux", valid: true },
    {
      endpoint: "unix:///Users/name with space/.docker/run/docker.sock",
      platform: "darwin",
      valid: true,
    },
    {
      endpoint: "npipe:////./pipe/docker_engine",
      platform: "win32",
      valid: true,
    },
    { endpoint: "tcp://127.0.0.1:2375", platform: "linux", valid: false },
    { endpoint: "ssh://localhost", platform: "linux", valid: false },
    { endpoint: "unix://relative/socket", platform: "linux", valid: false },
    { endpoint: "unix:////server/socket", platform: "linux", valid: false },
    { endpoint: "unix:///var/../run/socket", platform: "linux", valid: false },
    { endpoint: "unix:///var/run/socket?x=1", platform: "linux", valid: false },
    {
      endpoint: "npipe:////server/pipe/docker_engine",
      platform: "win32",
      valid: false,
    },
    {
      endpoint: "npipe:////./pipe/docker_engine/other",
      platform: "win32",
      valid: false,
    },
    {
      endpoint: "npipe:////./pipe/docker_engine",
      platform: "linux",
      valid: false,
    },
    { endpoint: "unix:///var/run/docker.sock", platform: "aix", valid: false },
  ] as const;

  for (const fixture of cases) {
    await t.test(`${fixture.platform} ${fixture.endpoint}`, () => {
      const harness = createHarness({
        endpoint: fixture.endpoint,
        endpointPlatform: fixture.platform,
      });
      const preparation = prepareLocalDocker(harness.dependencies);
      assert.equal("docker" in preparation, fixture.valid);
      assert.equal(harness.calls.length, fixture.valid ? 4 : 2);
    });
  }
});

test("requires stable Docker client and Engine releases at or above 28.3.3", async (t) => {
  for (const version of [
    "28.3.3",
    "28.3.3-ce",
    "28.3.3-0ubuntu1",
    "28.3.4",
    "29.0.0",
    "30.1.2+vendor.1",
  ]) {
    await t.test(`accepts ${version}`, () => {
      assert.equal(
        "docker" in
          prepareLocalDocker(
            createHarness({
              clientVersion: version,
              serverVersion: version,
            }).dependencies,
          ),
        true,
      );
    });
  }
  for (const version of [
    "27.5.1",
    "28.3.2",
    "28.3.3-rc.1",
    "28.3.3-rcfoo",
    "29.0.0-0.3.7",
    "29.0.0-0rc1",
    "29.0.0-1.beta1",
    "29.0.0-1-candidate.1",
    "29.0.0-betafoo",
    "29.0.0-candidate.1",
    "29.0.0-previewfoo",
    "30.1.2-rc.1",
    "28.3",
    "9007199254740992.0.0",
    "unknown",
    "",
  ]) {
    for (const side of ["clientVersion", "serverVersion"] as const) {
      await t.test(`rejects ${side} ${version || "empty output"}`, () => {
        const harness = createHarness({ [side]: version });
        assert.deepEqual(prepareLocalDocker(harness.dependencies), {
          failure: "docker",
        });
        assert.equal(harness.calls.length, 3);
      });
    }
  }
});

test("rejects unavailable, malformed, remote, and non-Linux daemon state", async (t) => {
  const failures: readonly HarnessOptions[] = [
    { hostProbeSupported: false },
    { hostProbeError: new Error("sensitive host details") },
    { context: "bad context with spaces" },
    {
      response: (call) =>
        call.arguments_[1] === "inspect" ? result("not-json") : undefined,
    },
    {
      response: (call) =>
        call.arguments_[0] === "context"
          ? { signal: null, status: null, stdout: null }
          : undefined,
    },
    {
      response: (call) =>
        call.arguments_[0] === "context"
          ? { signal: "SIGTERM", status: 0, stdout: "desktop-linux\n" }
          : undefined,
    },
    {
      response: (call) =>
        call.arguments_[0] === "context"
          ? ({ status: 0, stdout: "desktop-linux\n" } as LocalDockerSpawnResult)
          : undefined,
    },
    {
      response: (call) =>
        call.arguments_[0] === "context"
          ? {
              error: new Error("sensitive returned failure"),
              signal: null,
              status: 0,
              stdout: "desktop-linux\n",
            }
          : undefined,
    },
    {
      response: () => {
        throw new Error("sensitive spawn failure");
      },
    },
    { operatingSystem: "" },
    {
      response: (call) =>
        call.arguments_[0] === "info"
          ? result("windows\tMicrosoft Windows Server 2025\n")
          : undefined,
    },
    {
      response: (call) =>
        call.arguments_[0] === "info"
          ? result("linux\tDocker Desktop\textra\n")
          : undefined,
    },
  ];

  for (const [index, options] of failures.entries()) {
    await t.test(`failure ${index}`, () => {
      assert.deepEqual(
        prepareLocalDocker(createHarness(options).dependencies),
        { failure: "docker" },
      );
    });
  }
});

test("distinguishes a native Linux engine from Docker Desktop", () => {
  const preparation = prepareLocalDocker(
    createHarness({ operatingSystem: "Ubuntu 24.04.3 LTS" }).dependencies,
  );
  assert.deepEqual(preparation, {
    docker: {
      desktop: false,
      endpoint: "unix:///var/run/docker.sock",
    },
  });
});

test("checks the resolved socket's host before contacting its daemon", () => {
  const harness = createHarness();
  let checkedEndpoint: string | undefined;
  const preparation = prepareLocalDocker({
    ...harness.dependencies,
    hostProbeSupported: (endpoint) => {
      checkedEndpoint = endpoint;
      return false;
    },
  });
  assert.deepEqual(preparation, { failure: "docker" });
  assert.equal(checkedEndpoint, harness.endpoint);
  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_.slice(0, 2)),
    [
      ["context", "show"],
      ["context", "inspect"],
    ],
  );
});

test("snapshots every spawn result field exactly once", () => {
  const reads = { error: 0, signal: 0, status: 0, stdout: 0 };
  const harness = createHarness({
    response: (call) => {
      if (call.arguments_[0] !== "context" || call.arguments_[1] !== "show") {
        return undefined;
      }
      return {
        get error() {
          reads.error += 1;
          return reads.error === 1 ? undefined : new Error("changed error");
        },
        get signal() {
          reads.signal += 1;
          return reads.signal === 1 ? null : "SIGTERM";
        },
        get status() {
          reads.status += 1;
          return reads.status === 1 ? 0 : null;
        },
        get stdout() {
          reads.stdout += 1;
          return reads.stdout === 1 ? "desktop-linux\n" : "changed context";
        },
      } as unknown as LocalDockerSpawnResult;
    },
  });

  assert.equal("docker" in prepareLocalDocker(harness.dependencies), true);
  assert.deepEqual(reads, { error: 1, signal: 1, status: 1, stdout: 1 });
});
