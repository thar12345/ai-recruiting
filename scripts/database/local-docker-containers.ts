import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { isIP } from "node:net";

import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const dockerInspectionTimeoutMilliseconds = 30_000;
const dockerInspectionMaxBufferBytes = 64 * 1_024;
const supabaseProjectLabel = "com.supabase.cli.project";
const composeProjectLabel = "com.docker.compose.project";
const supabaseWorkdirLabel = "com.supabase.cli.workdir";
const containerInspectionFormat = [
  "{{json .Id}}",
  "{{json .Name}}",
  "{{json .State.Status}}",
  `{{json (index .Config.Labels "${supabaseProjectLabel}")}}`,
  `{{json (index .Config.Labels "${composeProjectLabel}")}}`,
  `{{json (index .Config.Labels "${supabaseWorkdirLabel}")}}`,
  "{{json .NetworkSettings.Networks}}",
  "{{json .NetworkSettings.Ports}}",
].join("\t");
const containerNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const fullDockerIdPattern = /^[a-f0-9]{64}$/u;
const fixedInventoryFailureMessage =
  "The local Docker container inventory is unavailable.";
const dockerFailure = Object.freeze({ failure: "docker" as const });
const absentContainers = Object.freeze({ state: "absent" as const });
const unsafeContainers = Object.freeze({ state: "unsafe" as const });

export type LocalDockerContainerStatus =
  | "created"
  | "dead"
  | "exited"
  | "paused"
  | "removing"
  | "restarting"
  | "running";

export interface LocalDockerContainerNetwork {
  readonly id: string | null;
  readonly name: string;
}

export type LocalDockerPortProtocol = "sctp" | "tcp" | "udp";

export interface LocalDockerPublishedPort {
  readonly containerPort: number;
  readonly hostAddress: string;
  readonly hostPort: number;
  readonly protocol: LocalDockerPortProtocol;
}

export interface LocalDockerProjectContainer {
  readonly id: string;
  readonly name: string;
  readonly networks: readonly LocalDockerContainerNetwork[];
  readonly publishedPorts: readonly LocalDockerPublishedPort[];
  readonly status: LocalDockerContainerStatus;
}

export type LocalDockerContainerInspection =
  | { readonly failure: "docker" }
  | { readonly state: "absent" | "unsafe" }
  | {
      readonly containers: readonly LocalDockerProjectContainer[];
      readonly state: "ready";
    };

export interface PreparedLocalDockerContainerInventory {
  readonly inspectProjectContainers: () => LocalDockerContainerInspection;
}

export type LocalDockerContainerCommand = (
  arguments_: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => LocalDockerSpawnResult;

export interface LocalDockerContainerDependencies {
  readonly captured: LocalDockerContainerCommand;
}

interface CapturedCommand {
  readonly succeeded: boolean;
  readonly stdout: string;
}

interface ParsedContainer {
  readonly composeProject: string | null;
  readonly id: string;
  readonly name: string;
  readonly networks: readonly LocalDockerContainerNetwork[];
  readonly project: string | null;
  readonly publishedPorts: readonly LocalDockerPublishedPort[];
  readonly status: LocalDockerContainerStatus;
  readonly workdir: string | null;
}

const knownContainerStatuses = new Set<LocalDockerContainerStatus>([
  "created",
  "dead",
  "exited",
  "paused",
  "removing",
  "restarting",
  "running",
]);

function identityMatchesResolved(identity: LocalSupabaseIdentity): boolean {
  try {
    const resolved = resolveLocalSupabaseIdentity(identity.workdir);
    return (
      identity.networkId === resolved.networkId &&
      identity.projectId === resolved.projectId &&
      identity.workdir === resolved.workdir
    );
  } catch {
    return false;
  }
}

function ownedIdentity(identity: LocalSupabaseIdentity): LocalSupabaseIdentity {
  const copied = Object.freeze({
    networkId: identity.networkId,
    projectId: identity.projectId,
    workdir: identity.workdir,
  });
  if (!identityMatchesResolved(copied)) {
    throw new Error(fixedInventoryFailureMessage);
  }
  return copied;
}

function capturedResult(result: LocalDockerSpawnResult): CapturedCommand {
  const error = result.error;
  const signal = result.signal;
  const status = result.status;
  const stdout = result.stdout;
  return {
    succeeded:
      error === undefined &&
      signal === null &&
      status === 0 &&
      typeof stdout === "string",
    stdout: typeof stdout === "string" ? stdout : "",
  };
}

function parsedJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function exactOutputLines(raw: string): readonly string[] | null {
  if (raw.length === 0) return Object.freeze([]);
  const body = raw.endsWith("\r\n")
    ? raw.slice(0, -2)
    : raw.endsWith("\n")
      ? raw.slice(0, -1)
      : raw;
  if (body.length === 0) return null;
  const lines = body.split(/\r?\n/u);
  if (lines.some((line) => line.length === 0 || /[\r\n]/u.test(line))) {
    return null;
  }
  return Object.freeze(lines);
}

function listedContainerIds(raw: string): readonly string[] | null {
  const lines = exactOutputLines(raw);
  if (
    lines === null ||
    lines.some((line) => !fullDockerIdPattern.test(line)) ||
    new Set(lines).size !== lines.length
  ) {
    return null;
  }
  return Object.freeze([...lines].sort());
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

function nullableString(value: unknown): string | null | undefined {
  return value === null || typeof value === "string" ? value : undefined;
}

function parsedNetworks(
  value: unknown,
): readonly LocalDockerContainerNetwork[] | null {
  if (!isRecord(value)) return null;
  const networks: LocalDockerContainerNetwork[] = [];
  const ids = new Set<string>();
  for (const [name, endpoint] of Object.entries(value)) {
    const networkId = isRecord(endpoint) ? endpoint.NetworkID : undefined;
    if (
      !containerNamePattern.test(name) ||
      !isRecord(endpoint) ||
      typeof networkId !== "string" ||
      (networkId.length > 0 && !fullDockerIdPattern.test(networkId)) ||
      (networkId.length > 0 && ids.has(networkId))
    ) {
      return null;
    }
    if (networkId.length > 0) ids.add(networkId);
    networks.push(Object.freeze({ id: networkId || null, name }));
  }
  networks.sort((left, right) =>
    left.name === right.name
      ? compareStrings(left.id ?? "", right.id ?? "")
      : compareStrings(left.name, right.name),
  );
  return Object.freeze(networks);
}

function parsedPort(value: string): number | null {
  if (!/^[1-9]\d{0,4}$/u.test(value)) return null;
  const parsed = Number(value);
  return parsed <= 65_535 && String(parsed) === value ? parsed : null;
}

function parsedPublishedPorts(
  value: unknown,
): readonly LocalDockerPublishedPort[] | null {
  if (!isRecord(value)) return null;
  const published = new Map<string, LocalDockerPublishedPort>();
  for (const [containerBinding, hostBindings] of Object.entries(value)) {
    const match = /^(\d+)\/(sctp|tcp|udp)$/u.exec(containerBinding);
    const containerPort = parsedPort(match?.[1] ?? "");
    const protocol = match?.[2] as LocalDockerPortProtocol | undefined;
    if (containerPort === null || protocol === undefined) return null;
    if (hostBindings === null) continue;
    if (!Array.isArray(hostBindings)) return null;

    for (const hostBinding of hostBindings) {
      if (
        !isRecord(hostBinding) ||
        typeof hostBinding.HostIp !== "string" ||
        typeof hostBinding.HostPort !== "string" ||
        (hostBinding.HostIp.length > 0 && isIP(hostBinding.HostIp) === 0)
      ) {
        return null;
      }
      const hostPort = parsedPort(hostBinding.HostPort);
      if (hostPort === null) return null;
      const port = Object.freeze({
        containerPort,
        hostAddress: hostBinding.HostIp,
        hostPort,
        protocol,
      });
      published.set(
        `${containerPort}\0${protocol}\0${hostBinding.HostIp}\0${hostPort}`,
        port,
      );
    }
  }
  const ports = [...published.values()].sort(
    (left, right) =>
      left.containerPort - right.containerPort ||
      compareStrings(left.protocol, right.protocol) ||
      compareStrings(left.hostAddress, right.hostAddress) ||
      left.hostPort - right.hostPort,
  );
  return Object.freeze(ports);
}

function parsedContainer(line: string): ParsedContainer | null {
  const fields = line.split("\t");
  if (fields.length !== 8) return null;
  const [
    id,
    rawName,
    status,
    rawProject,
    rawComposeProject,
    rawWorkdir,
    rawNetworks,
    rawPorts,
  ] = fields.map(parsedJson);
  const project = nullableString(rawProject);
  const composeProject = nullableString(rawComposeProject);
  const parsedWorkdir = nullableString(rawWorkdir);
  const name = typeof rawName === "string" ? rawName.slice(1) : "";
  if (
    typeof id !== "string" ||
    !fullDockerIdPattern.test(id) ||
    typeof rawName !== "string" ||
    rawName !== `/${name}` ||
    !containerNamePattern.test(name) ||
    typeof status !== "string" ||
    !knownContainerStatuses.has(status as LocalDockerContainerStatus) ||
    project === undefined ||
    composeProject === undefined ||
    parsedWorkdir === undefined
  ) {
    return null;
  }
  const networks = parsedNetworks(rawNetworks);
  const publishedPorts = parsedPublishedPorts(rawPorts);
  if (networks === null || publishedPorts === null) return null;
  return {
    composeProject,
    id,
    name,
    networks,
    project,
    publishedPorts,
    status: status as LocalDockerContainerStatus,
    workdir: parsedWorkdir === "" ? null : parsedWorkdir,
  };
}

function parsedContainers(
  raw: string,
  listedIds: readonly string[],
  identity: LocalSupabaseIdentity,
): LocalDockerContainerInspection {
  const lines = exactOutputLines(raw);
  if (lines === null || lines.length !== listedIds.length) {
    return dockerFailure;
  }
  const expectedIds = new Set(listedIds);
  const seenIds = new Set<string>();
  const parsed: ParsedContainer[] = [];
  for (const line of lines) {
    const container = parsedContainer(line);
    if (
      container === null ||
      !expectedIds.has(container.id) ||
      seenIds.has(container.id)
    ) {
      return dockerFailure;
    }
    seenIds.add(container.id);
    parsed.push(container);
  }
  if (
    parsed.some(
      ({ composeProject, project, workdir }) =>
        project !== identity.projectId ||
        composeProject !== identity.projectId ||
        (workdir !== null && workdir !== identity.workdir),
    )
  ) {
    return unsafeContainers;
  }

  const containers = parsed
    .sort((left, right) => compareStrings(left.id, right.id))
    .map(({ id, name, networks, publishedPorts, status }) =>
      Object.freeze({ id, name, networks, publishedPorts, status }),
    );
  return Object.freeze({
    containers: Object.freeze(containers),
    state: "ready" as const,
  });
}

export function createLocalDockerContainerInventory(
  identity: LocalSupabaseIdentity,
  dependencies: LocalDockerContainerDependencies,
): PreparedLocalDockerContainerInventory {
  try {
    const owned = ownedIdentity(identity);
    const captured = dependencies.captured;
    if (typeof captured !== "function" || !identityMatchesResolved(owned)) {
      throw new Error("invalid command");
    }
    const commandReceiver = Object.freeze(Object.create(null) as object);
    const runCaptured = (arguments_: readonly string[]): CapturedCommand => {
      try {
        return capturedResult(
          Reflect.apply(captured, commandReceiver, [
            arguments_,
            {
              encoding: "utf8",
              killSignal: "SIGKILL",
              maxBuffer: dockerInspectionMaxBufferBytes,
              shell: false,
              stdio: ["ignore", "pipe", "ignore"],
              timeout: dockerInspectionTimeoutMilliseconds,
            },
          ]) as LocalDockerSpawnResult,
        );
      } catch {
        return { succeeded: false, stdout: "" };
      }
    };

    const inspectProjectContainers = (): LocalDockerContainerInspection => {
      if (!identityMatchesResolved(owned)) {
        return dockerFailure;
      }
      const listing = runCaptured([
        "ps",
        "--all",
        "--filter",
        `label=${supabaseProjectLabel}=${owned.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ]);
      if (!listing.succeeded || !identityMatchesResolved(owned)) {
        return dockerFailure;
      }
      const listedIds = listedContainerIds(listing.stdout);
      if (listedIds === null) return dockerFailure;
      if (listedIds.length === 0) return absentContainers;

      const inspection = runCaptured([
        "container",
        "inspect",
        "--format",
        containerInspectionFormat,
        ...listedIds,
      ]);
      if (!inspection.succeeded || !identityMatchesResolved(owned)) {
        return dockerFailure;
      }
      const parsed = parsedContainers(inspection.stdout, listedIds, owned);
      if ("failure" in parsed) return parsed;

      const verification = runCaptured([
        "ps",
        "--all",
        "--filter",
        `label=${supabaseProjectLabel}=${owned.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ]);
      if (!verification.succeeded || !identityMatchesResolved(owned)) {
        return dockerFailure;
      }
      const verifiedIds = listedContainerIds(verification.stdout);
      return verifiedIds !== null && sameIds(verifiedIds, listedIds)
        ? parsed
        : dockerFailure;
    };

    return Object.freeze({ inspectProjectContainers });
  } catch {
    throw new Error(fixedInventoryFailureMessage);
  }
}
