import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import {
  createLocalDockerContainerInventory,
  type LocalDockerContainerDependencies,
  type LocalDockerContainerStatus,
} from "./local-docker-containers.js";
import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const firstContainerId = "a".repeat(64);
const secondContainerId = "b".repeat(64);
const firstNetworkId = "c".repeat(64);
const secondNetworkId = "d".repeat(64);
const supabaseProjectLabel = "com.supabase.cli.project";
const composeProjectLabel = "com.docker.compose.project";
const supabaseWorkdirLabel = "com.supabase.cli.workdir";

interface CommandCall {
  readonly arguments_: readonly string[];
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface ContainerFixture {
  readonly composeProject?: string | null;
  readonly id?: string;
  readonly name?: string;
  readonly networks?: unknown;
  readonly ports?: unknown;
  readonly project?: string | null;
  readonly status?: string;
  readonly workdir?: string | null;
}

interface HarnessOptions {
  readonly containers?: readonly ContainerFixture[];
  readonly identity?: LocalSupabaseIdentity;
  readonly response?: (
    call: CommandCall,
    fixtures: readonly ContainerFixture[],
  ) => LocalDockerSpawnResult | undefined;
}

function result(stdout = "", status = 0): LocalDockerSpawnResult {
  return { signal: null, status, stdout };
}

function selected<T extends object, K extends keyof T>(
  value: T,
  key: K,
  fallback: Exclude<T[K], undefined>,
): Exclude<T[K], undefined> {
  return (Object.hasOwn(value, key) ? value[key] : fallback) as Exclude<
    T[K],
    undefined
  >;
}

function inspectionOutput(
  fixture: ContainerFixture = {},
  identity: LocalSupabaseIdentity = localSupabaseIdentity,
): string {
  return [
    fixture.id ?? firstContainerId,
    fixture.name ?? `/supabase_db_${identity.projectId}`,
    fixture.status ?? "running",
    selected(fixture, "project", identity.projectId),
    selected(fixture, "composeProject", identity.projectId),
    selected(fixture, "workdir", identity.workdir),
    selected(fixture, "networks", {
      [identity.networkId]: {
        DNSNames: ["db"],
        GwPriority: 0,
        NetworkID: firstNetworkId,
      },
    }),
    selected(fixture, "ports", {
      "5432/tcp": [
        { HostIp: "127.0.0.1", HostPort: "54322" },
        { HostIp: "::1", HostPort: "54322" },
      ],
      "8080/tcp": null,
    }),
  ]
    .map((value) => JSON.stringify(value))
    .join("\t");
}

function createHarness(options: HarnessOptions = {}) {
  const calls: CommandCall[] = [];
  const identity = options.identity ?? localSupabaseIdentity;
  const fixtures = options.containers ?? [{}];
  const dependencies: LocalDockerContainerDependencies = {
    captured: (arguments_, commandOptions) => {
      const call = { arguments_, options: commandOptions };
      calls.push(call);
      const override = options.response?.(call, fixtures);
      if (override !== undefined) return override;
      if (arguments_[0] === "ps") {
        if (fixtures.length === 0) return result();
        return result(
          `${fixtures.map((fixture) => fixture.id ?? firstContainerId).join("\n")}\n`,
        );
      }
      if (arguments_[0] === "container" && arguments_[1] === "inspect") {
        const byId = new Map(
          fixtures.map((fixture) => [fixture.id ?? firstContainerId, fixture]),
        );
        const requestedIds = arguments_.slice(4);
        return result(
          `${requestedIds
            .map((id) => inspectionOutput(byId.get(id), identity))
            .join("\n")}\n`,
        );
      }
      throw new Error("unexpected Docker command");
    },
  };
  return { calls, dependencies, fixtures };
}

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-container-tests-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

test("inventories exact running project containers with bounded output", () => {
  const harness = createHarness();
  const inventory = createLocalDockerContainerInventory(
    localSupabaseIdentity,
    harness.dependencies,
  );

  const inspection = inventory.inspectProjectContainers();
  assert.deepEqual(inspection, {
    containers: [
      {
        id: firstContainerId,
        name: `supabase_db_${localSupabaseIdentity.projectId}`,
        networks: [
          { id: firstNetworkId, name: localSupabaseIdentity.networkId },
        ],
        publishedPorts: [
          {
            containerPort: 5432,
            hostAddress: "127.0.0.1",
            hostPort: 54_322,
            protocol: "tcp",
          },
          {
            containerPort: 5432,
            hostAddress: "::1",
            hostPort: 54_322,
            protocol: "tcp",
          },
        ],
        status: "running",
      },
    ],
    state: "ready",
  });
  assert.equal(Object.isFrozen(inventory), true);
  assert.equal(Object.isFrozen(inspection), true);
  if (!("containers" in inspection)) assert.fail("expected containers");
  assert.equal(Object.isFrozen(inspection.containers), true);
  assert.equal(Object.isFrozen(inspection.containers[0]), true);
  assert.equal(Object.isFrozen(inspection.containers[0]?.networks), true);
  assert.equal(Object.isFrozen(inspection.containers[0]?.networks[0]), true);
  assert.equal(Object.isFrozen(inspection.containers[0]?.publishedPorts), true);
  assert.equal(
    Object.isFrozen(inspection.containers[0]?.publishedPorts[0]),
    true,
  );

  assert.deepEqual(
    harness.calls.map(({ arguments_ }) => arguments_),
    [
      [
        "ps",
        "--all",
        "--filter",
        `label=${supabaseProjectLabel}=${localSupabaseIdentity.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ],
      [
        "container",
        "inspect",
        "--format",
        [
          "{{json .Id}}",
          "{{json .Name}}",
          "{{json .State.Status}}",
          `{{json (index .Config.Labels "${supabaseProjectLabel}")}}`,
          `{{json (index .Config.Labels "${composeProjectLabel}")}}`,
          `{{json (index .Config.Labels "${supabaseWorkdirLabel}")}}`,
          "{{json .NetworkSettings.Networks}}",
          "{{json .NetworkSettings.Ports}}",
        ].join("\t"),
        firstContainerId,
      ],
      [
        "ps",
        "--all",
        "--filter",
        `label=${supabaseProjectLabel}=${localSupabaseIdentity.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ],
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

test("always includes stopped containers in the authoritative inventory", () => {
  const harness = createHarness({
    containers: [
      { id: secondContainerId, name: "/unexpected_owned", status: "exited" },
      { id: firstContainerId },
    ],
  });
  const inventory = createLocalDockerContainerInventory(
    localSupabaseIdentity,
    harness.dependencies,
  );

  const inspection = inventory.inspectProjectContainers();
  assert.equal("containers" in inspection, true);
  if (!("containers" in inspection)) assert.fail("expected containers");
  assert.deepEqual(
    inspection.containers.map(({ id, name, status }) => ({ id, name, status })),
    [
      {
        id: firstContainerId,
        name: `supabase_db_${localSupabaseIdentity.projectId}`,
        status: "running",
      },
      { id: secondContainerId, name: "unexpected_owned", status: "exited" },
    ],
  );
  assert.deepEqual(harness.calls[0]?.arguments_, [
    "ps",
    "--all",
    "--filter",
    `label=${supabaseProjectLabel}=${localSupabaseIdentity.projectId}`,
    "--no-trunc",
    "--format",
    "{{.ID}}",
  ]);
  assert.deepEqual(harness.calls[1]?.arguments_.slice(-2), [
    firstContainerId,
    secondContainerId,
  ]);
});

test("accepts every stable Docker container state", async (t) => {
  for (const status of [
    "created",
    "dead",
    "exited",
    "paused",
    "removing",
    "restarting",
    "running",
  ] satisfies readonly LocalDockerContainerStatus[]) {
    await t.test(status, () => {
      const harness = createHarness({ containers: [{ status }] });
      const inspection = createLocalDockerContainerInventory(
        localSupabaseIdentity,
        harness.dependencies,
      ).inspectProjectContainers();
      assert.equal(
        "containers" in inspection && inspection.containers[0]?.status,
        status,
      );
    });
  }
});

test("parses multiple networks and compatible Docker port shapes", () => {
  const harness = createHarness({
    containers: [
      {
        networks: {
          z_network: { NetworkID: secondNetworkId },
          a_network: {
            DNSNames: ["future-compatible"],
            GwPriority: 100,
            NetworkID: firstNetworkId,
          },
        },
        ports: {
          "53/udp": [
            { HostIp: "", HostPort: "1053" },
            { HostIp: "", HostPort: "1053" },
          ],
          "443/tcp": [
            { HostIp: "::", HostPort: "8443" },
            { HostIp: "0.0.0.0", HostPort: "8443" },
          ],
          "9000/sctp": null,
        },
      },
    ],
  });
  const inspection = createLocalDockerContainerInventory(
    localSupabaseIdentity,
    harness.dependencies,
  ).inspectProjectContainers();
  if (!("containers" in inspection)) assert.fail("expected containers");

  assert.deepEqual(inspection.containers[0]?.networks, [
    { id: firstNetworkId, name: "a_network" },
    { id: secondNetworkId, name: "z_network" },
  ]);
  assert.deepEqual(inspection.containers[0]?.publishedPorts, [
    {
      containerPort: 53,
      hostAddress: "",
      hostPort: 1053,
      protocol: "udp",
    },
    {
      containerPort: 443,
      hostAddress: "0.0.0.0",
      hostPort: 8443,
      protocol: "tcp",
    },
    {
      containerPort: 443,
      hostAddress: "::",
      hostPort: 8443,
      protocol: "tcp",
    },
  ]);
});

test("preserves configured networks before Docker assigns endpoint IDs", () => {
  const harness = createHarness({
    containers: [
      {
        networks: {
          [localSupabaseIdentity.networkId]: { NetworkID: "" },
          second_created_network: { NetworkID: "" },
        },
        status: "created",
      },
    ],
  });
  const inspection = createLocalDockerContainerInventory(
    localSupabaseIdentity,
    harness.dependencies,
  ).inspectProjectContainers();
  if (!("containers" in inspection)) assert.fail("expected containers");

  assert.deepEqual(inspection.containers[0]?.networks, [
    { id: null, name: "second_created_network" },
    { id: null, name: localSupabaseIdentity.networkId },
  ]);
});

test("returns absent only for exact empty project-filtered output", () => {
  const absentHarness = createHarness({ containers: [] });
  assert.deepEqual(
    createLocalDockerContainerInventory(
      localSupabaseIdentity,
      absentHarness.dependencies,
    ).inspectProjectContainers(),
    { state: "absent" },
  );
  assert.equal(absentHarness.calls.length, 1);

  for (const stdout of ["\n", " \n", "\t", "\r\n"]) {
    const harness = createHarness({ response: () => result(stdout) });
    assert.deepEqual(
      createLocalDockerContainerInventory(
        localSupabaseIdentity,
        harness.dependencies,
      ).inspectProjectContainers(),
      { failure: "docker" },
    );
  }
});

test("rejects malformed, duplicate, or non-exact listed IDs", async (t) => {
  const invalidOutputs = [
    "short\n",
    `${firstContainerId.toUpperCase()}\n`,
    `${firstContainerId}\n${firstContainerId}\n`,
    `${firstContainerId}\n\n`,
    ` ${firstContainerId}\n`,
    `${firstContainerId} extra\n`,
  ] as const;
  for (const [index, stdout] of invalidOutputs.entries()) {
    await t.test(`invalid listing ${index}`, () => {
      const harness = createHarness({ response: () => result(stdout) });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { failure: "docker" },
      );
      assert.equal(harness.calls.length, 1);
    });
  }
});

test("classifies every missing or mismatched ownership proof as unsafe", async (t) => {
  const unsafeFixtures: readonly ContainerFixture[] = [
    { project: null },
    { project: "another-project" },
    { composeProject: null },
    { composeProject: "another-project" },
    { workdir: "/another/worktree" },
  ];
  for (const [index, fixture] of unsafeFixtures.entries()) {
    await t.test(`unsafe ownership ${index}`, () => {
      const harness = createHarness({ containers: [fixture] });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { state: "unsafe" },
      );
    });
  }
});

test("accepts pinned one-shot jobs whose exact project labels omit workdir", async (t) => {
  for (const [name, workdir] of [
    ["empty-string projection", ""],
    ["null projection", null],
  ] as const) {
    await t.test(name, () => {
      const harness = createHarness({
        containers: [
          {
            name: "/supabase_migration_job",
            status: "exited",
            workdir,
          },
        ],
      });
      const inspection = createLocalDockerContainerInventory(
        localSupabaseIdentity,
        harness.dependencies,
      ).inspectProjectContainers();

      assert.equal("containers" in inspection, true);
      if (!("containers" in inspection)) assert.fail("expected containers");
      assert.deepEqual(
        inspection.containers.map(({ name: containerName, status }) => ({
          name: containerName,
          status,
        })),
        [{ name: "supabase_migration_job", status: "exited" }],
      );
    });
  }
});

test("requires the same exact all-state ID set after inspection", async (t) => {
  for (const [name, finalOutput] of [
    ["added", `${firstContainerId}\n${secondContainerId}\n`],
    ["removed", ""],
    ["changed", `${secondContainerId}\n`],
  ] as const) {
    await t.test(name, () => {
      let listingCalls = 0;
      const harness = createHarness({
        containers: [
          { id: firstContainerId },
          { id: secondContainerId, name: "/second_owned" },
        ],
        response: (call) => {
          if (call.arguments_[0] !== "ps") return undefined;
          listingCalls += 1;
          return result(
            listingCalls === 1 ? `${firstContainerId}\n` : finalOutput,
          );
        },
      });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { failure: "docker" },
      );
      assert.equal(listingCalls, 2);
    });
  }
});

test("fails closed on malformed inspection records and ID-set races", async (t) => {
  const invalidInspectionOutputs = [
    "",
    " \n",
    `${inspectionOutput()}\n\n`,
    `${inspectionOutput({ id: secondContainerId })}\n`,
    `${inspectionOutput()}\n${inspectionOutput()}\n`,
    `${JSON.stringify(firstContainerId)}\t${JSON.stringify("/name")}\n`,
    `${inspectionOutput({ name: "missing-leading-slash" })}\n`,
    `${inspectionOutput({ status: "new-future-state" })}\n`,
  ] as const;
  for (const [index, stdout] of invalidInspectionOutputs.entries()) {
    await t.test(`invalid inspection ${index}`, () => {
      const harness = createHarness({
        response: (call) =>
          call.arguments_[0] === "container" ? result(stdout) : undefined,
      });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { failure: "docker" },
      );
    });
  }
});

test("fails closed on incompatible network and port projections", async (t) => {
  const invalidFixtures: readonly ContainerFixture[] = [
    { networks: null },
    { networks: { "bad network": { NetworkID: firstNetworkId } } },
    { networks: { valid: null } },
    { networks: { valid: {} } },
    { networks: { valid: { NetworkID: "short" } } },
    {
      networks: {
        first: { NetworkID: firstNetworkId },
        second: { NetworkID: firstNetworkId },
      },
    },
    { ports: null },
    { ports: { "0/tcp": null } },
    { ports: { "65536/tcp": null } },
    { ports: { "080/tcp": null } },
    { ports: { "80/http": null } },
    { ports: { "80/tcp": {} } },
    { ports: { "80/tcp": [null] } },
    { ports: { "80/tcp": [{ HostIp: "host", HostPort: "8080" }] } },
    { ports: { "80/tcp": [{ HostIp: "127.0.0.1", HostPort: "0" }] } },
    { ports: { "80/tcp": [{ HostIp: "127.0.0.1", HostPort: "080" }] } },
  ];
  for (const [index, fixture] of invalidFixtures.entries()) {
    await t.test(`invalid projection ${index}`, () => {
      const harness = createHarness({ containers: [fixture] });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { failure: "docker" },
      );
    });
  }
});

test("fails closed on thrown, interrupted, unsuccessful, and malformed commands", async (t) => {
  const responses = [
    () => result("sensitive output", 1),
    () => ({ signal: "SIGTERM" as const, status: null, stdout: "partial" }),
    () => ({ signal: null, status: null, stdout: null }),
    () => ({
      error: new Error("sensitive Docker failure"),
      signal: null,
      status: 0,
      stdout: firstContainerId,
    }),
    () => {
      throw new Error("sensitive thrown failure");
    },
  ] as const;
  for (const [index, response] of responses.entries()) {
    await t.test(`command failure ${index}`, () => {
      const harness = createHarness({ response: () => response() });
      assert.deepEqual(
        createLocalDockerContainerInventory(
          localSupabaseIdentity,
          harness.dependencies,
        ).inspectProjectContainers(),
        { failure: "docker" },
      );
    });
  }
});

test("snapshots command results and dependencies behind an inert receiver", () => {
  const reads = { error: 0, signal: 0, status: 0, stdout: 0 };
  let replacementCalls = 0;
  let receiverIsInert = true;
  const original = function (this: unknown): LocalDockerSpawnResult {
    receiverIsInert =
      receiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.isFrozen(this) &&
      Object.getPrototypeOf(this) === null;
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
        return reads.stdout === 1 ? "" : "changed output";
      },
    } as unknown as LocalDockerSpawnResult;
  };
  let selectedCommand = original;
  let getterReads = 0;
  const dependencies = {} as LocalDockerContainerDependencies;
  Object.defineProperty(dependencies, "captured", {
    get: () => {
      getterReads += 1;
      return selectedCommand;
    },
  });
  const inventory = createLocalDockerContainerInventory(
    localSupabaseIdentity,
    dependencies,
  );
  selectedCommand = () => {
    replacementCalls += 1;
    return result();
  };

  assert.deepEqual(inventory.inspectProjectContainers(), { state: "absent" });
  assert.equal(getterReads, 1);
  assert.equal(replacementCalls, 0);
  assert.equal(receiverIsInert, true);
  assert.deepEqual(reads, { error: 1, signal: 1, status: 1, stdout: 1 });
});

test("rejects an identity that is not the exact resolved worktree owner", () => {
  assert.throws(
    () =>
      createLocalDockerContainerInventory(
        { ...localSupabaseIdentity, projectId: "another-project" },
        createHarness().dependencies,
      ),
    { message: "The local Docker container inventory is unavailable." },
  );
});

test("revalidates identity after snapshotting command dependencies", (t) => {
  const identity = createRepositoryFixture(t);
  const dependencies = {} as LocalDockerContainerDependencies;
  Object.defineProperty(dependencies, "captured", {
    get: () => {
      rmSync(path.join(identity.workdir, "package.json"));
      return () => result();
    },
  });
  assert.throws(
    () => createLocalDockerContainerInventory(identity, dependencies),
    { message: "The local Docker container inventory is unavailable." },
  );
});

test("revalidates the physical worktree before every inventory", (t) => {
  const identity = createRepositoryFixture(t);
  const harness = createHarness({ identity });
  const inventory = createLocalDockerContainerInventory(
    identity,
    harness.dependencies,
  );
  rmSync(path.join(identity.workdir, "package.json"));

  assert.deepEqual(inventory.inspectProjectContainers(), {
    failure: "docker",
  });
  assert.deepEqual(harness.calls, []);
});

test("revalidates identity after listing and inspection probes", async (t) => {
  for (const mutationPoint of ["ps", "container"] as const) {
    await t.test(mutationPoint, (t) => {
      const identity = createRepositoryFixture(t);
      const harness = createHarness({
        identity,
        response: (call) => {
          if (call.arguments_[0] !== mutationPoint) return undefined;
          rmSync(path.join(identity.workdir, "package.json"));
          return call.arguments_[0] === "ps"
            ? result(`${firstContainerId}\n`)
            : result(`${inspectionOutput({}, identity)}\n`);
        },
      });
      const inventory = createLocalDockerContainerInventory(
        identity,
        harness.dependencies,
      );

      assert.deepEqual(inventory.inspectProjectContainers(), {
        failure: "docker",
      });
      assert.equal(harness.calls.length, mutationPoint === "ps" ? 1 : 2);
    });
  }
});
