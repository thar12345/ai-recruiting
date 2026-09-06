import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  createLocalDockerNetworkLifecycle,
  type LocalDockerNetworkDependencies,
} from "./local-docker-network.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const networkId = "a".repeat(64);
const loopbackBindingOption = "com.docker.network.bridge.host_binding_ipv4";
const interContainerCommunicationOption =
  "com.docker.network.bridge.enable_icc";
const ipMasqueradeOption = "com.docker.network.bridge.enable_ip_masquerade";
const inhibitIpv4Option = "com.docker.network.bridge.inhibit_ipv4";
const gatewayModeIpv4Option = "com.docker.network.bridge.gateway_mode_ipv4";
const gatewayModeIpv6Option = "com.docker.network.bridge.gateway_mode_ipv6";
const trustedInterfacesOption =
  "com.docker.network.bridge.trusted_host_interfaces";

interface CommandCall {
  readonly arguments_: readonly string[];
  readonly kind: "captured" | "quiet";
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface InspectionOverrides {
  readonly attachable?: boolean;
  readonly configFrom?: string;
  readonly configOnly?: boolean;
  readonly containers?: unknown;
  readonly driver?: string;
  readonly enableIpv4?: boolean;
  readonly enableIpv6?: boolean;
  readonly id?: string;
  readonly ingress?: boolean;
  readonly internal?: boolean;
  readonly ipam?: unknown;
  readonly labels?: unknown;
  readonly name?: string;
  readonly options?: Readonly<Record<string, string>>;
  readonly scope?: string;
}

interface HarnessOptions {
  readonly createStatus?: number;
  readonly removeStatus?: number;
  readonly identity?: LocalSupabaseIdentity;
  readonly inspection?: InspectionOverrides;
  readonly present?: boolean;
  readonly response?: (call: CommandCall) => LocalDockerSpawnResult | undefined;
}

function result(stdout = "", status = 0): LocalDockerSpawnResult {
  return { signal: null, status, stdout };
}

function inspectionOutput(
  overrides: InspectionOverrides = {},
  identity: LocalSupabaseIdentity = localSupabaseIdentity,
): string {
  const ipam = Object.hasOwn(overrides, "ipam")
    ? overrides.ipam
    : {
        Config: [{ Gateway: "172.30.0.1", Subnet: "172.30.0.0/16" }],
        Driver: "default",
        Options: {},
      };
  const containers = Object.hasOwn(overrides, "containers")
    ? overrides.containers
    : {};
  const labels = Object.hasOwn(overrides, "labels")
    ? overrides.labels
    : {
        "com.docker.compose.project": identity.projectId,
        "com.supabase.cli.project": identity.projectId,
      };
  return [
    overrides.id ?? networkId,
    overrides.name ?? identity.networkId,
    overrides.driver ?? "bridge",
    overrides.scope ?? "local",
    overrides.internal ?? false,
    overrides.attachable ?? false,
    overrides.ingress ?? false,
    overrides.enableIpv4 ?? true,
    overrides.enableIpv6 ?? false,
    overrides.configOnly ?? false,
    overrides.configFrom ?? "",
    ipam,
    containers,
    overrides.options ?? {
      [loopbackBindingOption]: "127.0.0.1",
      "com.docker.network.enable_ipv4": "true",
      "com.docker.network.enable_ipv6": "false",
    },
    labels,
  ]
    .map((value) => JSON.stringify(value))
    .join("\t");
}

function createHarness(options: HarnessOptions = {}) {
  const calls: CommandCall[] = [];
  let present = options.present ?? true;
  const identity = options.identity ?? localSupabaseIdentity;
  const run = (
    kind: CommandCall["kind"],
    arguments_: readonly string[],
    commandOptions: SpawnSyncOptionsWithStringEncoding,
  ): LocalDockerSpawnResult => {
    const call = { arguments_, kind, options: commandOptions };
    calls.push(call);
    const override = options.response?.(call);
    if (override !== undefined) return override;

    if (arguments_[0] === "network" && arguments_[1] === "ls") {
      return result(present ? `${networkId}\t${identity.networkId}\n` : "");
    }
    if (arguments_[0] === "network" && arguments_[1] === "inspect") {
      return result(`${inspectionOutput(options.inspection, identity)}\n`);
    }
    if (arguments_[0] === "network" && arguments_[1] === "create") {
      if ((options.createStatus ?? 0) === 0) present = true;
      return result("ignored network id", options.createStatus ?? 0);
    }
    if (arguments_[0] === "network" && arguments_[1] === "rm") {
      if ((options.removeStatus ?? 0) === 0) present = false;
      return result("ignored network id", options.removeStatus ?? 0);
    }
    throw new Error("unexpected Docker command");
  };
  const dependencies: LocalDockerNetworkDependencies = {
    captured: (arguments_, commandOptions) =>
      run("captured", arguments_, commandOptions),
    quiet: (arguments_, commandOptions) =>
      run("quiet", arguments_, commandOptions),
  };
  return { calls, dependencies };
}

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-network-tests-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

test("inspects only the exact owned network with bounded output", () => {
  const harness = createHarness();
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  const inspection = lifecycle.inspectNetwork();
  assert.deepEqual(inspection, {
    attachedContainerIds: [],
    state: "ready",
  });
  assert.equal(Object.isFrozen(inspection), true);
  assert.equal(
    "attachedContainerIds" in inspection &&
      Object.isFrozen(inspection.attachedContainerIds),
    true,
  );
  assert.equal(Object.isFrozen(lifecycle), true);
  assert.deepEqual(
    harness.calls.map(({ arguments_, kind }) => ({ arguments_, kind })),
    [
      {
        arguments_: [
          "network",
          "ls",
          "--filter",
          `name=^${localSupabaseIdentity.networkId}$`,
          "--no-trunc",
          "--format",
          "{{.ID}}\t{{.Name}}",
        ],
        kind: "captured",
      },
      {
        arguments_: [
          "network",
          "inspect",
          networkId,
          "--format",
          [
            "{{json .Id}}",
            "{{json .Name}}",
            "{{json .Driver}}",
            "{{json .Scope}}",
            "{{json .Internal}}",
            "{{json .Attachable}}",
            "{{json .Ingress}}",
            "{{json .EnableIPv4}}",
            "{{json .EnableIPv6}}",
            "{{json .ConfigOnly}}",
            "{{json .ConfigFrom.Network}}",
            "{{json .IPAM}}",
            "{{json .Containers}}",
            "{{json .Options}}",
            "{{json .Labels}}",
          ].join("\t"),
        ],
        kind: "captured",
      },
    ],
  );
  for (const call of harness.calls) {
    assert.equal(call.options.encoding, "utf8");
    assert.equal(call.options.killSignal, "SIGKILL");
    assert.equal(call.options.maxBuffer, 65_536);
    assert.equal(call.options.shell, false);
    assert.deepEqual(call.options.stdio, ["ignore", "pipe", "ignore"]);
    assert.equal(call.options.timeout, 30_000);
  }
});

test("creates an absent network with exact ownership and loopback settings", () => {
  const harness = createHarness({ present: false });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.createNetwork(), true);
  assert.deepEqual(harness.calls[1]?.arguments_, [
    "network",
    "create",
    "--driver",
    "bridge",
    "--ipv4=true",
    "--ipv6=false",
    "--opt",
    `${loopbackBindingOption}=127.0.0.1`,
    "--opt",
    `${interContainerCommunicationOption}=true`,
    "--opt",
    `${ipMasqueradeOption}=true`,
    "--opt",
    `${inhibitIpv4Option}=false`,
    "--opt",
    `${gatewayModeIpv4Option}=nat`,
    "--opt",
    `${gatewayModeIpv6Option}=nat`,
    "--label",
    `com.supabase.cli.project=${localSupabaseIdentity.projectId}`,
    "--label",
    `com.docker.compose.project=${localSupabaseIdentity.projectId}`,
    localSupabaseIdentity.networkId,
  ]);
  assert.equal(harness.calls[1]?.kind, "quiet");
  assert.equal(harness.calls[1]?.options.maxBuffer, undefined);
  assert.equal(harness.calls[1]?.options.killSignal, "SIGKILL");
  assert.equal(harness.calls[1]?.options.shell, false);
  assert.deepEqual(harness.calls[1]?.options.stdio, [
    "ignore",
    "ignore",
    "ignore",
  ]);
  assert.equal(harness.calls[1]?.options.timeout, 30_000);
  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_.slice(0, 2)),
    [
      ["network", "ls"],
      ["network", "create"],
      ["network", "ls"],
      ["network", "inspect"],
    ],
  );
});

test("treats an existing ready network as an idempotent create", () => {
  const harness = createHarness();
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );
  assert.equal(lifecycle.createNetwork(), true);
  assert.equal(
    harness.calls.some(({ kind }) => kind === "quiet"),
    false,
  );
});

test("accepts canonical bounded subnets across every private IPv4 range", async (t) => {
  for (const [subnet, gateway] of [
    ["10.24.0.0/16", "10.24.0.1"],
    ["172.20.16.0/20", "172.20.16.1"],
    ["192.168.40.0/27", "192.168.40.1"],
  ] as const) {
    await t.test(subnet, () => {
      const harness = createHarness({
        inspection: {
          ipam: {
            Config: [{ Gateway: gateway, Subnet: subnet }],
            Driver: "default",
            Options: null,
          },
        },
      });
      const lifecycle = createLocalDockerNetworkLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );
      assert.deepEqual(lifecycle.inspectNetwork(), {
        attachedContainerIds: [],
        state: "ready",
      });
    });
  }
});

test("preserves every existing network whose ownership or isolation is unsafe", async (t) => {
  const unsafeInspections: readonly InspectionOverrides[] = [
    { id: "b".repeat(64) },
    { name: "another-network" },
    { driver: "overlay" },
    { scope: "swarm" },
    { internal: true },
    { attachable: true },
    { ingress: true },
    { enableIpv4: false },
    { enableIpv6: true },
    { configOnly: true },
    { configFrom: "another-network" },
    {
      ipam: {
        Config: [{ Gateway: "172.30.0.1", Subnet: "172.30.0.0/16" }],
        Driver: "external",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "172.30.0.1", Subnet: "172.30.0.0/16" }],
        Driver: "default",
        Options: { unexpected: "value" },
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "10.0.0.1", Subnet: "10.0.0.0/8" }],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "172.30.0.1", Subnet: "172.30.0.0/28" }],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "8.8.0.1", Subnet: "8.8.0.0/16" }],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "172.31.0.1", Subnet: "172.30.0.0/16" }],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [
          {
            Gateway: "172.30.0.1",
            IPRange: "172.30.1.0/24",
            Subnet: "172.30.0.0/16",
          },
        ],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [
          { Gateway: "172.30.0.1", Subnet: "172.30.0.0/16" },
          { Gateway: "172.31.0.1", Subnet: "172.31.0.0/16" },
        ],
        Driver: "default",
        Options: {},
      },
    },
    {
      ipam: {
        Config: [{ Gateway: "172.30.0.1", Subnet: "172.30.0.0/16" }],
        Driver: "default",
        Options: {},
        unexpected: true,
      },
    },
    {
      labels: {
        "com.docker.compose.project": localSupabaseIdentity.projectId,
        "com.supabase.cli.project": "another-project",
      },
    },
    {
      labels: {
        "com.docker.compose.project": "another-project",
        "com.supabase.cli.project": localSupabaseIdentity.projectId,
      },
    },
    { labels: {} },
    {
      labels: {
        "com.docker.compose.project": localSupabaseIdentity.projectId,
        "com.supabase.cli.project": localSupabaseIdentity.projectId,
        "unexpected.owner": "another-project",
      },
    },
    { options: { [loopbackBindingOption]: "0.0.0.0" } },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [trustedInterfacesOption]: "eth0",
      },
    },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [interContainerCommunicationOption]: "false",
      },
    },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [ipMasqueradeOption]: "false",
      },
    },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [inhibitIpv4Option]: "true",
      },
    },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [gatewayModeIpv4Option]: "routed",
      },
    },
    {
      options: {
        [loopbackBindingOption]: "127.0.0.1",
        [gatewayModeIpv6Option]: "routed",
      },
    },
  ];
  for (const [index, inspection] of unsafeInspections.entries()) {
    await t.test(`unsafe inspection ${index}`, () => {
      const harness = createHarness({ inspection });
      const lifecycle = createLocalDockerNetworkLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );
      assert.deepEqual(lifecycle.inspectNetwork(), { state: "unsafe" });
      assert.equal(lifecycle.createNetwork(), false);
      assert.equal(
        harness.calls.some(({ kind }) => kind === "quiet"),
        false,
      );
    });
  }
});

test("reports frozen active attachment IDs and refuses to create over them", () => {
  const firstContainerId = "b".repeat(64);
  const secondContainerId = "c".repeat(64);
  const harness = createHarness({
    inspection: {
      containers: {
        [secondContainerId]: { Name: "second" },
        [firstContainerId]: { Name: "first" },
      },
    },
  });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  const inspection = lifecycle.inspectNetwork();
  assert.deepEqual(inspection, {
    attachedContainerIds: [firstContainerId, secondContainerId],
    state: "ready",
  });
  assert.equal(
    "attachedContainerIds" in inspection &&
      Object.isFrozen(inspection.attachedContainerIds),
    true,
  );
  assert.equal(lifecycle.createNetwork(), false);
  assert.equal(
    harness.calls.some(({ kind }) => kind === "quiet"),
    false,
  );
});

test("fails closed on malformed, interrupted, or unsuccessful Docker output", async (t) => {
  const failures = [
    () => result("malformed listing"),
    () => result(`${networkId}\twrong-name\n`),
    () => result(" \n"),
    () => result("", 1),
    () => ({ signal: "SIGTERM" as const, status: null, stdout: "partial" }),
    () => ({
      error: new Error("sensitive Docker error"),
      signal: null,
      status: null,
      stdout: "sensitive output",
    }),
  ] as const;
  for (const [index, response] of failures.entries()) {
    await t.test(`failure ${index}`, () => {
      const harness = createHarness({ response: () => response() });
      const lifecycle = createLocalDockerNetworkLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );
      assert.deepEqual(lifecycle.inspectNetwork(), { failure: "docker" });
      assert.equal(lifecycle.createNetwork(), false);
    });
  }
});

test("fails closed on malformed or non-exact inspection output", async (t) => {
  const malformedOutputs = [
    "",
    " \n",
    `${inspectionOutput()}\n\n`,
    `${inspectionOutput({ containers: [] })}\n`,
    `${inspectionOutput({ containers: { short: {} } })}\n`,
    `${inspectionOutput({ labels: [] })}\n`,
  ] as const;
  for (const [index, stdout] of malformedOutputs.entries()) {
    await t.test(`malformed inspection ${index}`, () => {
      const harness = createHarness({
        response: (call) =>
          call.arguments_[1] === "inspect" ? result(stdout) : undefined,
      });
      const lifecycle = createLocalDockerNetworkLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );
      assert.deepEqual(lifecycle.inspectNetwork(), { failure: "docker" });
      assert.equal(lifecycle.createNetwork(), false);
      assert.equal(
        harness.calls.some(({ kind }) => kind === "quiet"),
        false,
      );
    });
  }
});

test("requires successful creation and successful post-create verification", () => {
  const failedCreateHarness = createHarness({
    createStatus: 1,
    present: false,
  });
  assert.equal(
    createLocalDockerNetworkLifecycle(
      localSupabaseIdentity,
      failedCreateHarness.dependencies,
    ).createNetwork(),
    false,
  );
  let concurrentCreateWon = false;
  const concurrentCreateHarness = createHarness({
    present: false,
    response: (call) => {
      if (call.arguments_[1] === "create") {
        concurrentCreateWon = true;
        return result("name conflict", 1);
      }
      if (concurrentCreateWon && call.arguments_[1] === "ls") {
        return result(`${networkId}\t${localSupabaseIdentity.networkId}\n`);
      }
      return undefined;
    },
  });
  assert.equal(
    createLocalDockerNetworkLifecycle(
      localSupabaseIdentity,
      concurrentCreateHarness.dependencies,
    ).createNetwork(),
    true,
  );

  let created = false;
  const failedVerificationHarness = createHarness({
    present: false,
    response: (call) => {
      if (call.arguments_[1] === "create") {
        created = true;
        return result();
      }
      if (created && call.arguments_[1] === "ls") return result("bad listing");
      return undefined;
    },
  });
  assert.equal(
    createLocalDockerNetworkLifecycle(
      localSupabaseIdentity,
      failedVerificationHarness.dependencies,
    ).createNetwork(),
    false,
  );
});

test("snapshots command results and dependencies behind an inert receiver", () => {
  const reads = { error: 0, signal: 0, status: 0, stdout: 0 };
  let capturedReplacementCalls = 0;
  let quietReplacementCalls = 0;
  let receiverIsInert = true;
  const calls: readonly string[][] = [];
  const originalCaptured = function (
    this: unknown,
    arguments_: readonly string[],
  ): LocalDockerSpawnResult {
    receiverIsInert =
      receiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.isFrozen(this) &&
      Object.getPrototypeOf(this) === null &&
      !("quiet" in this);
    (calls as string[][]).push([...arguments_]);
    if (arguments_[1] === "ls") {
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
          return reads.stdout === 1
            ? `${networkId}\t${localSupabaseIdentity.networkId}\n`
            : "changed listing";
        },
      } as unknown as LocalDockerSpawnResult;
    }
    return result(`${inspectionOutput()}\n`);
  };
  const originalQuiet = function (this: unknown): LocalDockerSpawnResult {
    receiverIsInert =
      receiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.isFrozen(this) &&
      Object.getPrototypeOf(this) === null &&
      !("captured" in this);
    return result();
  };
  let selectedCaptured = originalCaptured;
  let selectedQuiet = originalQuiet;
  let capturedGetterReads = 0;
  let quietGetterReads = 0;
  const dependencies = {} as LocalDockerNetworkDependencies;
  Object.defineProperties(dependencies, {
    captured: {
      get: () => {
        capturedGetterReads += 1;
        return selectedCaptured;
      },
    },
    quiet: {
      get: () => {
        quietGetterReads += 1;
        return selectedQuiet;
      },
    },
  });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    dependencies,
  );
  selectedCaptured = () => {
    capturedReplacementCalls += 1;
    return result();
  };
  selectedQuiet = () => {
    quietReplacementCalls += 1;
    return result();
  };

  assert.deepEqual(lifecycle.inspectNetwork(), {
    attachedContainerIds: [],
    state: "ready",
  });
  assert.equal(capturedGetterReads, 1);
  assert.equal(quietGetterReads, 1);
  assert.equal(capturedReplacementCalls, 0);
  assert.equal(quietReplacementCalls, 0);
  assert.equal(receiverIsInert, true);
  assert.deepEqual(reads, { error: 1, signal: 1, status: 1, stdout: 1 });
  assert.equal(calls.length, 2);
});

test("rejects an identity that is not the exact resolved worktree owner", () => {
  assert.throws(
    () =>
      createLocalDockerNetworkLifecycle(
        { ...localSupabaseIdentity, projectId: "another-project" },
        createHarness().dependencies,
      ),
    { message: "The local Docker network lifecycle is unavailable." },
  );
});

test("revalidates identity after snapshotting command dependencies", (t) => {
  const identity = createRepositoryFixture(t);
  const dependencies = {} as LocalDockerNetworkDependencies;
  Object.defineProperties(dependencies, {
    captured: {
      get: () => {
        rmSync(path.join(identity.workdir, "package.json"));
        return () => result();
      },
    },
    quiet: { value: () => result() },
  });

  assert.throws(
    () => createLocalDockerNetworkLifecycle(identity, dependencies),
    { message: "The local Docker network lifecycle is unavailable." },
  );
});

test("revalidates the physical worktree before every public operation", (t) => {
  const identity = createRepositoryFixture(t);
  const harness = createHarness({ identity });
  const lifecycle = createLocalDockerNetworkLifecycle(
    identity,
    harness.dependencies,
  );
  rmSync(path.join(identity.workdir, "package.json"));

  assert.deepEqual(lifecycle.inspectNetwork(), { failure: "docker" });
  assert.equal(lifecycle.createNetwork(), false);
  assert.equal(lifecycle.removeNetwork(), false);
  assert.deepEqual(harness.calls, []);
});

test("revalidates identity after probes and never mutates stale ownership", (t) => {
  const identity = createRepositoryFixture(t);
  const harness = createHarness({
    identity,
    response: (call) => {
      if (call.arguments_[1] === "ls") {
        rmSync(path.join(identity.workdir, "package.json"));
        return result(`${networkId}\t${identity.networkId}\n`);
      }
      return undefined;
    },
  });
  const lifecycle = createLocalDockerNetworkLifecycle(
    identity,
    harness.dependencies,
  );

  assert.deepEqual(lifecycle.inspectNetwork(), { failure: "docker" });
  assert.equal(lifecycle.createNetwork(), false);
  assert.deepEqual(
    harness.calls.map(({ arguments_, kind }) => ({
      arguments_: arguments_.slice(0, 2),
      kind,
    })),
    [{ arguments_: ["network", "ls"], kind: "captured" }],
  );
});

test("releases the exact unattached owned network by ID", () => {
  const harness = createHarness();
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeNetwork(), true);
  assert.deepEqual(
    harness.calls.map(({ arguments_, kind }) => ({
      arguments_: arguments_.slice(0, 3),
      kind,
    })),
    [
      { arguments_: ["network", "ls", "--filter"], kind: "captured" },
      { arguments_: ["network", "inspect", networkId], kind: "captured" },
      { arguments_: ["network", "rm", networkId], kind: "quiet" },
      { arguments_: ["network", "ls", "--filter"], kind: "captured" },
    ],
  );
  const removal = harness.calls[2];
  assert.equal(removal?.options.shell, false);
  assert.deepEqual(removal?.options.stdio, ["ignore", "ignore", "ignore"]);
  assert.equal(removal?.options.timeout, 30_000);
  assert.deepEqual(lifecycle.inspectNetwork(), { state: "absent" });
});

test("treats an already absent network as released without mutating", () => {
  const harness = createHarness({ present: false });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeNetwork(), true);
  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_.slice(0, 2)),
    [["network", "ls"]],
  );
});

test("never releases a network another stack still holds", () => {
  const attachedId = "b".repeat(64);
  const harness = createHarness({
    inspection: { containers: { [attachedId]: { Name: "supabase_db" } } },
  });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeNetwork(), false);
  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_.slice(0, 2)),
    [
      ["network", "ls"],
      ["network", "inspect"],
    ],
  );
});

test("never releases an unsafe or unreadable network", (t) => {
  for (const [name, harness] of [
    [
      "foreign label",
      createHarness({
        inspection: {
          labels: {
            "com.docker.compose.project": "provena-os-other",
            "com.supabase.cli.project": "provena-os-other",
          },
        },
      }),
    ],
    [
      "unreadable listing",
      createHarness({
        response: (call) =>
          call.arguments_[1] === "ls" ? result("", 1) : undefined,
      }),
    ],
  ] as const) {
    t.test(name, () => {
      const lifecycle = createLocalDockerNetworkLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );
      assert.equal(lifecycle.removeNetwork(), false);
      assert.equal(
        harness.calls.some(({ arguments_ }) => arguments_[1] === "rm"),
        false,
      );
    });
  }
});

test("reports a refused release instead of assuming the network is gone", () => {
  const harness = createHarness({ removeStatus: 1 });
  const lifecycle = createLocalDockerNetworkLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeNetwork(), false);
  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_.slice(0, 2)),
    [
      ["network", "ls"],
      ["network", "inspect"],
      ["network", "rm"],
      ["network", "ls"],
      ["network", "inspect"],
    ],
  );
});

test("does not release a network once worktree ownership drifts", (t) => {
  const identity = createRepositoryFixture(t);
  const harness = createHarness({
    identity,
    response: (call) => {
      if (call.arguments_[1] === "inspect") {
        rmSync(path.join(identity.workdir, "package.json"));
        return result(`${inspectionOutput({}, identity)}\n`);
      }
      return undefined;
    },
  });
  const lifecycle = createLocalDockerNetworkLifecycle(
    identity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeNetwork(), false);
  assert.equal(
    harness.calls.some(({ arguments_ }) => arguments_[1] === "rm"),
    false,
  );
});
