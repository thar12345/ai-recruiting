import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, type NetworkInterfaceInfo } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import type {
  LocalDockerContainerInspection,
  LocalDockerProjectContainer,
  LocalDockerPublishedPort,
} from "./local-docker-containers.js";
import type { LocalDockerNetworkInspection } from "./local-docker-network.js";
import {
  listNonLoopbackAddresses,
  probeTcpPort,
  verifyLocalSupabaseTopology,
  type LocalSupabasePortProbeResult,
  type LocalSupabaseTopologyDependencies,
  type LocalSupabaseTopologyRuntime,
} from "./local-supabase-topology.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import {
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseSmtpPort,
  localSupabaseStudioPort,
} from "./supabase-runtime.js";

const dockerNetworkId = "a".repeat(64);
const externalAddress = "192.0.2.10";
const externalIpv6Address = "2001:db8::10";
const expectedPorts = [
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseStudioPort,
  localSupabaseSmtpPort,
] as const;

function assertAsyncResultThenShield(value: object): void {
  assert.deepEqual(Object.getOwnPropertyDescriptor(value, "then"), {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
}

interface ProbeCall {
  readonly host: string;
  readonly port: number;
}

interface HarnessOptions {
  readonly addresses?: readonly string[];
  readonly bindingAddresses?: readonly string[];
  readonly containerResults?: readonly unknown[];
  readonly desktop?: boolean;
  readonly identity?: LocalSupabaseIdentity;
  readonly networkResults?: readonly unknown[];
  readonly probe?: (
    host: string,
    port: number,
    invocation: number,
  ) => LocalSupabasePortProbeResult | Promise<LocalSupabasePortProbeResult>;
}

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-topology-repository-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

function publishedPorts(
  containerPort: number,
  hostPort: number,
  bindingAddresses: readonly string[],
): readonly LocalDockerPublishedPort[] {
  return bindingAddresses.map((hostAddress) => ({
    containerPort,
    hostAddress,
    hostPort,
    protocol: "tcp",
  }));
}

function canonicalContainers(
  identity: LocalSupabaseIdentity,
  bindingAddresses: readonly string[] = ["127.0.0.1", "::"],
): LocalDockerProjectContainer[] {
  const services = [
    { suffix: "auth" },
    {
      containerPort: 5_432,
      hostPort: localSupabaseDatabasePort,
      suffix: "db",
    },
    {
      containerPort: 8_025,
      hostPort: localSupabaseSmtpPort,
      suffix: "inbucket",
    },
    {
      containerPort: 8_000,
      hostPort: localSupabaseApiPort,
      suffix: "kong",
    },
    { suffix: "pg_meta" },
    { suffix: "rest" },
    { suffix: "storage" },
    {
      containerPort: 3_000,
      hostPort: localSupabaseStudioPort,
      suffix: "studio",
    },
  ] as const;
  return services.map((service, index) => ({
    id: String(index + 1).repeat(64),
    name: `supabase_${service.suffix}_${identity.projectId}`,
    networks: [{ id: dockerNetworkId, name: identity.networkId }],
    publishedPorts:
      "containerPort" in service
        ? publishedPorts(
            service.containerPort,
            service.hostPort,
            bindingAddresses,
          )
        : [],
    status: "running",
  }));
}

function readyContainers(
  containers: readonly LocalDockerProjectContainer[],
): LocalDockerContainerInspection {
  return { containers, state: "ready" };
}

function readyNetwork(
  containers: readonly LocalDockerProjectContainer[],
): LocalDockerNetworkInspection {
  return {
    attachedContainerIds: containers.map(({ id }) => id).sort(),
    state: "ready",
  };
}

function selectedResult(
  results: readonly unknown[],
  invocation: number,
): unknown {
  return results[Math.min(invocation, results.length - 1)];
}

function lengthSwappingArray<T>(
  entries: readonly T[],
  capturedLength: number,
  reads: { count: number },
): readonly T[] {
  const target = [...entries];
  return new Proxy(target, {
    get(array, property, receiver) {
      if (property === "length") {
        reads.count += 1;
        return reads.count === 1 ? capturedLength : array.length;
      }
      return Reflect.get(array, property, receiver) as unknown;
    },
  });
}

function createHarness(t: TestContext, options: HarnessOptions = {}) {
  const identity = options.identity ?? createRepositoryFixture(t);
  const containers = canonicalContainers(
    identity,
    options.bindingAddresses ?? ["127.0.0.1", "::"],
  );
  const containerResults = options.containerResults ?? [
    readyContainers(containers),
  ];
  const networkResults = options.networkResults ?? [readyNetwork(containers)];
  let containerInvocation = 0;
  let networkInvocation = 0;
  let probeInvocation = 0;
  const events: string[] = [];
  const probes: ProbeCall[] = [];
  const docker = {
    createNetwork: () => {
      throw new Error("topology verification must not create networks");
    },
    inspectNetwork() {
      events.push("network");
      const value = selectedResult(networkResults, networkInvocation);
      networkInvocation += 1;
      return value as LocalDockerNetworkInspection;
    },
    inspectProjectContainers() {
      events.push("containers");
      const value = selectedResult(containerResults, containerInvocation);
      containerInvocation += 1;
      return value as LocalDockerContainerInspection;
    },
    removeNetwork: () => {
      throw new Error("topology verification must not remove networks");
    },
    removeProjectContainers: () => {
      throw new Error("topology verification must not remove containers");
    },
  };
  const runtimeCandidate = {
    desktop: options.desktop ?? true,
    docker,
    identity,
    runSupabase: () => {
      throw new Error("topology verification must not run Supabase commands");
    },
  };
  const runtime: LocalSupabaseTopologyRuntime = runtimeCandidate;
  const dependencies: LocalSupabaseTopologyDependencies = {
    nonLoopbackAddresses: () => options.addresses ?? [externalIpv6Address],
    probePort: async (host, port) => {
      events.push(`probe:${host}:${port}`);
      probes.push({ host, port });
      const invocation = probeInvocation;
      probeInvocation += 1;
      return options.probe === undefined
        ? host === "127.0.0.1"
          ? "reachable"
          : "refused"
        : options.probe(host, port, invocation);
    },
  };
  return { containers, dependencies, events, identity, probes, runtime };
}

function clonedContainers(
  containers: readonly LocalDockerProjectContainer[],
): LocalDockerProjectContainer[] {
  return containers.map((container) => ({
    ...container,
    networks: container.networks.map((network) => ({ ...network })),
    publishedPorts: container.publishedPorts.map((port) => ({ ...port })),
  }));
}

test("proves the exact Docker Desktop topology and host exposure", async (t) => {
  const harness = createHarness(t, {
    addresses: [externalAddress, externalIpv6Address, externalAddress],
  });

  const result = await verifyLocalSupabaseTopology(
    harness.runtime,
    harness.dependencies,
  );

  assert.deepEqual(result, { state: "ready" });
  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(harness.events.slice(0, 2), ["network", "containers"]);
  assert.deepEqual(harness.events.slice(-2), ["network", "containers"]);
  assert.deepEqual(harness.probes, [
    ...expectedPorts.map((port) => ({ host: "127.0.0.1", port })),
    ...expectedPorts.map((port) => ({ host: externalAddress, port })),
    ...expectedPorts.map((port) => ({ host: externalIpv6Address, port })),
  ]);
});

test("shields topology results and probe aggregation from inherited then", async (t) => {
  const harness = createHarness(t);
  const originalThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  let thenCalls = 0;
  Object.defineProperty(Object.prototype, "then", {
    configurable: true,
    value: (_resolve: unknown, reject: (reason: Error) => void) => {
      thenCalls += 1;
      reject(new Error("credential-bearing topology then rejection"));
    },
  });
  try {
    const failureResult = await verifyLocalSupabaseTopology(
      null as unknown as LocalSupabaseTopologyRuntime,
      harness.dependencies,
    );
    assert.deepEqual(failureResult, { failure: "docker" });
    assertAsyncResultThenShield(failureResult);

    const malformedHarness = createHarness(t);
    const malformedDependencies = {
      ...malformedHarness.dependencies,
      probePort: () => ({}),
    } as unknown as LocalSupabaseTopologyDependencies;
    const malformedResult = await verifyLocalSupabaseTopology(
      malformedHarness.runtime,
      malformedDependencies,
    );
    assert.deepEqual(malformedResult, { failure: "probe" });
    assertAsyncResultThenShield(malformedResult);

    const readyResult = await verifyLocalSupabaseTopology(
      harness.runtime,
      harness.dependencies,
    );
    assert.deepEqual(readyResult, { state: "ready" });
    assertAsyncResultThenShield(readyResult);
    assert.equal(thenCalls, 0);
  } finally {
    if (originalThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", originalThen);
    }
  }
});

test("accepts a native Engine only with explicit loopback bindings", async (t) => {
  const harness = createHarness(t, {
    addresses: [],
    bindingAddresses: ["127.0.0.1", "::1"],
    desktop: false,
  });

  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, harness.dependencies),
    { state: "ready" },
  );
  assert.deepEqual(
    harness.probes,
    expectedPorts.map((port) => ({ host: "127.0.0.1", port })),
  );
});

test("classifies only stable empty owned resources as absent", async (t) => {
  for (const [name, network] of [
    ["no network", { state: "absent" }],
    ["empty ready network", { attachedContainerIds: [], state: "ready" }],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t, {
        containerResults: [{ state: "absent" }],
        networkResults: [network],
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "absent" },
      );
      assert.deepEqual(harness.events, [
        "network",
        "containers",
        "network",
        "containers",
      ]);
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("rejects empty-resource races and foreign network attachments", async (t) => {
  for (const [name, networks] of [
    [
      "network appeared",
      [{ state: "absent" }, { attachedContainerIds: [], state: "ready" }],
    ],
    [
      "foreign attachment",
      [{ attachedContainerIds: ["f".repeat(64)], state: "ready" }],
    ],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t, {
        containerResults: [{ state: "absent" }],
        networkResults: networks,
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("fails closed on Docker inspection failures and malformed projections", async (t) => {
  for (const [name, networkResults, containerResults] of [
    ["network failure", [{ failure: "docker" }], undefined],
    ["network null", [null], undefined],
    [
      "network extra field",
      [{ attachedContainerIds: [], extra: true, state: "ready" }],
      undefined,
    ],
    ["container failure", undefined, [{ failure: "docker" }]],
    ["container null", undefined, [null]],
    [
      "container extra field",
      undefined,
      [{ containers: [], extra: true, state: "ready" }],
    ],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t, {
        ...(containerResults === undefined ? {} : { containerResults }),
        ...(networkResults === undefined ? {} : { networkResults }),
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { failure: "docker" },
      );
    });
  }

  await t.test("throwing inspector", async (t) => {
    const harness = createHarness(t);
    const runtime = {
      ...harness.runtime,
      docker: {
        inspectNetwork: () => {
          throw new Error("sensitive Docker failure");
        },
        inspectProjectContainers:
          harness.runtime.docker.inspectProjectContainers,
      },
    };
    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { failure: "docker" },
    );
  });
});

test("preserves authoritative unsafe Docker classifications", async (t) => {
  for (const [name, networkResults, containerResults] of [
    ["unsafe network", [{ state: "unsafe" }], undefined],
    ["unsafe containers", undefined, [{ state: "unsafe" }]],
    ["containers without network", [{ state: "absent" }], undefined],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t, {
        ...(containerResults === undefined ? {} : { containerResults }),
        ...(networkResults === undefined ? {} : { networkResults }),
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("requires the exact running service set", async (t) => {
  const identity = createRepositoryFixture(t);
  const canonical = canonicalContainers(identity);
  const variants: Array<readonly [string, LocalDockerProjectContainer[]]> = [];

  variants.push(["missing service", canonical.slice(0, -1)]);
  variants.push([
    "unexpected service",
    canonical.map((container, index) =>
      index === 0
        ? {
            ...container,
            name: `supabase_realtime_${identity.projectId}`,
          }
        : container,
    ),
  ]);
  for (const status of [
    "created",
    "dead",
    "exited",
    "paused",
    "removing",
    "restarting",
  ] as const) {
    variants.push([
      status,
      canonical.map((container, index) =>
        index === 0 ? { ...container, status } : container,
      ),
    ]);
  }

  for (const [name, containers] of variants) {
    await t.test(name, async () => {
      const harness = createHarness(t, {
        containerResults: [readyContainers(containers)],
        identity,
        networkResults: [readyNetwork(containers)],
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("requires one shared exact network and exact attachment membership", async (t) => {
  const identity = createRepositoryFixture(t);
  const canonical = canonicalContainers(identity);
  const variants: Array<
    readonly [
      string,
      LocalDockerProjectContainer[],
      LocalDockerNetworkInspection,
    ]
  > = [];

  variants.push([
    "second network",
    canonical.map((container, index) =>
      index === 0
        ? {
            ...container,
            networks: [
              ...container.networks,
              { id: "b".repeat(64), name: "foreign_network" },
            ],
          }
        : container,
    ),
    readyNetwork(canonical),
  ]);
  variants.push([
    "wrong network name",
    canonical.map((container, index) =>
      index === 0
        ? {
            ...container,
            networks: [{ id: dockerNetworkId, name: "foreign_network" }],
          }
        : container,
    ),
    readyNetwork(canonical),
  ]);
  variants.push([
    "missing network id",
    canonical.map((container, index) =>
      index === 0
        ? {
            ...container,
            networks: [{ id: null, name: identity.networkId }],
          }
        : container,
    ),
    readyNetwork(canonical),
  ]);
  variants.push([
    "mixed network ids",
    canonical.map((container, index) =>
      index === 0
        ? {
            ...container,
            networks: [{ id: "b".repeat(64), name: identity.networkId }],
          }
        : container,
    ),
    readyNetwork(canonical),
  ]);
  variants.push([
    "missing attachment",
    canonical,
    {
      attachedContainerIds: canonical.slice(1).map(({ id }) => id),
      state: "ready",
    },
  ]);
  variants.push([
    "foreign attachment",
    canonical,
    {
      attachedContainerIds: [...canonical.map(({ id }) => id), "f".repeat(64)],
      state: "ready",
    },
  ]);

  for (const [name, containers, network] of variants) {
    await t.test(name, async () => {
      const harness = createHarness(t, {
        containerResults: [readyContainers(containers)],
        identity,
        networkResults: [network],
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("requires exact per-service publication tuples", async (t) => {
  const identity = createRepositoryFixture(t);
  const canonical = canonicalContainers(identity);
  const changedPort = (
    containerIndex: number,
    change: (
      ports: readonly LocalDockerPublishedPort[],
    ) => readonly LocalDockerPublishedPort[],
  ): LocalDockerProjectContainer[] =>
    canonical.map((container, index) =>
      index === containerIndex
        ? { ...container, publishedPorts: change(container.publishedPorts) }
        : container,
    );
  const variants: Array<readonly [string, LocalDockerProjectContainer[]]> = [
    ["missing publication", changedPort(1, () => [])],
    [
      "wrong internal port",
      changedPort(1, (ports) =>
        ports.map((port) => ({ ...port, containerPort: 5_433 })),
      ),
    ],
    [
      "wrong host port",
      changedPort(1, (ports) =>
        ports.map((port) => ({ ...port, hostPort: localSupabaseApiPort })),
      ),
    ],
    [
      "wrong protocol",
      changedPort(1, (ports) =>
        ports.map((port) => ({ ...port, protocol: "udp" })),
      ),
    ],
    [
      "extra publication",
      changedPort(1, (ports) => [
        ...ports,
        {
          containerPort: 5_432,
          hostAddress: "127.0.0.1",
          hostPort: 55_000,
          protocol: "tcp",
        },
      ]),
    ],
    [
      "publication on private service",
      changedPort(0, () => [
        {
          containerPort: 9_999,
          hostAddress: "127.0.0.1",
          hostPort: 55_001,
          protocol: "tcp",
        },
      ]),
    ],
    [
      "missing IPv4 loopback",
      changedPort(1, (ports) =>
        ports
          .filter(({ hostAddress }) => hostAddress !== "127.0.0.1")
          .map((port) => ({ ...port, hostAddress: "::1" })),
      ),
    ],
    [
      "explicit LAN binding",
      changedPort(1, (ports) => [
        { ...ports[0]!, hostAddress: externalAddress },
      ]),
    ],
  ];

  for (const [name, containers] of variants) {
    await t.test(name, async () => {
      const harness = createHarness(t, {
        containerResults: [readyContainers(containers)],
        identity,
        networkResults: [readyNetwork(containers)],
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("never permits a native Engine wildcard binding", async (t) => {
  for (const wildcard of ["", "0.0.0.0", "::"]) {
    await t.test(wildcard || "empty address", async (t) => {
      const harness = createHarness(t, {
        bindingAddresses: ["127.0.0.1", wildcard],
        desktop: false,
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
      assert.deepEqual(harness.probes, []);
    });
  }
});

test("requires behavioral coverage for Docker Desktop wildcards", async (t) => {
  const noInterfaces = createHarness(t, { addresses: [] });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      noInterfaces.runtime,
      noInterfaces.dependencies,
    ),
    { state: "unsafe" },
  );
  assert.deepEqual(noInterfaces.probes, []);

  const externalReachable = createHarness(t, {
    probe: (host) => (host === "127.0.0.1" ? "reachable" : "reachable"),
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      externalReachable.runtime,
      externalReachable.dependencies,
    ),
    { state: "unsafe" },
  );

  const externalIndeterminate = createHarness(t, {
    probe: (host) => (host === "127.0.0.1" ? "reachable" : "indeterminate"),
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      externalIndeterminate.runtime,
      externalIndeterminate.dependencies,
    ),
    { state: "unsafe" },
  );

  const timeoutWithWitness = createHarness(t, {
    addresses: [externalIpv6Address, "2001:db8::11"],
    probe: (host) =>
      host === "127.0.0.1"
        ? "reachable"
        : host === externalIpv6Address
          ? "refused"
          : "timed-out",
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      timeoutWithWitness.runtime,
      timeoutWithWitness.dependencies,
    ),
    { state: "ready" },
  );

  const refusalCannotMaskIndeterminate = createHarness(t, {
    addresses: [externalIpv6Address, "2001:db8::11"],
    probe: (host) =>
      host === "127.0.0.1"
        ? "reachable"
        : host === externalIpv6Address
          ? "refused"
          : "indeterminate",
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      refusalCannotMaskIndeterminate.runtime,
      refusalCannotMaskIndeterminate.dependencies,
    ),
    { state: "unsafe" },
  );

  const missingPortWitness = createHarness(t, {
    addresses: [externalIpv6Address, "2001:db8::11"],
    probe: (host, port) =>
      host === "127.0.0.1"
        ? "reachable"
        : host === externalIpv6Address && port !== localSupabaseApiPort
          ? "refused"
          : "timed-out",
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      missingPortWitness.runtime,
      missingPortWitness.dependencies,
    ),
    { state: "unsafe" },
  );

  const wrongFamilyWitness = createHarness(t, {
    addresses: [externalAddress, externalIpv6Address],
    probe: (host) =>
      host === "127.0.0.1"
        ? "reachable"
        : host === externalAddress
          ? "refused"
          : "timed-out",
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      wrongFamilyWitness.runtime,
      wrongFamilyWitness.dependencies,
    ),
    { state: "unsafe" },
  );

  const emptyBindingNeedsBothFamilies = createHarness(t, {
    addresses: [externalIpv6Address],
    bindingAddresses: ["127.0.0.1", ""],
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      emptyBindingNeedsBothFamilies.runtime,
      emptyBindingNeedsBothFamilies.dependencies,
    ),
    { state: "unsafe" },
  );
});

test("requires every local endpoint to be conclusively reachable", async (t) => {
  for (const localResult of [
    "refused",
    "indeterminate",
    "timed-out",
  ] as const) {
    await t.test(localResult, async (t) => {
      const harness = createHarness(t, {
        probe: (host, port) =>
          host === "127.0.0.1" && port === localSupabaseApiPort
            ? localResult
            : host === "127.0.0.1"
              ? "reachable"
              : "refused",
      });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { state: "unsafe" },
      );
    });
  }
});

test("classifies malformed, throwing, and rejected probes", async (t) => {
  for (const [name, probe] of [
    ["malformed", async () => "foreign" as LocalSupabasePortProbeResult],
    [
      "throwing",
      () => {
        throw new Error("sensitive probe failure");
      },
    ],
    [
      "rejected",
      async () => {
        throw new Error("sensitive rejected probe");
      },
    ],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t, { probe });
      assert.deepEqual(
        await verifyLocalSupabaseTopology(
          harness.runtime,
          harness.dependencies,
        ),
        { failure: "probe" },
      );
    });
  }
});

test("contains rejected branded probe Promises before failing closed", async (t) => {
  class ProbePromise extends Promise<LocalSupabasePortProbeResult> {}
  for (const [name, rejectedPromise] of [
    [
      "own constructor",
      () => {
        const rejected = Promise.reject<LocalSupabasePortProbeResult>(
          new Error("credential-bearing own-constructor probe rejection"),
        );
        Object.defineProperty(rejected, "constructor", {
          configurable: true,
          value: Promise,
        });
        return rejected;
      },
    ],
    [
      "subclass",
      () =>
        new ProbePromise((_resolve, reject) => {
          reject(new Error("credential-bearing subclass probe rejection"));
        }),
    ],
    [
      "detached prototype",
      () => {
        const rejected = Promise.reject<LocalSupabasePortProbeResult>(
          new Error("credential-bearing detached-prototype probe rejection"),
        );
        Object.setPrototypeOf(rejected, null);
        return rejected;
      },
    ],
    [
      "thrown rejected Promise",
      () => {
        throw Promise.reject(
          new Error("credential-bearing thrown probe Promise rejection"),
        );
      },
    ],
  ] as const) {
    await t.test(name, async (t) => {
      const harness = createHarness(t);
      const dependencies = {
        ...harness.dependencies,
        probePort: rejectedPromise,
      } satisfies LocalSupabaseTopologyDependencies;

      assert.deepEqual(
        await verifyLocalSupabaseTopology(harness.runtime, dependencies),
        { failure: "probe" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
});

test("bounds, validates, deduplicates, and preserves scoped addresses", async (t) => {
  for (const addresses of [
    ["localhost"],
    ["127.0.0.2"],
    ["::1"],
    ["0.0.0.0"],
    Array.from({ length: 129 }, (_, index) => `192.0.2.${index % 255}`),
  ]) {
    const harness = createHarness(t, { addresses });
    assert.deepEqual(
      await verifyLocalSupabaseTopology(harness.runtime, harness.dependencies),
      { failure: "probe" },
    );
    assert.deepEqual(harness.probes, []);
  }

  const scoped = createHarness(t, {
    addresses: ["fe80::1%en0", externalAddress, "fe80::1%en0"],
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(scoped.runtime, scoped.dependencies),
    { state: "ready" },
  );
  assert.equal(
    scoped.probes.filter(({ host }) => host === "fe80::1%en0").length,
    expectedPorts.length,
  );
});

test("rejects topology changes while asynchronous probes are pending", async (t) => {
  const identity = createRepositoryFixture(t);
  const canonical = canonicalContainers(identity);
  const changed = clonedContainers(canonical);
  changed[0] = { ...changed[0]!, status: "exited" };
  const harness = createHarness(t, {
    containerResults: [readyContainers(canonical), readyContainers(changed)],
    identity,
    networkResults: [readyNetwork(canonical), readyNetwork(changed)],
  });

  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, harness.dependencies),
    { state: "unsafe" },
  );
  assert.equal(harness.probes.length, 8);
});

test("starts every probe before awaiting primitive results", async (t) => {
  const releases: ((result: LocalSupabasePortProbeResult) => void)[] = [];
  const harness = createHarness(t, {
    probe: () =>
      new Promise<LocalSupabasePortProbeResult>((resolve) => {
        releases.push(resolve);
      }),
  });

  const pendingVerification = verifyLocalSupabaseTopology(
    harness.runtime,
    harness.dependencies,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(harness.probes.length, expectedPorts.length * 2);
  assert.equal(releases.length, expectedPorts.length * 2);
  for (const [index, release] of releases.entries()) {
    release(index < expectedPorts.length ? "reachable" : "refused");
  }
  assert.deepEqual(await pendingVerification, { state: "ready" });
});

test("reports a failed final inspection instead of trusting the first snapshot", async (t) => {
  const identity = createRepositoryFixture(t);
  const canonical = canonicalContainers(identity);
  const harness = createHarness(t, {
    containerResults: [readyContainers(canonical), { failure: "docker" }],
    identity,
    networkResults: [readyNetwork(canonical)],
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, harness.dependencies),
    { failure: "docker" },
  );
});

test("gives identity drift precedence at every asynchronous boundary", async (t) => {
  const identity = createRepositoryFixture(t);
  let removed = false;
  const harness = createHarness(t, {
    identity,
    probe: (host) => {
      if (!removed) {
        removed = true;
        rmSync(path.join(identity.workdir, "package.json"));
      }
      return host === "127.0.0.1" ? "reachable" : "refused";
    },
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, harness.dependencies),
    { failure: "identity" },
  );

  await t.test("during inspection", async (t) => {
    const identity = createRepositoryFixture(t);
    const harness = createHarness(t, { identity });
    const runtime = {
      ...harness.runtime,
      docker: {
        inspectNetwork: () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return { failure: "docker" as const };
        },
        inspectProjectContainers:
          harness.runtime.docker.inspectProjectContainers,
      },
    };
    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { failure: "identity" },
    );
  });

  await t.test("during dependency snapshot", async (t) => {
    const identity = createRepositoryFixture(t);
    const harness = createHarness(t, { identity });
    const dependencies = {} as LocalSupabaseTopologyDependencies;
    Object.defineProperties(dependencies, {
      nonLoopbackAddresses: {
        get: () => {
          rmSync(path.join(identity.workdir, "package.json"));
          throw new Error("sensitive dependency failure");
        },
      },
      probePort: { value: harness.dependencies.probePort },
    });
    assert.deepEqual(
      await verifyLocalSupabaseTopology(harness.runtime, dependencies),
      { failure: "identity" },
    );
  });
});

test("gives identity drift precedence over malformed runtime getters", async (t) => {
  for (const runtimePart of ["desktop", "docker", "inspectNetwork"] as const) {
    await t.test(runtimePart, async (t) => {
      const identity = createRepositoryFixture(t);
      const harness = createHarness(t, { identity });
      const invalidateIdentity = (): void => {
        rmSync(path.join(identity.workdir, "package.json"));
      };
      const docker = {} as LocalSupabaseTopologyRuntime["docker"];
      Object.defineProperties(docker, {
        inspectNetwork: {
          enumerable: true,
          get: () => {
            if (runtimePart === "inspectNetwork") invalidateIdentity();
            return runtimePart === "inspectNetwork"
              ? null
              : harness.runtime.docker.inspectNetwork;
          },
        },
        inspectProjectContainers: {
          enumerable: true,
          value: harness.runtime.docker.inspectProjectContainers,
        },
      });
      const runtime = {} as LocalSupabaseTopologyRuntime;
      Object.defineProperties(runtime, {
        desktop: {
          enumerable: true,
          get: () => {
            if (runtimePart === "desktop") invalidateIdentity();
            return runtimePart === "desktop" ? "yes" : true;
          },
        },
        docker: {
          enumerable: true,
          get: () => {
            if (runtimePart === "docker") invalidateIdentity();
            return runtimePart === "docker" ? null : docker;
          },
        },
        identity: { enumerable: true, value: identity },
      });

      assert.deepEqual(
        await verifyLocalSupabaseTopology(runtime, harness.dependencies),
        { failure: "identity" },
      );
    });
  }
});

test("rejects interface-set changes across asynchronous probes", async (t) => {
  const harness = createHarness(t);
  let addressInvocation = 0;
  const dependencies: LocalSupabaseTopologyDependencies = {
    ...harness.dependencies,
    nonLoopbackAddresses: () => {
      addressInvocation += 1;
      return addressInvocation === 1
        ? [externalAddress]
        : [externalAddress, "198.51.100.20"];
    },
  };

  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, dependencies),
    { state: "unsafe" },
  );
  assert.equal(addressInvocation, 2);
  assert.deepEqual(harness.probes, [
    ...expectedPorts.map((port) => ({ host: "127.0.0.1", port })),
    ...expectedPorts.map((port) => ({ host: externalAddress, port })),
  ]);
});

test("captures accessor-backed collection snapshots once", async (t) => {
  await t.test("network attachments", async (t) => {
    const harness = createHarness(t);
    const propertyReads: number[] = [];
    const lengthReads: Array<{ count: number }> = [];
    const runtime: LocalSupabaseTopologyRuntime = {
      ...harness.runtime,
      docker: {
        ...harness.runtime.docker,
        inspectNetwork: () => {
          const propertyRead = { count: 0 };
          const lengthRead = { count: 0 };
          propertyReads.push(0);
          lengthReads.push(lengthRead);
          const target = [
            ...harness.containers.map(({ id }) => id),
            ...Array.from({ length: 57 }, (_, index) =>
              (index + 9).toString(16).padStart(64, "0"),
            ),
          ];
          const attachments = lengthSwappingArray(
            target,
            harness.containers.length,
            lengthRead,
          );
          const projection = { state: "ready" } as Record<string, unknown>;
          Object.defineProperty(projection, "attachedContainerIds", {
            enumerable: true,
            get: () => {
              propertyRead.count += 1;
              propertyReads[propertyReads.length - 1] = propertyRead.count;
              return attachments;
            },
          });
          return projection as unknown as LocalDockerNetworkInspection;
        },
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { state: "ready" },
    );
    assert.deepEqual(propertyReads, [1, 1]);
    assert.deepEqual(
      lengthReads.map(({ count }) => count),
      [1, 1],
    );
  });

  await t.test("project containers", async (t) => {
    const harness = createHarness(t);
    const propertyReads: number[] = [];
    const lengthReads: Array<{ count: number }> = [];
    const extras = Array.from({ length: 57 }, (_, index) => ({
      id: (index + 9).toString(16).padStart(64, "0"),
      name: `foreign_${index}`,
      networks: [{ id: dockerNetworkId, name: harness.identity.networkId }],
      publishedPorts: [],
      status: "running" as const,
    }));
    const runtime: LocalSupabaseTopologyRuntime = {
      ...harness.runtime,
      docker: {
        ...harness.runtime.docker,
        inspectProjectContainers: () => {
          const propertyRead = { count: 0 };
          const lengthRead = { count: 0 };
          propertyReads.push(0);
          lengthReads.push(lengthRead);
          const containers = lengthSwappingArray(
            [...harness.containers, ...extras],
            harness.containers.length,
            lengthRead,
          );
          const projection = { state: "ready" } as Record<string, unknown>;
          Object.defineProperty(projection, "containers", {
            enumerable: true,
            get: () => {
              propertyRead.count += 1;
              propertyReads[propertyReads.length - 1] = propertyRead.count;
              return containers;
            },
          });
          return projection as unknown as LocalDockerContainerInspection;
        },
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { state: "ready" },
    );
    assert.deepEqual(propertyReads, [1, 1]);
    assert.deepEqual(
      lengthReads.map(({ count }) => count),
      [1, 1],
    );
  });

  await t.test("nested networks", async (t) => {
    const harness = createHarness(t);
    const propertyReads: number[] = [];
    const lengthReads: Array<{ count: number }> = [];
    const runtime: LocalSupabaseTopologyRuntime = {
      ...harness.runtime,
      docker: {
        ...harness.runtime.docker,
        inspectProjectContainers: () => {
          const containers = clonedContainers(harness.containers);
          const propertyRead = { count: 0 };
          const lengthRead = { count: 0 };
          propertyReads.push(0);
          lengthReads.push(lengthRead);
          const networks = lengthSwappingArray(
            [
              ...containers[0]!.networks,
              ...Array.from({ length: 16 }, (_, index) => ({
                id: (index + 20).toString(16).padStart(64, "0"),
                name: `foreign_${index}`,
              })),
            ],
            1,
            lengthRead,
          );
          Object.defineProperty(containers[0], "networks", {
            enumerable: true,
            get: () => {
              propertyRead.count += 1;
              propertyReads[propertyReads.length - 1] = propertyRead.count;
              return networks;
            },
          });
          return readyContainers(containers);
        },
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { state: "ready" },
    );
    assert.deepEqual(propertyReads, [1, 1]);
    assert.deepEqual(
      lengthReads.map(({ count }) => count),
      [1, 1],
    );
  });

  await t.test("nested published ports", async (t) => {
    const harness = createHarness(t);
    const propertyReads: number[] = [];
    const lengthReads: Array<{ count: number }> = [];
    const runtime: LocalSupabaseTopologyRuntime = {
      ...harness.runtime,
      docker: {
        ...harness.runtime.docker,
        inspectProjectContainers: () => {
          const containers = clonedContainers(harness.containers);
          const propertyRead = { count: 0 };
          const lengthRead = { count: 0 };
          propertyReads.push(0);
          lengthReads.push(lengthRead);
          const ports = lengthSwappingArray(
            [
              ...containers[1]!.publishedPorts,
              ...Array.from({ length: 15 }, (_, index) => ({
                containerPort: 5_432,
                hostAddress: `192.0.2.${index + 1}`,
                hostPort: localSupabaseDatabasePort,
                protocol: "tcp" as const,
              })),
            ],
            containers[1]!.publishedPorts.length,
            lengthRead,
          );
          Object.defineProperty(containers[1], "publishedPorts", {
            enumerable: true,
            get: () => {
              propertyRead.count += 1;
              propertyReads[propertyReads.length - 1] = propertyRead.count;
              return ports;
            },
          });
          return readyContainers(containers);
        },
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { state: "ready" },
    );
    assert.deepEqual(propertyReads, [1, 1]);
    assert.deepEqual(
      lengthReads.map(({ count }) => count),
      [1, 1],
    );
  });

  await t.test("host interfaces", async (t) => {
    const harness = createHarness(t);
    const lengthReads: Array<{ count: number }> = [];
    const dependencies: LocalSupabaseTopologyDependencies = {
      ...harness.dependencies,
      nonLoopbackAddresses: () => {
        const lengthRead = { count: 0 };
        lengthReads.push(lengthRead);
        return lengthSwappingArray(
          [
            externalIpv6Address,
            ...Array.from(
              { length: 128 },
              (_, index) => `2001:db8::${index + 1}`,
            ),
          ],
          1,
          lengthRead,
        );
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(harness.runtime, dependencies),
      { state: "ready" },
    );
    assert.deepEqual(
      lengthReads.map(({ count }) => count),
      [1, 1],
    );
    assert.equal(harness.probes.length, expectedPorts.length * 2);
  });
});

test("rejects oversized collection snapshots before reading entries", async (t) => {
  await t.test("Docker projection", async (t) => {
    const harness = createHarness(t);
    let indexedReads = 0;
    const oversized = new Proxy([] as string[], {
      get(target, property, receiver) {
        if (property === "length") return 65;
        if (typeof property === "string" && /^\d+$/u.test(property)) {
          indexedReads += 1;
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const runtime: LocalSupabaseTopologyRuntime = {
      ...harness.runtime,
      docker: {
        ...harness.runtime.docker,
        inspectNetwork: () => ({
          attachedContainerIds: oversized,
          state: "ready",
        }),
      },
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(runtime, harness.dependencies),
      { failure: "docker" },
    );
    assert.equal(indexedReads, 0);
  });

  await t.test("host interfaces", async (t) => {
    const harness = createHarness(t);
    let indexedReads = 0;
    const oversized = new Proxy([] as string[], {
      get(target, property, receiver) {
        if (property === "length") return 129;
        if (typeof property === "string" && /^\d+$/u.test(property)) {
          indexedReads += 1;
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const dependencies: LocalSupabaseTopologyDependencies = {
      ...harness.dependencies,
      nonLoopbackAddresses: () => oversized,
    };

    assert.deepEqual(
      await verifyLocalSupabaseTopology(harness.runtime, dependencies),
      { failure: "probe" },
    );
    assert.equal(indexedReads, 0);
    assert.deepEqual(harness.probes, []);
  });
});

test("snapshots dependencies once and invokes them behind an inert receiver", async (t) => {
  const harness = createHarness(t, { bindingAddresses: ["127.0.0.1"] });
  const reads = { addressInvocations: 0, addresses: 0, probe: 0 };
  let receiverIsInert = true;
  const dependencies = {} as LocalSupabaseTopologyDependencies;
  Object.defineProperties(dependencies, {
    nonLoopbackAddresses: {
      get: () => {
        reads.addresses += 1;
        return function (this: unknown): readonly string[] {
          reads.addressInvocations += 1;
          receiverIsInert =
            receiverIsInert &&
            typeof this === "object" &&
            this !== null &&
            Object.getPrototypeOf(this) === null &&
            Object.isFrozen(this);
          return [externalAddress, externalAddress];
        };
      },
    },
    probePort: {
      get: () => {
        reads.probe += 1;
        return async function (
          this: unknown,
          host: string,
        ): Promise<LocalSupabasePortProbeResult> {
          receiverIsInert =
            receiverIsInert &&
            typeof this === "object" &&
            this !== null &&
            Object.getPrototypeOf(this) === null &&
            Object.isFrozen(this);
          return host === "127.0.0.1" ? "reachable" : "refused";
        };
      },
    },
  });

  assert.deepEqual(
    await verifyLocalSupabaseTopology(harness.runtime, dependencies),
    { state: "ready" },
  );
  assert.deepEqual(reads, {
    addressInvocations: 2,
    addresses: 1,
    probe: 1,
  });
  assert.equal(receiverIsInert, true);
});

test("contains rejected values across address dependency boundaries", async (t) => {
  const envelopeHarness = createHarness(t);
  const dependencyEnvelope = Promise.reject(
    new Error("credential-bearing dependencies envelope rejection"),
  ) as Promise<never> & LocalSupabaseTopologyDependencies;
  Object.defineProperties(dependencyEnvelope, {
    nonLoopbackAddresses: {
      value: envelopeHarness.dependencies.nonLoopbackAddresses,
    },
    probePort: { value: envelopeHarness.dependencies.probePort },
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      envelopeHarness.runtime,
      dependencyEnvelope,
    ),
    { state: "ready" },
  );

  const returnedHarness = createHarness(t);
  for (const suppliedAddresses of [
    () =>
      Promise.reject(new Error("credential-bearing address return rejection")),
    () => [
      Promise.reject(new Error("credential-bearing address entry rejection")),
    ],
    () =>
      new Proxy([] as string[], {
        get: (target, property, receiver) =>
          property === "length"
            ? Promise.reject(
                new Error("credential-bearing address length rejection"),
              )
            : (Reflect.get(target, property, receiver) as unknown),
      }),
  ]) {
    const dependencies = {
      ...returnedHarness.dependencies,
      nonLoopbackAddresses: suppliedAddresses,
    } as unknown as LocalSupabaseTopologyDependencies;
    assert.deepEqual(
      await verifyLocalSupabaseTopology(returnedHarness.runtime, dependencies),
      { failure: "probe" },
    );
  }

  const getterHarness = createHarness(t);
  const getterDependencies = Object.create(null) as object;
  Object.defineProperties(getterDependencies, {
    nonLoopbackAddresses: {
      get: () =>
        Promise.reject(
          new Error("credential-bearing address dependency rejection"),
        ),
    },
    probePort: {
      get: () => {
        throw Promise.reject(
          new Error("credential-bearing probe dependency rejection"),
        );
      },
    },
  });
  assert.deepEqual(
    await verifyLocalSupabaseTopology(
      getterHarness.runtime,
      getterDependencies as LocalSupabaseTopologyDependencies,
    ),
    { failure: "probe" },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("uses exact Docker receivers and snapshots runtime methods once", async (t) => {
  const identity = createRepositoryFixture(t);
  const containers = canonicalContainers(identity, ["127.0.0.1"]);
  const reads = { containers: 0, docker: 0, network: 0 };
  let receiverIsExact = true;
  const docker = {} as LocalSupabaseTopologyRuntime["docker"];
  Object.defineProperties(docker, {
    inspectNetwork: {
      get: () => {
        reads.network += 1;
        return function (this: unknown): LocalDockerNetworkInspection {
          receiverIsExact = receiverIsExact && this === docker;
          return readyNetwork(containers);
        };
      },
    },
    inspectProjectContainers: {
      get: () => {
        reads.containers += 1;
        return function (this: unknown): LocalDockerContainerInspection {
          receiverIsExact = receiverIsExact && this === docker;
          return readyContainers(containers);
        };
      },
    },
  });
  const runtime = {} as LocalSupabaseTopologyRuntime;
  Object.defineProperties(runtime, {
    desktop: { value: false },
    docker: {
      get: () => {
        reads.docker += 1;
        return docker;
      },
    },
    identity: { value: identity },
  });
  const dependencies: LocalSupabaseTopologyDependencies = {
    nonLoopbackAddresses: () => [],
    probePort: async () => "reachable",
  };

  assert.deepEqual(await verifyLocalSupabaseTopology(runtime, dependencies), {
    state: "ready",
  });
  assert.deepEqual(reads, { containers: 1, docker: 1, network: 1 });
  assert.equal(receiverIsExact, true);
});

test("keeps the topology contract aligned with tracked Supabase config", () => {
  const configuration = readFileSync(
    new URL("../../supabase/config.toml", import.meta.url),
    "utf8",
  );
  for (const [section, port] of [
    ["api", localSupabaseApiPort],
    ["db", localSupabaseDatabasePort],
    ["studio", localSupabaseStudioPort],
    ["local_smtp", localSupabaseSmtpPort],
  ] as const) {
    assert.match(
      configuration,
      new RegExp(`\\[${section}\\][\\s\\S]*?^port = ${port}$`, "mu"),
    );
  }
  for (const section of ["api", "auth", "storage", "studio", "local_smtp"]) {
    assert.match(
      configuration,
      new RegExp(`\\[${section}\\]\\nenabled = true$`, "mu"),
    );
  }
  for (const section of [
    "analytics",
    "db.pooler",
    "edge_runtime",
    "realtime",
    "storage.s3_protocol",
    "storage.vector",
  ]) {
    assert.match(
      configuration,
      new RegExp(
        `\\[${section.replace(".", "\\.")}\\]\\nenabled = false$`,
        "mu",
      ),
    );
  }
});

test("uses libuv-compatible platform-specific IPv6 zones", () => {
  const entry: NetworkInterfaceInfo = {
    address: "fe80::1%stale-zone",
    cidr: "fe80::1/64",
    family: "IPv6",
    internal: false,
    mac: "00:00:00:00:00:00",
    netmask: "ffff:ffff:ffff:ffff::",
    scopeid: 14,
  };

  assert.deepEqual(listNonLoopbackAddresses({ en0: [entry] }, "darwin"), [
    "fe80::1%en0",
  ]);
  assert.deepEqual(listNonLoopbackAddresses({ eth0: [entry] }, "linux"), [
    "fe80::1%eth0",
  ]);
  assert.deepEqual(
    listNonLoopbackAddresses({ "Ethernet 7": [entry] }, "win32"),
    ["fe80::1%14"],
  );
});

test("system helpers fail closed on invalid direct probe targets", async () => {
  assert.deepEqual(
    await probeTcpPort("localhost", localSupabaseApiPort),
    "indeterminate",
  );
  assert.deepEqual(await probeTcpPort("127.0.0.1", 0), "indeterminate");
  const addresses = listNonLoopbackAddresses();
  assert.equal(Array.isArray(addresses), true);
  assert.equal(Object.isFrozen(addresses), true);
});
