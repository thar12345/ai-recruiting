import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from "node:child_process";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { networkInterfaces, release } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

export const localSupabaseNetwork = "provena-os-local";

const minimumDockerEngineVersion = [28, 3, 3] as const;
const projectId = "provena-os";
const dockerWorkdir = path.resolve(repositoryRoot);
const expectedContainerNames = new Set([
  `supabase_auth_${projectId}`,
  `supabase_db_${projectId}`,
  `supabase_inbucket_${projectId}`,
  `supabase_kong_${projectId}`,
  `supabase_pg_meta_${projectId}`,
  `supabase_rest_${projectId}`,
  `supabase_storage_${projectId}`,
  `supabase_studio_${projectId}`,
]);
const expectedPublishedPorts = [54321, 54322, 54323, 54324] as const;
const loopbackBindingOption = "com.docker.network.bridge.host_binding_ipv4";
const wildcardHostAddresses = new Set(["", "0.0.0.0", "::"]);
const loopbackHostAddresses = new Set(["127.0.0.1", "::1"]);

export type PortProbeResult = "indeterminate" | "reachable" | "unreachable";

interface SpawnResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
  readonly stdout: string | null;
}

interface Dependencies {
  readonly hostProbeSupported: () => boolean;
  readonly nodeExecutable: string;
  readonly nonLoopbackAddresses: () => readonly string[];
  readonly probePort: (host: string, port: number) => Promise<PortProbeResult>;
  readonly spawn: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptionsWithStringEncoding,
  ) => SpawnResult;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

interface DockerRuntime {
  readonly desktop: boolean;
}

interface PublishedBinding {
  readonly hostAddress: string;
  readonly hostPort: number;
}

interface ProjectContainer {
  readonly id: string;
  readonly name: string;
}

interface VerificationResult {
  readonly containers: readonly ProjectContainer[];
  readonly safe: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function succeeded(result: SpawnResult): boolean {
  return result.error === undefined && result.status === 0;
}

function capturedCommand(
  dependencies: Dependencies,
  command: string,
  arguments_: readonly string[],
): SpawnResult {
  return dependencies.spawn(command, arguments_, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function quietCommand(
  dependencies: Dependencies,
  command: string,
  arguments_: readonly string[],
): SpawnResult {
  return dependencies.spawn(command, arguments_, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "ignore", "ignore"],
  });
}

function parseVersion(value: string): readonly [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(value.trim());
  if (match === null) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return [major, minor, patch].every(Number.isSafeInteger)
    ? [major, minor, patch]
    : null;
}

export function isSupportedDockerEngineVersion(value: string): boolean {
  const version = parseVersion(value);
  if (version === null) return false;

  for (const [index, minimum] of minimumDockerEngineVersion.entries()) {
    const component = version[index];
    if (component === undefined) return false;
    if (component > minimum) return true;
    if (component < minimum) return false;
  }

  return true;
}

function isLocalDockerEndpoint(value: string): boolean {
  const endpoint = value.trim();
  return endpoint.startsWith("unix://") || endpoint.startsWith("npipe://");
}

function inspectDockerRuntime(
  dependencies: Dependencies,
): DockerRuntime | null {
  if (!dependencies.hostProbeSupported()) return null;

  const context = capturedCommand(dependencies, "docker", ["context", "show"]);
  if (!succeeded(context) || (context.stdout ?? "").trim().length === 0) {
    return null;
  }

  const endpoint = capturedCommand(dependencies, "docker", [
    "context",
    "inspect",
    (context.stdout ?? "").trim(),
    "--format",
    "{{.Endpoints.docker.Host}}",
  ]);
  if (!succeeded(endpoint) || !isLocalDockerEndpoint(endpoint.stdout ?? "")) {
    return null;
  }

  const version = capturedCommand(dependencies, "docker", [
    "version",
    "--format",
    "{{.Server.Version}}",
  ]);
  if (
    !succeeded(version) ||
    !isSupportedDockerEngineVersion(version.stdout ?? "")
  ) {
    return null;
  }

  const operatingSystem = capturedCommand(dependencies, "docker", [
    "info",
    "--format",
    "{{.OperatingSystem}}",
  ]);
  if (!succeeded(operatingSystem)) return null;

  return {
    desktop: (operatingSystem.stdout ?? "").trim() === "Docker Desktop",
  };
}

function hasSafeNetworkConfiguration(rawInspection: string): boolean {
  const separator = rawInspection.indexOf("\t");
  if (separator < 0 || rawInspection.slice(0, separator).trim() !== "bridge") {
    return false;
  }

  try {
    const options: unknown = JSON.parse(rawInspection.slice(separator + 1));
    if (
      !isRecord(options) ||
      options[loopbackBindingOption] !== "127.0.0.1" ||
      Object.hasOwn(
        options,
        "com.docker.network.bridge.trusted_host_interfaces",
      )
    ) {
      return false;
    }

    for (const gatewayOption of [
      "com.docker.network.bridge.gateway_mode_ipv4",
      "com.docker.network.bridge.gateway_mode_ipv6",
    ]) {
      if (
        Object.hasOwn(options, gatewayOption) &&
        options[gatewayOption] !== "nat"
      ) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

function inspectLocalNetwork(dependencies: Dependencies): SpawnResult {
  return capturedCommand(dependencies, "docker", [
    "network",
    "inspect",
    localSupabaseNetwork,
    "--format",
    "{{.Driver}}\t{{json .Options}}",
  ]);
}

function ensureLocalNetwork(dependencies: Dependencies): boolean {
  const inspection = inspectLocalNetwork(dependencies);
  if (succeeded(inspection)) {
    return hasSafeNetworkConfiguration(inspection.stdout ?? "");
  }

  const creation = quietCommand(dependencies, "docker", [
    "network",
    "create",
    "--driver",
    "bridge",
    "--opt",
    `${loopbackBindingOption}=127.0.0.1`,
    localSupabaseNetwork,
  ]);
  if (!succeeded(creation)) return false;

  const createdNetwork = inspectLocalNetwork(dependencies);
  return (
    succeeded(createdNetwork) &&
    hasSafeNetworkConfiguration(createdNetwork.stdout ?? "")
  );
}

function parseJsonLines(raw: string, expectedLines: number): unknown[] | null {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length !== expectedLines) return null;

  try {
    return lines.map((line) => JSON.parse(line) as unknown);
  } catch {
    return null;
  }
}

function listProjectContainers(
  dependencies: Dependencies,
): readonly ProjectContainer[] | null {
  const result = capturedCommand(dependencies, "docker", [
    "ps",
    "--filter",
    `label=com.supabase.cli.project=${projectId}`,
    "--filter",
    `label=com.supabase.cli.workdir=${dockerWorkdir}`,
    "--no-trunc",
    "--format",
    "{{.ID}}\t{{.Names}}",
  ]);
  if (!succeeded(result)) return null;

  const containers: ProjectContainer[] = [];
  const lines = (result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    const [id, name, ...extra] = line.split("\t");
    if (
      id === undefined ||
      id.length === 0 ||
      name === undefined ||
      name.length === 0 ||
      extra.length > 0
    ) {
      return null;
    }
    containers.push({ id, name });
  }

  const ids = new Set(containers.map(({ id }) => id));
  const names = new Set(containers.map(({ name }) => name));
  return ids.size === containers.length && names.size === containers.length
    ? containers
    : null;
}

function containersMatchExpectedSet(
  containers: readonly ProjectContainer[],
): boolean {
  const names = new Set(containers.map(({ name }) => name));
  return (
    names.size === expectedContainerNames.size &&
    [...expectedContainerNames].every((name) => names.has(name))
  );
}

function containersUseLocalNetwork(
  dependencies: Dependencies,
  containers: readonly ProjectContainer[],
): boolean {
  const result = capturedCommand(dependencies, "docker", [
    "inspect",
    "--format",
    "{{json .NetworkSettings.Networks}}",
    ...containers.map(({ id }) => id),
  ]);
  if (!succeeded(result)) return false;

  const networks = parseJsonLines(result.stdout ?? "", containers.length);
  return (
    networks !== null &&
    networks.every(
      (network) =>
        isRecord(network) &&
        Object.keys(network).length === 1 &&
        Object.hasOwn(network, localSupabaseNetwork),
    )
  );
}

function parsePublishedBindings(
  rawPorts: string,
  containerCount: number,
): readonly PublishedBinding[] | null {
  const portMaps = parseJsonLines(rawPorts, containerCount);
  if (portMaps === null) return null;

  const bindings: PublishedBinding[] = [];
  for (const portMap of portMaps) {
    if (!isRecord(portMap)) return null;

    for (const [containerPort, rawBindings] of Object.entries(portMap)) {
      if (rawBindings === null) continue;
      if (!containerPort.endsWith("/tcp") || !Array.isArray(rawBindings)) {
        return null;
      }

      for (const rawBinding of rawBindings) {
        if (!isRecord(rawBinding)) return null;
        const hostAddress = rawBinding.HostIp;
        const hostPort = rawBinding.HostPort;
        if (
          typeof hostAddress !== "string" ||
          typeof hostPort !== "string" ||
          !/^\d+$/u.test(hostPort)
        ) {
          return null;
        }

        const numericPort = Number(hostPort);
        if (!Number.isSafeInteger(numericPort)) return null;
        bindings.push({ hostAddress, hostPort: numericPort });
      }
    }
  }

  return bindings;
}

function inspectPublishedBindings(
  dependencies: Dependencies,
  containers: readonly ProjectContainer[],
): readonly PublishedBinding[] | null {
  const result = capturedCommand(dependencies, "docker", [
    "inspect",
    "--format",
    "{{json .NetworkSettings.Ports}}",
    ...containers.map(({ id }) => id),
  ]);
  if (!succeeded(result)) return null;

  return parsePublishedBindings(result.stdout ?? "", containers.length);
}

function bindingsMatchExpectedPorts(
  bindings: readonly PublishedBinding[],
): boolean {
  if (bindings.length === 0) return false;

  const ports = new Set(bindings.map((binding) => binding.hostPort));
  return (
    ports.size === expectedPublishedPorts.length &&
    expectedPublishedPorts.every((port) => ports.has(port)) &&
    bindings.every(
      ({ hostAddress }) =>
        loopbackHostAddresses.has(hostAddress) ||
        wildcardHostAddresses.has(hostAddress),
    )
  );
}

async function portsAreHostOnly(
  dependencies: Dependencies,
  runtime: DockerRuntime,
  bindings: readonly PublishedBinding[],
): Promise<boolean> {
  const localResults = await Promise.all(
    expectedPublishedPorts.map((port) =>
      dependencies.probePort("127.0.0.1", port),
    ),
  );
  if (localResults.some((result) => result !== "reachable")) return false;

  const hasWildcard = bindings.some(({ hostAddress }) =>
    wildcardHostAddresses.has(hostAddress),
  );
  if (hasWildcard && !runtime.desktop) return false;

  const externalAddresses = [...new Set(dependencies.nonLoopbackAddresses())];
  if (hasWildcard && externalAddresses.length === 0) return false;

  const externalResults = await Promise.all(
    externalAddresses.flatMap((address) =>
      expectedPublishedPorts.map((port) =>
        dependencies.probePort(address, port),
      ),
    ),
  );
  return externalResults.every((result) => result === "unreachable");
}

async function verifyRunningStack(
  dependencies: Dependencies,
  runtime: DockerRuntime,
): Promise<VerificationResult> {
  const containers = listProjectContainers(dependencies);
  if (containers === null) return { containers: [], safe: false };
  if (
    !containersMatchExpectedSet(containers) ||
    !containersUseLocalNetwork(dependencies, containers)
  ) {
    return { containers, safe: false };
  }

  const bindings = inspectPublishedBindings(dependencies, containers);
  const safe =
    bindings !== null &&
    bindingsMatchExpectedPorts(bindings) &&
    (await portsAreHostOnly(dependencies, runtime, bindings));
  return { containers, safe };
}

async function stopStack(
  dependencies: Dependencies,
  knownContainers: readonly ProjectContainer[],
): Promise<boolean> {
  quietCommand(dependencies, dependencies.nodeExecutable, [
    supabaseCliEntrypoint,
    "stop",
  ]);

  const discoveredSurvivors = listProjectContainers(dependencies);
  const survivors = discoveredSurvivors ?? knownContainers;
  if (survivors.length > 0) {
    quietCommand(dependencies, "docker", [
      "stop",
      ...survivors.map(({ id }) => id),
    ]);
  }

  const remainingContainers = listProjectContainers(dependencies);
  if (remainingContainers === null || remainingContainers.length > 0) {
    return false;
  }

  const portResults = await Promise.all(
    expectedPublishedPorts.map((port) =>
      dependencies.probePort("127.0.0.1", port),
    ),
  );
  return portResults.every((result) => result === "unreachable");
}

export async function runSafeStart(
  dependencies: Dependencies,
): Promise<number> {
  const runtime = inspectDockerRuntime(dependencies);
  if (runtime === null) {
    dependencies.stderr(
      "A local Docker Engine 28.3.3 or newer is required; remote, WSL, and containerized clients are unsupported.",
    );
    return 1;
  }

  if (!ensureLocalNetwork(dependencies)) {
    dependencies.stderr(
      `Docker network ${localSupabaseNetwork} is unavailable or is not a loopback-only bridge.`,
    );
    return 1;
  }

  const result = dependencies.spawn(
    dependencies.nodeExecutable,
    [supabaseCliEntrypoint, "--network-id", localSupabaseNetwork, "start"],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      shell: false,
      stdio: ["inherit", "ignore", "inherit"],
    },
  );

  if (result.error !== undefined || result.status === null) {
    await stopStack(dependencies, []);
    dependencies.stderr("Unable to start the local Supabase stack.");
    return 1;
  }

  if (result.status !== 0) {
    await stopStack(dependencies, listProjectContainers(dependencies) ?? []);
    dependencies.stderr("The local Supabase stack failed to start.");
    return result.status;
  }

  let verification: VerificationResult = { containers: [], safe: false };
  try {
    verification = await verifyRunningStack(dependencies, runtime);
  } catch {
    // Treat an inconclusive behavioral probe as unsafe.
  }

  if (verification.safe) {
    dependencies.stdout(
      "Local Supabase started on host-only ports; credentials are hidden.",
    );
    return 0;
  }

  const stopped = await stopStack(dependencies, verification.containers);
  dependencies.stderr(
    "Local Supabase port isolation could not be proven, so the stack was stopped.",
  );
  if (!stopped) {
    dependencies.stderr(
      "Automatic cleanup failed; stop the exact provena-os Supabase containers before continuing.",
    );
  }
  return 1;
}

export function hostCanBeProbed(): boolean {
  const systemRelease = release().toLowerCase();
  return (
    !existsSync("/.dockerenv") &&
    !existsSync("/run/.containerenv") &&
    !systemRelease.includes("microsoft") &&
    !systemRelease.includes("wsl")
  );
}

export function listNonLoopbackAddresses(): readonly string[] {
  const addresses: string[] = [];
  for (const [interfaceName, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;

      const requiresScope =
        entry.family === "IPv6" &&
        entry.scopeid !== 0 &&
        !entry.address.includes("%");
      addresses.push(
        requiresScope ? `${entry.address}%${interfaceName}` : entry.address,
      );
    }
  }

  return [...new Set(addresses)];
}

export function probeTcpPort(
  host: string,
  port: number,
): Promise<PortProbeResult> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    let settled = false;
    const finish = (result: PortProbeResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(1_000);
    socket.once("connect", () => finish("reachable"));
    socket.once("error", (error: NodeJS.ErrnoException) => {
      const unreachableCodes = new Set([
        "EADDRNOTAVAIL",
        "ECONNREFUSED",
        "EHOSTUNREACH",
        "ENETUNREACH",
      ]);
      finish(
        error.code !== undefined && unreachableCodes.has(error.code)
          ? "unreachable"
          : "indeterminate",
      );
    });
    socket.once("timeout", () => finish("unreachable"));
  });
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSafeStart({
    hostProbeSupported: hostCanBeProbed,
    nodeExecutable: process.execPath,
    nonLoopbackAddresses: listNonLoopbackAddresses,
    probePort: probeTcpPort,
    spawn: (command, arguments_, options) =>
      spawnSync(command, arguments_, options),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    () => {
      console.error("Unable to verify the local Supabase stack safely.");
      process.exitCode = 1;
    },
  );
}
