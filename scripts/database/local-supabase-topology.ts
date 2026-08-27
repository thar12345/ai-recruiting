import { createConnection, isIP } from "node:net";
import { networkInterfaces, platform as hostPlatform } from "node:os";

import type {
  LocalDockerContainerInspection,
  LocalDockerContainerNetwork,
  LocalDockerContainerStatus,
  LocalDockerProjectContainer,
  LocalDockerPublishedPort,
} from "./local-docker-containers.js";
import type { LocalDockerNetworkInspection } from "./local-docker-network.js";
import {
  freezeLocalSupabaseAsyncResult,
  observeLocalSupabaseAsyncValue,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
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

const probeTimeoutMilliseconds = 1_000;
const maximumNonLoopbackAddresses = 128;
const fullDockerIdPattern = /^[a-f0-9]{64}$/u;
const dockerNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const loopbackAddresses = new Set(["127.0.0.1", "::1"]);
const wildcardAddresses = new Set(["", "0.0.0.0", "::"]);
const expectedHostPorts = Object.freeze([
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseStudioPort,
  localSupabaseSmtpPort,
]);
const knownContainerStatuses = new Set<LocalDockerContainerStatus>([
  "created",
  "dead",
  "exited",
  "paused",
  "removing",
  "restarting",
  "running",
]);
const knownPortProtocols = new Set(["sctp", "tcp", "udp"]);
const refusedSocketCodes = new Set(["ECONNREFUSED"]);
const absentResult = freezeLocalSupabaseAsyncResult({
  state: "absent" as const,
});
const readyResult = freezeLocalSupabaseAsyncResult({ state: "ready" as const });
const unsafeResult = freezeLocalSupabaseAsyncResult({
  state: "unsafe" as const,
});

export type LocalSupabasePortProbeResult =
  "indeterminate" | "reachable" | "refused" | "timed-out";

export interface LocalSupabaseTopologyDependencies {
  readonly nonLoopbackAddresses: () => readonly string[];
  readonly probePort: (
    host: string,
    port: number,
  ) => Promise<LocalSupabasePortProbeResult>;
}

export interface LocalSupabaseTopologyRuntime {
  readonly desktop: boolean;
  readonly docker: {
    readonly inspectNetwork: () => LocalDockerNetworkInspection;
    readonly inspectProjectContainers: () => LocalDockerContainerInspection;
  };
  readonly identity: LocalSupabaseIdentity;
}

export type LocalSupabaseTopologyVerification =
  | { readonly failure: "docker" | "identity" | "probe" }
  | { readonly state: "absent" | "ready" | "unsafe" };

interface CapturedRuntime {
  readonly desktop: boolean;
  readonly identity: LocalSupabaseIdentity;
  readonly inspectNetwork: () => unknown;
  readonly inspectProjectContainers: () => unknown;
}

type NetworkProjection =
  | { readonly kind: "absent" }
  | { readonly kind: "unsafe" }
  | {
      readonly attachedContainerIds: readonly string[];
      readonly kind: "ready";
    }
  | { readonly kind: "failure" };

type ContainerProjection =
  | { readonly kind: "absent" }
  | { readonly kind: "unsafe" }
  | {
      readonly containers: readonly LocalDockerProjectContainer[];
      readonly kind: "ready";
    }
  | { readonly kind: "failure" };

interface TopologySnapshot {
  readonly signature: string;
  readonly state: "absent" | "ready" | "unsafe";
  readonly wildcardRequirements: readonly WildcardRequirement[];
}

interface WildcardRequirement {
  readonly family: 4 | 6;
  readonly hostPort: number;
}

type SnapshotResult =
  | { readonly failure: "docker" | "identity" }
  | { readonly snapshot: TopologySnapshot };

function failure(
  value: "docker" | "identity" | "probe",
): LocalSupabaseTopologyVerification {
  return freezeLocalSupabaseAsyncResult({ failure: value });
}

function sortedKeys(value: object): readonly string[] | null {
  try {
    return Object.freeze(Object.keys(value).sort());
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function keysMatch(
  keys: readonly string[] | null,
  expected: readonly string[],
): boolean {
  return (
    keys !== null &&
    keys.length === expected.length &&
    expected.every((key, index) => keys[index] === key)
  );
}

function capturedArray(
  value: unknown,
  maximumLength: number,
): readonly unknown[] | null {
  try {
    sinkRejectedLocalSupabasePromise(value);
    if (!Array.isArray(value)) return null;
    const length: unknown = Reflect.get(value, "length");
    sinkRejectedLocalSupabasePromise(length);
    if (
      typeof length !== "number" ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > maximumLength
    ) {
      return null;
    }
    const entries: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const entry: unknown = Reflect.get(value, String(index));
      sinkRejectedLocalSupabasePromise(entry);
      entries.push(entry);
    }
    return Object.freeze(entries);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sameStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function identityMatchesResolved(identity: LocalSupabaseIdentity): boolean {
  try {
    const resolved = resolveLocalSupabaseIdentity(identity.workdir);
    return (
      identity.networkId === resolved.networkId &&
      identity.projectId === resolved.projectId &&
      identity.workdir === resolved.workdir
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function ownedIdentity(value: unknown): LocalSupabaseIdentity | null {
  if (!isRecord(value)) return null;
  try {
    const networkId = value.networkId;
    const projectId = value.projectId;
    const workdir = value.workdir;
    if (
      typeof networkId !== "string" ||
      typeof projectId !== "string" ||
      typeof workdir !== "string"
    ) {
      return null;
    }
    const identity: LocalSupabaseIdentity = Object.freeze({
      networkId,
      projectId,
      workdir,
    });
    return identityMatchesResolved(identity) ? identity : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function captureRuntime(
  value: LocalSupabaseTopologyRuntime,
):
  | { readonly failure: "docker" | "identity" }
  | { readonly runtime: CapturedRuntime } {
  let identity: LocalSupabaseIdentity | null = null;
  try {
    identity = ownedIdentity(value.identity);
    if (identity === null) return { failure: "identity" };
    const capturedIdentity = identity;
    const shapeFailure = (): { readonly failure: "docker" | "identity" } => ({
      failure: identityMatchesResolved(capturedIdentity)
        ? "docker"
        : "identity",
    });
    const desktop = value.desktop;
    const docker = value.docker;
    if (typeof desktop !== "boolean" || !isRecord(docker)) {
      return shapeFailure();
    }
    const inspectNetwork = docker.inspectNetwork;
    const inspectProjectContainers = docker.inspectProjectContainers;
    if (
      typeof inspectNetwork !== "function" ||
      typeof inspectProjectContainers !== "function"
    ) {
      return shapeFailure();
    }
    if (!identityMatchesResolved(identity)) return { failure: "identity" };
    return {
      runtime: Object.freeze({
        desktop,
        identity,
        inspectNetwork: () => Reflect.apply(inspectNetwork, docker, []),
        inspectProjectContainers: () =>
          Reflect.apply(inspectProjectContainers, docker, []),
      }),
    };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return {
      failure:
        identity !== null && !identityMatchesResolved(identity)
          ? "identity"
          : "docker",
    };
  }
}

function capturedNetwork(value: unknown): NetworkProjection | null {
  if (!isRecord(value)) return null;
  const keys = sortedKeys(value);
  if (keysMatch(keys, ["failure"])) {
    const failure = value.failure;
    return failure === "docker" ? { kind: "failure" } : null;
  }
  const state = value.state;
  if (keysMatch(keys, ["state"])) {
    return state === "absent" || state === "unsafe" ? { kind: state } : null;
  }
  const rawAttachedContainerIds = value.attachedContainerIds;
  if (
    !keysMatch(keys, ["attachedContainerIds", "state"]) ||
    state !== "ready"
  ) {
    return null;
  }
  const attachedContainerIds = capturedArray(rawAttachedContainerIds, 64);
  if (
    attachedContainerIds === null ||
    attachedContainerIds.some(
      (id): boolean => typeof id !== "string" || !fullDockerIdPattern.test(id),
    ) ||
    new Set(attachedContainerIds).size !== attachedContainerIds.length
  ) {
    return null;
  }
  const validatedContainerIds = attachedContainerIds as readonly string[];
  return {
    attachedContainerIds: Object.freeze([...validatedContainerIds].sort()),
    kind: "ready",
  };
}

function capturedNetworks(
  value: unknown,
): readonly LocalDockerContainerNetwork[] | null {
  const entries = capturedArray(value, 16);
  if (entries === null) return null;
  const networks: LocalDockerContainerNetwork[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const network of entries) {
    if (!isRecord(network)) return null;
    const keys = sortedKeys(network);
    let id: unknown;
    let name: unknown;
    try {
      id = network.id;
      name = network.name;
    } catch (caught) {
      sinkRejectedLocalSupabasePromise(caught);
      return null;
    }
    if (
      !keysMatch(keys, ["id", "name"]) ||
      !(
        id === null ||
        (typeof id === "string" && fullDockerIdPattern.test(id))
      ) ||
      typeof name !== "string" ||
      !dockerNamePattern.test(name) ||
      names.has(name) ||
      (id !== null && ids.has(id))
    ) {
      return null;
    }
    names.add(name);
    if (id !== null) ids.add(id);
    networks.push(Object.freeze({ id, name }));
  }
  networks.sort((left, right) =>
    left.name === right.name
      ? compareStrings(left.id ?? "", right.id ?? "")
      : compareStrings(left.name, right.name),
  );
  return Object.freeze(networks);
}

function validPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= 65_535
  );
}

function capturedPorts(
  value: unknown,
): readonly LocalDockerPublishedPort[] | null {
  const entries = capturedArray(value, 16);
  if (entries === null) return null;
  const ports: LocalDockerPublishedPort[] = [];
  const seen = new Set<string>();
  for (const port of entries) {
    if (!isRecord(port)) return null;
    const keys = sortedKeys(port);
    let containerPort: unknown;
    let hostAddress: unknown;
    let hostPort: unknown;
    let protocol: unknown;
    try {
      containerPort = port.containerPort;
      hostAddress = port.hostAddress;
      hostPort = port.hostPort;
      protocol = port.protocol;
    } catch (caught) {
      sinkRejectedLocalSupabasePromise(caught);
      return null;
    }
    if (
      !keysMatch(keys, [
        "containerPort",
        "hostAddress",
        "hostPort",
        "protocol",
      ]) ||
      !validPort(containerPort) ||
      typeof hostAddress !== "string" ||
      (hostAddress.length > 0 && isIP(hostAddress) === 0) ||
      !validPort(hostPort) ||
      typeof protocol !== "string" ||
      !knownPortProtocols.has(protocol)
    ) {
      return null;
    }
    const key = `${containerPort}\0${protocol}\0${hostAddress}\0${hostPort}`;
    if (seen.has(key)) return null;
    seen.add(key);
    ports.push(
      Object.freeze({
        containerPort,
        hostAddress,
        hostPort,
        protocol: protocol as LocalDockerPublishedPort["protocol"],
      }),
    );
  }
  ports.sort(
    (left, right) =>
      left.containerPort - right.containerPort ||
      compareStrings(left.protocol, right.protocol) ||
      compareStrings(left.hostAddress, right.hostAddress) ||
      left.hostPort - right.hostPort,
  );
  return Object.freeze(ports);
}

function capturedContainer(value: unknown): LocalDockerProjectContainer | null {
  if (!isRecord(value)) return null;
  const keys = sortedKeys(value);
  let id: unknown;
  let name: unknown;
  let rawNetworks: unknown;
  let rawPublishedPorts: unknown;
  let status: unknown;
  try {
    id = value.id;
    name = value.name;
    rawNetworks = value.networks;
    rawPublishedPorts = value.publishedPorts;
    status = value.status;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
  if (
    !keysMatch(keys, ["id", "name", "networks", "publishedPorts", "status"]) ||
    typeof id !== "string" ||
    !fullDockerIdPattern.test(id) ||
    typeof name !== "string" ||
    !dockerNamePattern.test(name) ||
    typeof status !== "string" ||
    !knownContainerStatuses.has(status as LocalDockerContainerStatus)
  ) {
    return null;
  }
  const networks = capturedNetworks(rawNetworks);
  const publishedPorts = capturedPorts(rawPublishedPorts);
  return networks === null || publishedPorts === null
    ? null
    : Object.freeze({
        id,
        name,
        networks,
        publishedPorts,
        status: status as LocalDockerContainerStatus,
      });
}

function capturedContainers(value: unknown): ContainerProjection | null {
  if (!isRecord(value)) return null;
  const keys = sortedKeys(value);
  if (keysMatch(keys, ["failure"])) {
    const inspectionFailure = value.failure;
    return inspectionFailure === "docker" ? { kind: "failure" } : null;
  }
  const state = value.state;
  if (keysMatch(keys, ["state"])) {
    return state === "absent" || state === "unsafe" ? { kind: state } : null;
  }
  const rawContainers = value.containers;
  if (!keysMatch(keys, ["containers", "state"]) || state !== "ready") {
    return null;
  }
  const entries = capturedArray(rawContainers, 64);
  if (entries === null) return null;
  const containers: LocalDockerProjectContainer[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const value_ of entries) {
    const container = capturedContainer(value_);
    if (
      container === null ||
      ids.has(container.id) ||
      names.has(container.name)
    ) {
      return null;
    }
    ids.add(container.id);
    names.add(container.name);
    containers.push(container);
  }
  containers.sort((left, right) => compareStrings(left.id, right.id));
  return { containers: Object.freeze(containers), kind: "ready" };
}

function expectedServices(
  projectId: string,
): ReadonlyMap<
  string,
  { readonly containerPort: number; readonly hostPort: number } | null
> {
  return new Map([
    [`supabase_auth_${projectId}`, null],
    [
      `supabase_db_${projectId}`,
      { containerPort: 5_432, hostPort: localSupabaseDatabasePort },
    ],
    [
      `supabase_inbucket_${projectId}`,
      { containerPort: 8_025, hostPort: localSupabaseSmtpPort },
    ],
    [
      `supabase_kong_${projectId}`,
      { containerPort: 8_000, hostPort: localSupabaseApiPort },
    ],
    [`supabase_pg_meta_${projectId}`, null],
    [`supabase_rest_${projectId}`, null],
    [`supabase_storage_${projectId}`, null],
    [
      `supabase_studio_${projectId}`,
      { containerPort: 3_000, hostPort: localSupabaseStudioPort },
    ],
  ]);
}

function portsMatch(
  ports: readonly LocalDockerPublishedPort[],
  expected: {
    readonly containerPort: number;
    readonly hostPort: number;
  } | null,
): {
  readonly matches: boolean;
  readonly wildcardFamilies: readonly (4 | 6)[];
} {
  if (expected === null) {
    return {
      matches: ports.length === 0,
      wildcardFamilies: Object.freeze([]),
    };
  }
  const addresses = new Set<string>();
  for (const port of ports) {
    if (
      port.containerPort !== expected.containerPort ||
      port.hostPort !== expected.hostPort ||
      port.protocol !== "tcp" ||
      addresses.has(port.hostAddress) ||
      (!loopbackAddresses.has(port.hostAddress) &&
        !wildcardAddresses.has(port.hostAddress))
    ) {
      return { matches: false, wildcardFamilies: Object.freeze([]) };
    }
    addresses.add(port.hostAddress);
  }
  const wildcardFamilies = new Set<4 | 6>();
  if (addresses.has("") || addresses.has("0.0.0.0")) {
    wildcardFamilies.add(4);
  }
  if (addresses.has("") || addresses.has("::")) {
    wildcardFamilies.add(6);
  }
  return {
    matches: addresses.has("127.0.0.1"),
    wildcardFamilies: Object.freeze(
      [...wildcardFamilies].sort((left, right) => left - right),
    ),
  };
}

function exactReadyTopology(
  network: Extract<NetworkProjection, { readonly kind: "ready" }>,
  containers: Extract<ContainerProjection, { readonly kind: "ready" }>,
  identity: LocalSupabaseIdentity,
): {
  readonly matches: boolean;
  readonly wildcardRequirements: readonly WildcardRequirement[];
} {
  const services = expectedServices(identity.projectId);
  if (containers.containers.length !== services.size) {
    return { matches: false, wildcardRequirements: Object.freeze([]) };
  }
  const networkIds = new Set<string>();
  const wildcardRequirements: WildcardRequirement[] = [];
  for (const container of containers.containers) {
    const expected = services.get(container.name);
    if (
      expected === undefined ||
      container.status !== "running" ||
      container.networks.length !== 1 ||
      container.networks[0]?.name !== identity.networkId ||
      container.networks[0]?.id === null ||
      container.networks[0]?.id === undefined
    ) {
      return { matches: false, wildcardRequirements: Object.freeze([]) };
    }
    networkIds.add(container.networks[0].id);
    const ports = portsMatch(container.publishedPorts, expected);
    if (!ports.matches) {
      return { matches: false, wildcardRequirements: Object.freeze([]) };
    }
    if (expected !== null) {
      for (const family of ports.wildcardFamilies) {
        wildcardRequirements.push(
          Object.freeze({ family, hostPort: expected.hostPort }),
        );
      }
    }
  }
  const containerIds = containers.containers.map(({ id }) => id).sort();
  return {
    matches:
      networkIds.size === 1 &&
      sameStrings(network.attachedContainerIds, containerIds),
    wildcardRequirements: Object.freeze(
      wildcardRequirements.sort(
        (left, right) =>
          left.hostPort - right.hostPort || left.family - right.family,
      ),
    ),
  };
}

function snapshotSignature(
  network: NetworkProjection,
  containers: ContainerProjection,
): string {
  return JSON.stringify({ containers, network });
}

function inspectTopology(runtime: CapturedRuntime): SnapshotResult {
  try {
    const network = capturedNetwork(runtime.inspectNetwork());
    if (!identityMatchesResolved(runtime.identity)) {
      return { failure: "identity" };
    }
    if (network === null || network.kind === "failure") {
      return { failure: "docker" };
    }
    const containers = capturedContainers(runtime.inspectProjectContainers());
    if (!identityMatchesResolved(runtime.identity)) {
      return { failure: "identity" };
    }
    if (containers === null || containers.kind === "failure") {
      return { failure: "docker" };
    }
    const signature = snapshotSignature(network, containers);
    if (network.kind === "unsafe" || containers.kind === "unsafe") {
      return {
        snapshot: Object.freeze({
          signature,
          state: "unsafe",
          wildcardRequirements: Object.freeze([]),
        }),
      };
    }
    if (containers.kind === "absent") {
      const state =
        network.kind === "absent" ||
        (network.kind === "ready" && network.attachedContainerIds.length === 0)
          ? "absent"
          : "unsafe";
      return {
        snapshot: Object.freeze({
          signature,
          state,
          wildcardRequirements: Object.freeze([]),
        }),
      };
    }
    if (network.kind !== "ready") {
      return {
        snapshot: Object.freeze({
          signature,
          state: "unsafe",
          wildcardRequirements: Object.freeze([]),
        }),
      };
    }
    const topology = exactReadyTopology(network, containers, runtime.identity);
    return {
      snapshot: Object.freeze({
        signature,
        state: topology.matches ? "ready" : "unsafe",
        wildcardRequirements: topology.wildcardRequirements,
      }),
    };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return {
      failure: identityMatchesResolved(runtime.identity)
        ? "docker"
        : "identity",
    };
  }
}

function isNonLoopbackAddress(value: string): boolean {
  if (isIP(value) === 0) return false;
  const address = value.toLowerCase().split("%")[0] ?? "";
  if (
    address === "0.0.0.0" ||
    address === "::" ||
    address === "::1" ||
    address.startsWith("127.") ||
    address.startsWith("::ffff:127.")
  ) {
    return false;
  }
  return true;
}

function capturedAddresses(value: unknown): readonly string[] | null {
  const entries = capturedArray(value, maximumNonLoopbackAddresses);
  if (entries === null) return null;
  const addresses: string[] = [];
  for (const address of entries) {
    if (
      typeof address !== "string" ||
      address.trim() !== address ||
      !isNonLoopbackAddress(address)
    ) {
      return null;
    }
    addresses.push(address);
  }
  return Object.freeze([...new Set(addresses)].sort());
}

async function capturedProbe(
  probePort: LocalSupabaseTopologyDependencies["probePort"],
  receiver: object,
  host: string,
  port: number,
): Promise<LocalSupabasePortProbeResult | null> {
  try {
    const supplied: unknown = Reflect.apply(probePort, receiver, [host, port]);
    const observation = await observeLocalSupabaseAsyncValue(supplied);
    if (observation.state !== "fulfilled") {
      if (observation.state === "rejected") {
        sinkRejectedLocalSupabasePromise(observation.reason);
      }
      return null;
    }
    const result = observation.value;
    return result === "indeterminate" ||
      result === "reachable" ||
      result === "refused" ||
      result === "timed-out"
      ? result
      : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

export async function verifyLocalSupabaseTopology(
  suppliedRuntime: LocalSupabaseTopologyRuntime,
  suppliedDependencies: LocalSupabaseTopologyDependencies = systemLocalSupabaseTopologyDependencies,
): Promise<LocalSupabaseTopologyVerification> {
  sinkRejectedLocalSupabasePromise(suppliedDependencies);
  const captured = captureRuntime(suppliedRuntime);
  if ("failure" in captured) return failure(captured.failure);
  const runtime = captured.runtime;

  const first = inspectTopology(runtime);
  if ("failure" in first) return failure(first.failure);
  if (first.snapshot.state === "unsafe") return unsafeResult;
  if (first.snapshot.state === "absent") {
    const second = inspectTopology(runtime);
    if ("failure" in second) return failure(second.failure);
    return second.snapshot.state === "absent" &&
      second.snapshot.signature === first.snapshot.signature
      ? absentResult
      : unsafeResult;
  }
  if (first.snapshot.wildcardRequirements.length > 0 && !runtime.desktop) {
    return unsafeResult;
  }

  let nonLoopbackAddresses: unknown;
  let probePort: unknown;
  try {
    nonLoopbackAddresses = suppliedDependencies.nonLoopbackAddresses;
    sinkRejectedLocalSupabasePromise(nonLoopbackAddresses);
    probePort = suppliedDependencies.probePort;
    sinkRejectedLocalSupabasePromise(probePort);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return failure(
      identityMatchesResolved(runtime.identity) ? "probe" : "identity",
    );
  }
  if (!identityMatchesResolved(runtime.identity)) return failure("identity");
  if (
    typeof nonLoopbackAddresses !== "function" ||
    typeof probePort !== "function"
  ) {
    return failure("probe");
  }
  const capturedProbePort =
    probePort as LocalSupabaseTopologyDependencies["probePort"];

  const receiver = Object.freeze(Object.create(null) as object);
  const readAddresses = (): readonly string[] | null => {
    try {
      const supplied: unknown = Reflect.apply(
        nonLoopbackAddresses,
        receiver,
        [],
      );
      sinkRejectedLocalSupabasePromise(supplied);
      return capturedAddresses(supplied);
    } catch (caught) {
      sinkRejectedLocalSupabasePromise(caught);
      return null;
    }
  };
  const addresses = readAddresses();
  if (!identityMatchesResolved(runtime.identity)) return failure("identity");
  if (addresses === null) return failure("probe");
  if (
    first.snapshot.wildcardRequirements.length > 0 &&
    addresses.length === 0
  ) {
    return unsafeResult;
  }

  // Start every probe before awaiting any of them, but keep aggregate arrays
  // out of Promise resolution. Arrays inherit Object.prototype and can become
  // hostile thenables if another capability pollutes that prototype.
  const pendingLocalProbes = expectedHostPorts.map((port) =>
    capturedProbe(capturedProbePort, receiver, "127.0.0.1", port),
  );
  const pendingExternalProbes = addresses.flatMap((host) => {
    const family = isIP(host) as 4 | 6;
    return expectedHostPorts.map((port) => ({
      family,
      pending: capturedProbe(capturedProbePort, receiver, host, port),
      port,
    }));
  });
  const localProbes: (LocalSupabasePortProbeResult | null)[] = [];
  for (const pending of pendingLocalProbes) {
    localProbes.push(await pending);
  }
  const externalProbes: {
    readonly family: 4 | 6;
    readonly port: number;
    readonly result: LocalSupabasePortProbeResult | null;
  }[] = [];
  for (const { family, pending, port } of pendingExternalProbes) {
    externalProbes.push({ family, port, result: await pending });
  }
  if (!identityMatchesResolved(runtime.identity)) return failure("identity");
  const finalAddresses = readAddresses();
  if (!identityMatchesResolved(runtime.identity)) return failure("identity");
  if (finalAddresses === null) return failure("probe");
  if (!sameStrings(addresses, finalAddresses)) return unsafeResult;
  if (
    localProbes.some((result) => result === null) ||
    externalProbes.some(({ result }) => result === null)
  ) {
    return failure("probe");
  }
  if (
    localProbes.some((result) => result !== "reachable") ||
    externalProbes.some(
      ({ result }) => result === "indeterminate" || result === "reachable",
    ) ||
    // Exact inspection has already rejected every explicit non-loopback bind.
    // A same-port/family refusal disproves the remaining normal wildcard case;
    // point-to-point timeouts are retained only as non-evidence.
    first.snapshot.wildcardRequirements.some(
      (requirement) =>
        !externalProbes.some(
          ({ family, port, result }) =>
            family === requirement.family &&
            port === requirement.hostPort &&
            result === "refused",
        ),
    )
  ) {
    return unsafeResult;
  }

  const second = inspectTopology(runtime);
  if ("failure" in second) return failure(second.failure);
  return second.snapshot.state === "ready" &&
    second.snapshot.signature === first.snapshot.signature
    ? readyResult
    : unsafeResult;
}

export function listNonLoopbackAddresses(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
  targetPlatform: NodeJS.Platform = hostPlatform(),
): readonly string[] {
  const addresses: string[] = [];
  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      const unscopedAddress = entry.address.split("%", 1)[0] ?? entry.address;
      const address =
        entry.family === "IPv6" && entry.scopeid !== 0
          ? `${unscopedAddress}%${
              targetPlatform === "win32" ? entry.scopeid : interfaceName
            }`
          : unscopedAddress;
      if (isNonLoopbackAddress(address)) addresses.push(address);
    }
  }
  return Object.freeze([...new Set(addresses)].sort());
}

export function probeTcpPort(
  host: string,
  port: number,
): Promise<LocalSupabasePortProbeResult> {
  if (typeof host !== "string" || isIP(host) === 0 || !validPort(port)) {
    return Promise.resolve("indeterminate");
  }
  return new Promise((resolve) => {
    let socket: ReturnType<typeof createConnection> | undefined;
    let settled = false;
    const finish = (result: LocalSupabasePortProbeResult): void => {
      if (settled) return;
      settled = true;
      socket?.destroy();
      resolve(result);
    };
    try {
      socket = createConnection({ host, port });
      socket.setTimeout(probeTimeoutMilliseconds);
      socket.once("connect", () => finish("reachable"));
      socket.once("error", (error: NodeJS.ErrnoException) =>
        finish(
          error.code !== undefined && refusedSocketCodes.has(error.code)
            ? "refused"
            : "indeterminate",
        ),
      );
      // Some assigned point-to-point addresses cannot self-connect even when a
      // listener is present. Keep timer expiry distinct from an explicit TCP
      // refusal so callers can treat it only as non-evidence.
      socket.once("timeout", () => finish("timed-out"));
    } catch (caught) {
      sinkRejectedLocalSupabasePromise(caught);
      socket?.destroy();
      resolve("indeterminate");
    }
  });
}

export const systemLocalSupabaseTopologyDependencies = Object.freeze({
  nonLoopbackAddresses: listNonLoopbackAddresses,
  probePort: probeTcpPort,
} satisfies LocalSupabaseTopologyDependencies);
