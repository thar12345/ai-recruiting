import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import test from "node:test";

import {
  isSupportedDockerEngineVersion,
  localSupabaseNetwork,
  type PortProbeResult,
  runSafeStart,
} from "./supabase-start.js";
import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

interface Call {
  readonly arguments_: readonly string[];
  readonly command: string;
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface Result {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
  readonly stdout: string | null;
}

interface HarnessOptions {
  readonly desktop?: boolean;
  readonly hostProbeSupported?: boolean;
  readonly nonLoopbackAddresses?: readonly string[];
  readonly probe?: (host: string, port: number) => Promise<PortProbeResult>;
  readonly response?: (call: Call) => Result | undefined;
}

const containers = [
  { id: "1".repeat(64), name: "supabase_db_provena-os" },
  { id: "2".repeat(64), name: "supabase_studio_provena-os" },
  { id: "3".repeat(64), name: "supabase_pg_meta_provena-os" },
  { id: "4".repeat(64), name: "supabase_storage_provena-os" },
  { id: "5".repeat(64), name: "supabase_rest_provena-os" },
  { id: "6".repeat(64), name: "supabase_inbucket_provena-os" },
  { id: "7".repeat(64), name: "supabase_auth_provena-os" },
  { id: "8".repeat(64), name: "supabase_kong_provena-os" },
] as const;

const containerListing = containers
  .map(({ id, name }) => `${id}\t${name}`)
  .join("\n");

function bindingsFor(port: number) {
  return [
    { HostIp: "127.0.0.1", HostPort: String(port) },
    { HostIp: "::", HostPort: String(port) },
  ];
}

const networkLines = containers
  .map(() => JSON.stringify({ [localSupabaseNetwork]: {} }))
  .join("\n");

const portLines = [
  { "5432/tcp": bindingsFor(54322) },
  { "3000/tcp": bindingsFor(54323) },
  {},
  {},
  {},
  { "8025/tcp": bindingsFor(54324) },
  {},
  { "8000/tcp": bindingsFor(54321) },
]
  .map((ports) => JSON.stringify(ports))
  .join("\n");

function result(stdout = "", status = 0): Result {
  return { signal: null, status, stdout };
}

function defaultResponse(
  call: Call,
  desktop: boolean,
  state: { running: boolean },
): Result {
  const { arguments_, command } = call;
  if (command === "docker" && arguments_[0] === "context") {
    return arguments_[1] === "show"
      ? result("desktop-linux\n")
      : result("unix:///var/run/docker.sock\n");
  }
  if (command === "docker" && arguments_[0] === "version") {
    return result("29.3.1\n");
  }
  if (command === "docker" && arguments_[0] === "info") {
    return result(desktop ? "Docker Desktop\n" : "Ubuntu 24.04\n");
  }
  if (
    command === "docker" &&
    arguments_[0] === "network" &&
    arguments_[1] === "inspect"
  ) {
    return result(
      `bridge\t${JSON.stringify({
        "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1",
      })}`,
    );
  }
  if (command === "docker" && arguments_[0] === "network") return result();
  if (command === "/runtime/node" && arguments_.at(-1) === "start") {
    state.running = true;
    return result("SERVICE_ROLE_KEY=must-not-be-forwarded");
  }
  if (command === "/runtime/node" && arguments_.at(-1) === "stop") {
    state.running = false;
    return result();
  }
  if (command === "docker" && arguments_[0] === "ps") {
    return result(state.running ? containerListing : "");
  }
  if (command === "docker" && arguments_[0] === "stop") {
    state.running = false;
    return result();
  }
  if (
    command === "docker" &&
    arguments_.includes("{{json .NetworkSettings.Networks}}")
  ) {
    return result(networkLines);
  }
  if (
    command === "docker" &&
    arguments_.includes("{{json .NetworkSettings.Ports}}")
  ) {
    return result(portLines);
  }
  return result();
}

function createHarness(options: HarnessOptions = {}) {
  const calls: Call[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const probes: { readonly host: string; readonly port: number }[] = [];
  const desktop = options.desktop ?? true;
  const state = { running: false };

  return {
    calls,
    dependencies: {
      hostProbeSupported: () => options.hostProbeSupported ?? true,
      nodeExecutable: "/runtime/node",
      nonLoopbackAddresses: () =>
        options.nonLoopbackAddresses ?? ["192.0.2.10"],
      probePort: async (host: string, port: number) => {
        probes.push({ host, port });
        if (!state.running) return "unreachable";
        if (options.probe !== undefined) return options.probe(host, port);
        return host === "127.0.0.1" ? "reachable" : "unreachable";
      },
      spawn: (
        command: string,
        arguments_: readonly string[],
        spawnOptions: SpawnSyncOptionsWithStringEncoding,
      ) => {
        const call = { arguments_, command, options: spawnOptions };
        calls.push(call);
        return (
          options.response?.(call) ?? defaultResponse(call, desktop, state)
        );
      },
      stderr: (message: string) => stderr.push(message),
      stdout: (message: string) => stdout.push(message),
    },
    probes,
    stderr,
    stdout,
  };
}

test("accepts Docker Engine versions with both localhost-routing fixes", () => {
  for (const version of ["28.3.3", "28.3.4", "29.0.0", "30.1.2-rc.1"]) {
    assert.equal(isSupportedDockerEngineVersion(version), true, version);
  }
});

test("rejects old or malformed Docker Engine versions", () => {
  for (const version of ["27.5.1", "28.2.2", "28.3.2", "28.3", "unknown", ""]) {
    assert.equal(isSupportedDockerEngineVersion(version), false, version);
  }
});

test("starts on the dedicated network and proves every port is host-only", async () => {
  const harness = createHarness();

  const exitCode = await runSafeStart(harness.dependencies);

  assert.equal(exitCode, 0);
  assert.deepEqual(harness.stderr, []);
  assert.deepEqual(harness.stdout, [
    "Local Supabase started on host-only ports; credentials are hidden.",
  ]);
  assert.deepEqual(harness.probes, [
    { host: "127.0.0.1", port: 54321 },
    { host: "127.0.0.1", port: 54322 },
    { host: "127.0.0.1", port: 54323 },
    { host: "127.0.0.1", port: 54324 },
    { host: "192.0.2.10", port: 54321 },
    { host: "192.0.2.10", port: 54322 },
    { host: "192.0.2.10", port: 54323 },
    { host: "192.0.2.10", port: 54324 },
  ]);

  const start = harness.calls.find(
    ({ command, arguments_ }) =>
      command === "/runtime/node" && arguments_.at(-1) === "start",
  );
  assert.deepEqual(start, {
    arguments_: [
      supabaseCliEntrypoint,
      "--network-id",
      localSupabaseNetwork,
      "start",
    ],
    command: "/runtime/node",
    options: {
      cwd: repositoryRoot,
      encoding: "utf8",
      shell: false,
      stdio: ["inherit", "ignore", "inherit"],
    },
  });
});

test("creates and verifies the dedicated network when it is absent", async () => {
  let networkInspections = 0;
  const harness = createHarness({
    response: (call) => {
      if (
        call.arguments_[0] === "network" &&
        call.arguments_[1] === "inspect"
      ) {
        networkInspections += 1;
        return networkInspections === 1 ? result("", 1) : undefined;
      }
      return undefined;
    },
  });

  assert.equal(await runSafeStart(harness.dependencies), 0);
  const creation = harness.calls.find(
    ({ arguments_ }) =>
      arguments_[0] === "network" && arguments_[1] === "create",
  );
  assert.deepEqual(creation?.arguments_, [
    "network",
    "create",
    "--driver",
    "bridge",
    "--opt",
    "com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
    localSupabaseNetwork,
  ]);
});

test("fails before start when the existing network is not a safe bridge", async () => {
  const harness = createHarness({
    response: (call) =>
      call.arguments_[0] === "network"
        ? result(
            `overlay\t${JSON.stringify({
              "com.docker.network.bridge.host_binding_ipv4": "0.0.0.0",
            })}`,
          )
        : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.equal(
    harness.calls.some(({ arguments_ }) => arguments_.at(-1) === "start"),
    false,
  );
  assert.deepEqual(harness.stderr, [
    `Docker network ${localSupabaseNetwork} is unavailable or is not a loopback-only bridge.`,
  ]);
});

test("rejects bridge options that permit routed or trusted-interface access", async () => {
  for (const unsafeOptions of [
    {
      "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1",
      "com.docker.network.bridge.trusted_host_interfaces": "en0",
    },
    {
      "com.docker.network.bridge.gateway_mode_ipv4": "routed",
      "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1",
    },
    {
      "com.docker.network.bridge.gateway_mode_ipv6": "nat-unprotected",
      "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1",
    },
  ]) {
    const harness = createHarness({
      response: (call) =>
        call.arguments_[0] === "network"
          ? result(`bridge\t${JSON.stringify(unsafeOptions)}`)
          : undefined,
    });

    assert.equal(await runSafeStart(harness.dependencies), 1);
    assert.equal(
      harness.calls.some(({ arguments_ }) => arguments_.at(-1) === "start"),
      false,
    );
  }
});

test("fails before start on an old Docker Engine", async () => {
  const harness = createHarness({
    response: (call) =>
      call.arguments_[0] === "version" ? result("28.3.2") : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.equal(
    harness.calls.some(({ arguments_ }) => arguments_.at(-1) === "start"),
    false,
  );
  assert.deepEqual(harness.stderr, [
    "A local Docker Engine 28.3.3 or newer is required; remote, WSL, and containerized clients are unsupported.",
  ]);
});

test("rejects a remote Docker context before starting", async () => {
  const harness = createHarness({
    response: (call) =>
      call.arguments_[1] === "inspect" ? result("ssh://builder") : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.equal(harness.calls.length, 2);
});

test("stops the stack when a published port is externally reachable", async () => {
  const harness = createHarness({
    probe: async (host) =>
      host === "127.0.0.1" || host === "192.0.2.10"
        ? "reachable"
        : "unreachable",
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.deepEqual(harness.stdout, []);
  assert.deepEqual(harness.stderr, [
    "Local Supabase port isolation could not be proven, so the stack was stopped.",
  ]);
  assert.equal(
    harness.calls.some(
      ({ command, arguments_ }) =>
        command === "/runtime/node" && arguments_.at(-1) === "stop",
    ),
    true,
  );
});

test("stops containers attached to any second Docker network", async () => {
  const unsafeNetworkLines = containers
    .map((_, index) =>
      JSON.stringify(
        index === 0
          ? { [localSupabaseNetwork]: {}, unsafe_macvlan: {} }
          : { [localSupabaseNetwork]: {} },
      ),
    )
    .join("\n");
  const harness = createHarness({
    response: (call) =>
      call.arguments_.includes("{{json .NetworkSettings.Networks}}")
        ? result(unsafeNetworkLines)
        : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.deepEqual(harness.stdout, []);
  assert.equal(
    harness.calls.some(
      ({ command, arguments_ }) =>
        command === "/runtime/node" && arguments_.at(-1) === "stop",
    ),
    true,
  );
});

test("rejects wildcard bindings on a native Engine even when probes refuse", async () => {
  const harness = createHarness({ desktop: false });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.deepEqual(harness.probes.slice(0, 4), [
    { host: "127.0.0.1", port: 54321 },
    { host: "127.0.0.1", port: 54322 },
    { host: "127.0.0.1", port: 54323 },
    { host: "127.0.0.1", port: 54324 },
  ]);
  assert.equal(harness.probes.length, 8);
});

test("treats indeterminate external probes as unsafe", async () => {
  const harness = createHarness({
    probe: async (host) =>
      host === "127.0.0.1" ? "reachable" : "indeterminate",
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  assert.deepEqual(harness.stdout, []);
});

test("uses exact-container cleanup when pinned Supabase stop fails", async () => {
  const harness = createHarness({
    probe: async (host) =>
      host === "127.0.0.1" ? "reachable" : "indeterminate",
    response: (call) =>
      call.command === "/runtime/node" && call.arguments_.at(-1) === "stop"
        ? result("", 1)
        : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  const fallback = harness.calls.find(
    ({ command, arguments_ }) =>
      command === "docker" && arguments_[0] === "stop",
  );
  assert.deepEqual(fallback?.arguments_, [
    "stop",
    ...containers.map(({ id }) => id),
  ]);
  assert.equal(
    fallback?.options.stdio?.toString(),
    ["ignore", "ignore", "ignore"].toString(),
  );
});

test("stops survivors even when pinned Supabase stop reports success", async () => {
  const harness = createHarness({
    probe: async (host) =>
      host === "127.0.0.1" ? "reachable" : "indeterminate",
    response: (call) =>
      call.command === "/runtime/node" && call.arguments_.at(-1) === "stop"
        ? result()
        : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  const fallback = harness.calls.find(
    ({ command, arguments_ }) =>
      command === "docker" && arguments_[0] === "stop",
  );
  assert.deepEqual(fallback?.arguments_, [
    "stop",
    ...containers.map(({ id }) => id),
  ]);
});

test("preserves and stops an unexpected exact-label container", async () => {
  const extraContainer = {
    id: "9".repeat(64),
    name: "supabase_unexpected_provena-os",
  } as const;
  const unexpectedListing = [...containers, extraContainer]
    .map(({ id, name }) => `${id}\t${name}`)
    .join("\n");
  let projectListings = 0;
  const harness = createHarness({
    response: (call) => {
      if (call.command === "docker" && call.arguments_[0] === "ps") {
        projectListings += 1;
        return projectListings <= 2 ? result(unexpectedListing) : undefined;
      }
      if (
        call.command === "/runtime/node" &&
        call.arguments_.at(-1) === "stop"
      ) {
        return result();
      }
      return undefined;
    },
  });

  assert.equal(await runSafeStart(harness.dependencies), 1);
  const fallback = harness.calls.find(
    ({ command, arguments_ }) =>
      command === "docker" && arguments_[0] === "stop",
  );
  assert.deepEqual(fallback?.arguments_, [
    "stop",
    ...containers.map(({ id }) => id),
    extraContainer.id,
  ]);
});

test("preserves a failed start status without forwarding output", async () => {
  const harness = createHarness({
    response: (call) =>
      call.command === "/runtime/node" && call.arguments_.at(-1) === "start"
        ? result("SERVICE_ROLE_KEY=hidden", 6)
        : undefined,
  });

  assert.equal(await runSafeStart(harness.dependencies), 6);
  assert.deepEqual(harness.stdout, []);
  assert.deepEqual(harness.stderr, [
    "The local Supabase stack failed to start.",
  ]);
});
