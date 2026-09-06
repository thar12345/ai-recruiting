import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { isIP } from "node:net";

import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const dockerInspectionTimeoutMilliseconds = 30_000;
const dockerInspectionMaxBufferBytes = 64 * 1_024;
const dockerMutationTimeoutMilliseconds = 30_000;
const loopbackBindingOption = "com.docker.network.bridge.host_binding_ipv4";
const interContainerCommunicationOption =
  "com.docker.network.bridge.enable_icc";
const ipMasqueradeOption = "com.docker.network.bridge.enable_ip_masquerade";
const inhibitIpv4Option = "com.docker.network.bridge.inhibit_ipv4";
const gatewayModeIpv4Option = "com.docker.network.bridge.gateway_mode_ipv4";
const gatewayModeIpv6Option = "com.docker.network.bridge.gateway_mode_ipv6";
const trustedInterfacesOption =
  "com.docker.network.bridge.trusted_host_interfaces";
const supabaseProjectLabel = "com.supabase.cli.project";
const composeProjectLabel = "com.docker.compose.project";
const networkInspectionFormat = [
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
].join("\t");
const fixedLifecycleFailureMessage =
  "The local Docker network lifecycle is unavailable.";
const dockerFailure = Object.freeze({ failure: "docker" as const });
const absentNetwork = Object.freeze({ state: "absent" as const });
const unsafeNetwork = Object.freeze({ state: "unsafe" as const });

export type LocalDockerNetworkInspection =
  | { readonly failure: "docker" }
  | { readonly state: "absent" | "unsafe" }
  | {
      readonly attachedContainerIds: readonly string[];
      readonly state: "ready";
    };

export interface PreparedLocalDockerNetworkLifecycle {
  readonly createNetwork: () => boolean;
  readonly inspectNetwork: () => LocalDockerNetworkInspection;
  readonly removeNetwork: () => boolean;
}

type ResolvedOwnedNetwork =
  | { readonly kind: "absent" | "failure" | "unsafe" }
  | {
      readonly attachedContainerIds: readonly string[];
      readonly id: string;
      readonly kind: "ready";
    };

export type LocalDockerNetworkCommand = (
  arguments_: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => LocalDockerSpawnResult;

export interface LocalDockerNetworkDependencies {
  readonly captured: LocalDockerNetworkCommand;
  readonly quiet: LocalDockerNetworkCommand;
}

interface CapturedCommand {
  readonly succeeded: boolean;
  readonly stdout: string;
}

interface NetworkInspectionFields {
  readonly attachable: boolean;
  readonly attachedContainerIds: readonly string[];
  readonly configFrom: string;
  readonly configOnly: boolean;
  readonly driver: string;
  readonly enableIpv4: boolean;
  readonly enableIpv6: boolean;
  readonly id: string;
  readonly ingress: boolean;
  readonly internal: boolean;
  readonly ipamSafe: boolean;
  readonly labels: Readonly<Record<string, string>>;
  readonly name: string;
  readonly options: Readonly<Record<string, string>>;
  readonly scope: string;
}

const privateIpv4Ranges = [
  [0x0a00_0000, 0x0aff_ffff],
  [0xac10_0000, 0xac1f_ffff],
  [0xc0a8_0000, 0xc0a8_ffff],
] as const;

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
    throw new Error(fixedLifecycleFailureMessage);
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

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ipv4Number(value: string): number | null {
  if (isIP(value) !== 4) return null;
  const octets = value.split(".").map(Number);
  if (octets.length !== 4) return null;
  return octets.reduce((total, octet) => total * 256 + octet, 0);
}

function isPrivateIpv4Range(start: number, end: number): boolean {
  return privateIpv4Ranges.some(
    ([privateStart, privateEnd]) => start >= privateStart && end <= privateEnd,
  );
}

function ipamIsSafe(value: unknown): boolean {
  if (
    !isRecord(value) ||
    value.Driver !== "default" ||
    !Object.keys(value).every((key) =>
      ["Config", "Driver", "Options"].includes(key),
    ) ||
    !(
      value.Options === null ||
      (isRecord(value.Options) && Object.keys(value.Options).length === 0)
    ) ||
    !Array.isArray(value.Config) ||
    value.Config.length !== 1
  ) {
    return false;
  }
  const configuration = value.Config[0];
  if (
    !isRecord(configuration) ||
    typeof configuration.Subnet !== "string" ||
    typeof configuration.Gateway !== "string" ||
    !Object.keys(configuration).every((key) =>
      ["Gateway", "Subnet"].includes(key),
    )
  ) {
    return false;
  }

  const [address, rawPrefix, ...extraParts] = configuration.Subnet.split("/");
  const prefix = Number(rawPrefix);
  const subnetAddress = address === undefined ? null : ipv4Number(address);
  const gateway = ipv4Number(configuration.Gateway);
  if (
    extraParts.length > 0 ||
    subnetAddress === null ||
    gateway === null ||
    !Number.isInteger(prefix) ||
    prefix < 16 ||
    prefix > 27
  ) {
    return false;
  }
  const blockSize = 2 ** (32 - prefix);
  const start = Math.floor(subnetAddress / blockSize) * blockSize;
  const end = start + blockSize - 1;
  return (
    subnetAddress === start &&
    gateway > start &&
    gateway < end &&
    isPrivateIpv4Range(start, end)
  );
}

function parsedContainerIds(value: unknown): readonly string[] | null {
  if (!isRecord(value)) return null;
  const ids = Object.keys(value);
  if (ids.some((id) => !/^[a-f0-9]{64}$/u.test(id) || !isRecord(value[id]))) {
    return null;
  }
  return Object.freeze([...ids].sort());
}

function parseNetworkInspection(raw: string): NetworkInspectionFields | null {
  const line = raw.endsWith("\r\n")
    ? raw.slice(0, -2)
    : raw.endsWith("\n")
      ? raw.slice(0, -1)
      : raw;
  if (line.length === 0 || /[\r\n]/u.test(line)) return null;

  const fields = line.split("\t");
  if (fields.length !== 15) return null;
  const parsed = fields.map(parsedJson);
  const [
    id,
    name,
    driver,
    scope,
    internal,
    attachable,
    ingress,
    enableIpv4,
    enableIpv6,
    configOnly,
    configFrom,
    ipam,
    containers,
    options,
    labels,
  ] = parsed;
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{64}$/u.test(id) ||
    typeof name !== "string" ||
    typeof driver !== "string" ||
    typeof scope !== "string" ||
    typeof internal !== "boolean" ||
    typeof attachable !== "boolean" ||
    typeof ingress !== "boolean" ||
    typeof enableIpv4 !== "boolean" ||
    typeof enableIpv6 !== "boolean" ||
    typeof configOnly !== "boolean" ||
    typeof configFrom !== "string" ||
    !isStringRecord(options) ||
    !isStringRecord(labels)
  ) {
    return null;
  }
  const attachedContainerIds = parsedContainerIds(containers);
  if (attachedContainerIds === null) return null;
  return {
    attachable,
    attachedContainerIds,
    configFrom,
    configOnly,
    driver,
    enableIpv4,
    enableIpv6,
    id,
    ingress,
    internal,
    ipamSafe: ipamIsSafe(ipam),
    labels,
    name,
    options,
    scope,
  };
}

function networkIsSafe(
  inspection: NetworkInspectionFields,
  listedId: string,
  identity: LocalSupabaseIdentity,
): boolean {
  if (
    inspection.id !== listedId ||
    inspection.name !== identity.networkId ||
    inspection.driver !== "bridge" ||
    inspection.scope !== "local" ||
    inspection.internal ||
    inspection.attachable ||
    inspection.ingress ||
    !inspection.enableIpv4 ||
    inspection.enableIpv6 ||
    inspection.configOnly ||
    inspection.configFrom !== "" ||
    !inspection.ipamSafe ||
    Object.keys(inspection.labels).length !== 2 ||
    inspection.labels[supabaseProjectLabel] !== identity.projectId ||
    inspection.labels[composeProjectLabel] !== identity.projectId ||
    inspection.options[loopbackBindingOption] !== "127.0.0.1" ||
    Object.hasOwn(inspection.options, trustedInterfacesOption)
  ) {
    return false;
  }

  for (const [option, safeValue] of [
    [interContainerCommunicationOption, "true"],
    [ipMasqueradeOption, "true"],
    [inhibitIpv4Option, "false"],
    [gatewayModeIpv4Option, "nat"],
    [gatewayModeIpv6Option, "nat"],
  ] as const) {
    if (
      Object.hasOwn(inspection.options, option) &&
      inspection.options[option] !== safeValue
    ) {
      return false;
    }
  }
  return true;
}

function parseListedNetwork(
  raw: string,
  expectedName: string,
): { readonly id: string } | "absent" | null {
  if (raw.length === 0) return "absent";
  const match = /^([a-f0-9]{64})\t([^\t\r\n]+)(?:\r?\n)?$/u.exec(raw);
  return match?.[1] !== undefined && match[2] === expectedName
    ? { id: match[1] }
    : null;
}

export function createLocalDockerNetworkLifecycle(
  identity: LocalSupabaseIdentity,
  dependencies: LocalDockerNetworkDependencies,
): PreparedLocalDockerNetworkLifecycle {
  try {
    const owned = ownedIdentity(identity);
    const captured = dependencies.captured;
    const quiet = dependencies.quiet;
    if (
      typeof captured !== "function" ||
      typeof quiet !== "function" ||
      !identityMatchesResolved(owned)
    ) {
      throw new Error("invalid commands");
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
    const runQuiet = (arguments_: readonly string[]): boolean => {
      try {
        const result = Reflect.apply(quiet, commandReceiver, [
          arguments_,
          {
            encoding: "utf8",
            killSignal: "SIGKILL",
            shell: false,
            stdio: ["ignore", "ignore", "ignore"],
            timeout: dockerMutationTimeoutMilliseconds,
          },
        ]) as LocalDockerSpawnResult;
        const error = result.error;
        const signal = result.signal;
        const status = result.status;
        return error === undefined && signal === null && status === 0;
      } catch {
        return false;
      }
    };

    const resolveOwnedNetwork = (): ResolvedOwnedNetwork => {
      if (!identityMatchesResolved(owned)) return { kind: "failure" };
      const listing = runCaptured([
        "network",
        "ls",
        "--filter",
        `name=^${owned.networkId}$`,
        "--no-trunc",
        "--format",
        "{{.ID}}\t{{.Name}}",
      ]);
      if (!listing.succeeded || !identityMatchesResolved(owned)) {
        return { kind: "failure" };
      }

      const listed = parseListedNetwork(listing.stdout, owned.networkId);
      if (listed === null) return { kind: "failure" };
      if (listed === "absent") return { kind: "absent" };

      const inspection = runCaptured([
        "network",
        "inspect",
        listed.id,
        "--format",
        networkInspectionFormat,
      ]);
      if (!inspection.succeeded || !identityMatchesResolved(owned)) {
        return { kind: "failure" };
      }

      const parsed = parseNetworkInspection(inspection.stdout);
      if (parsed === null) return { kind: "failure" };
      return networkIsSafe(parsed, listed.id, owned)
        ? {
            attachedContainerIds: parsed.attachedContainerIds,
            id: listed.id,
            kind: "ready" as const,
          }
        : { kind: "unsafe" };
    };

    const inspectNetwork = (): LocalDockerNetworkInspection => {
      const resolved = resolveOwnedNetwork();
      switch (resolved.kind) {
        case "absent":
          return absentNetwork;
        case "failure":
          return dockerFailure;
        case "ready":
          return Object.freeze({
            attachedContainerIds: resolved.attachedContainerIds,
            state: "ready" as const,
          });
        case "unsafe":
          return unsafeNetwork;
      }
    };

    const createNetwork = (): boolean => {
      if (!identityMatchesResolved(owned)) return false;
      const current = inspectNetwork();
      if ("failure" in current || current.state === "unsafe") return false;
      if (current.state === "ready") {
        return current.attachedContainerIds.length === 0;
      }
      if (!identityMatchesResolved(owned)) return false;

      runQuiet([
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
        `${supabaseProjectLabel}=${owned.projectId}`,
        "--label",
        `${composeProjectLabel}=${owned.projectId}`,
        owned.networkId,
      ]);
      const verified = inspectNetwork();
      return (
        "state" in verified &&
        verified.state === "ready" &&
        verified.attachedContainerIds.length === 0
      );
    };

    const removeNetwork = (): boolean => {
      if (!identityMatchesResolved(owned)) return false;
      const current = resolveOwnedNetwork();
      if (current.kind === "absent") return true;
      // An unsafe or unreadable network was never proven to be this worktree's,
      // and an attached container means some stack still holds it.
      if (current.kind !== "ready" || current.attachedContainerIds.length > 0) {
        return false;
      }
      if (!identityMatchesResolved(owned)) return false;

      // Docker refuses to remove a network that still has an endpoint, so a
      // container attached since the inspection keeps the network alive here.
      runQuiet(["network", "rm", current.id]);
      if (!identityMatchesResolved(owned)) return false;
      return resolveOwnedNetwork().kind === "absent";
    };

    return Object.freeze({ createNetwork, inspectNetwork, removeNetwork });
  } catch {
    throw new Error(fixedLifecycleFailureMessage);
  }
}
