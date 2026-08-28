import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { existsSync } from "node:fs";
import { release } from "node:os";
import path from "node:path";

const minimumDockerVersion = [28, 3, 3] as const;
const dockerProbeTimeoutMilliseconds = 10_000;
const dockerProbeMaxBufferBytes = 16 * 1_024;
const dockerContextNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,254}$/u;
const localWindowsPipePrefix = "npipe:////./pipe/";
const dockerFailure = Object.freeze({ failure: "docker" as const });

export interface LocalDockerSpawnResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
  readonly stdout: string | null;
}

export type LocalDockerPreflightSpawn = (
  endpoint: string | undefined,
  arguments_: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => LocalDockerSpawnResult;

export interface LocalDockerPreflightDependencies {
  readonly endpointPlatform: NodeJS.Platform;
  readonly hostProbeSupported: () => boolean;
  readonly spawn: LocalDockerPreflightSpawn;
}

export interface PreparedLocalDocker {
  readonly desktop: boolean;
  readonly endpoint: string;
}

export type LocalDockerPreparation =
  { readonly failure: "docker" } | { readonly docker: PreparedLocalDocker };

interface CapturedDockerCommand {
  readonly succeeded: boolean;
  readonly stdout: string;
}

function capturedDockerCommand(
  dependencies: LocalDockerPreflightDependencies,
  endpoint: string | undefined,
  arguments_: readonly string[],
): CapturedDockerCommand {
  const result = dependencies.spawn(endpoint, arguments_, {
    encoding: "utf8",
    maxBuffer: dockerProbeMaxBufferBytes,
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: dockerProbeTimeoutMilliseconds,
  });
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

function parsedJsonString(value: string): string | null {
  try {
    const parsed: unknown = JSON.parse(value.trim());
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function isLocalDockerEndpoint(
  value: string,
  endpointPlatform: NodeJS.Platform,
): boolean {
  if (
    value.length === 0 ||
    value.trim() !== value ||
    /[\u0000\r\n?#]/u.test(value)
  ) {
    return false;
  }

  if (endpointPlatform === "win32") {
    const pipeName = value.slice(localWindowsPipePrefix.length);
    return (
      value.startsWith(localWindowsPipePrefix) &&
      /^[A-Za-z0-9_.-]+$/u.test(pipeName)
    );
  }

  if (endpointPlatform !== "darwin" && endpointPlatform !== "linux") {
    return false;
  }

  const socketPath = value.slice("unix://".length);
  return (
    value.startsWith("unix:///") &&
    socketPath.length > 1 &&
    path.posix.isAbsolute(socketPath) &&
    path.posix.normalize(socketPath) === socketPath
  );
}

function parseDockerVersion(
  value: string,
): readonly [number, number, number] | null {
  const match =
    /^(\d+)\.(\d+)\.(\d+)([-+][0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/u.exec(
      value.trim(),
    );
  if (match === null) return null;

  const suffix = match[4] ?? "";
  if (
    suffix.startsWith("-") &&
    !/^-(?:ce|ee|\d+(?:debian|ubuntu)\d+)$/iu.test(suffix)
  ) {
    return null;
  }

  const version = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ] as const;
  return version.every(Number.isSafeInteger) ? version : null;
}

function isSupportedDockerVersion(value: string): boolean {
  const version = parseDockerVersion(value);
  if (version === null) return false;

  for (const [index, minimum] of minimumDockerVersion.entries()) {
    const component = version[index];
    if (component === undefined) return false;
    if (component > minimum) return true;
    if (component < minimum) return false;
  }
  return true;
}

export function prepareLocalDocker(
  dependencies: LocalDockerPreflightDependencies,
): LocalDockerPreparation {
  try {
    if (!dependencies.hostProbeSupported()) return dockerFailure;

    const context = capturedDockerCommand(dependencies, undefined, [
      "context",
      "show",
    ]);
    const contextName = context.stdout.trim();
    if (!context.succeeded || !dockerContextNamePattern.test(contextName)) {
      return dockerFailure;
    }

    const endpointResult = capturedDockerCommand(dependencies, undefined, [
      "context",
      "inspect",
      contextName,
      "--format",
      "{{json .Endpoints.docker.Host}}",
    ]);
    if (!endpointResult.succeeded) return dockerFailure;

    const endpoint = parsedJsonString(endpointResult.stdout);
    if (
      endpoint === null ||
      !isLocalDockerEndpoint(endpoint, dependencies.endpointPlatform)
    ) {
      return dockerFailure;
    }

    const versions = capturedDockerCommand(dependencies, endpoint, [
      "version",
      "--format",
      "{{json .Client.Version}}|{{json .Server.Version}}",
    ]);
    const [rawClientVersion, rawServerVersion, ...extraVersions] =
      versions.stdout.trim().split("|");
    const clientVersion = parsedJsonString(rawClientVersion ?? "");
    const serverVersion = parsedJsonString(rawServerVersion ?? "");
    if (
      !versions.succeeded ||
      clientVersion === null ||
      serverVersion === null ||
      extraVersions.length > 0 ||
      !isSupportedDockerVersion(clientVersion) ||
      !isSupportedDockerVersion(serverVersion)
    ) {
      return dockerFailure;
    }

    const operatingSystem = capturedDockerCommand(dependencies, endpoint, [
      "info",
      "--format",
      "{{.OSType}}\t{{.OperatingSystem}}",
    ]);
    const [operatingSystemType, operatingSystemName, ...extraFields] =
      operatingSystem.stdout.trim().split("\t");
    if (
      !operatingSystem.succeeded ||
      operatingSystemType !== "linux" ||
      operatingSystemName === undefined ||
      operatingSystemName.length === 0 ||
      extraFields.length > 0
    ) {
      return dockerFailure;
    }

    const docker = Object.freeze({
      desktop: operatingSystemName === "Docker Desktop",
      endpoint,
    });
    return Object.freeze({ docker });
  } catch {
    return dockerFailure;
  }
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
