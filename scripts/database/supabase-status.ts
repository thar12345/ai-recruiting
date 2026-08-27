import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from "node:child_process";
import { pathToFileURL } from "node:url";

import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

const endpointFields = [
  ["API", "API_URL"],
  ["GraphQL", "GRAPHQL_URL"],
  ["Storage S3", "S3_STORAGE_URL"],
  ["Studio", "STUDIO_URL"],
  ["Local mail", "INBUCKET_URL"],
  ["Local mail", "MAILPIT_URL"],
] as const;

interface SpawnResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
  readonly stdout: string | null;
}

interface Dependencies {
  readonly nodeExecutable: string;
  readonly spawn: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptionsWithStringEncoding,
  ) => SpawnResult;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

function safeLoopbackEndpoint(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const endpoint = new URL(value);
  const isLoopback = ["127.0.0.1", "localhost", "[::1]"].includes(
    endpoint.hostname,
  );
  const isHttp =
    endpoint.protocol === "http:" || endpoint.protocol === "https:";

  if (
    !isLoopback ||
    !isHttp ||
    endpoint.username.length > 0 ||
    endpoint.password.length > 0 ||
    endpoint.search.length > 0 ||
    endpoint.hash.length > 0
  ) {
    throw new Error("Supabase returned a non-local or credentialed endpoint.");
  }

  return endpoint.toString().replace(/\/$/u, "");
}

export function formatSafeStatus(rawStatus: string): string {
  const parsed: unknown = JSON.parse(rawStatus);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Supabase returned an invalid status payload.");
  }

  const status = parsed as Record<string, unknown>;
  const lines = ["Local Supabase is running."];
  const emittedLabels = new Set<string>();

  for (const [label, field] of endpointFields) {
    if (!(field in status) || emittedLabels.has(label)) {
      continue;
    }

    const endpoint = safeLoopbackEndpoint(status[field]);
    if (endpoint !== undefined) {
      lines.push(`${label}: ${endpoint}`);
      emittedLabels.add(label);
    }
  }

  if (lines.length === 1) {
    throw new Error("Supabase returned no recognized local endpoints.");
  }

  lines.push("PostgreSQL: 127.0.0.1:54322 (credentials hidden)");
  lines.push("Local credentials are intentionally hidden by this command.");
  return lines.join("\n");
}

export function runSafeStatus(dependencies: Dependencies): number {
  const result = dependencies.spawn(
    dependencies.nodeExecutable,
    [supabaseCliEntrypoint, "status", "--output", "json"],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      shell: false,
    },
  );

  if (result.error !== undefined || result.status === null) {
    dependencies.stderr("Unable to read local Supabase status.");
    return 1;
  }

  if (result.status !== 0) {
    dependencies.stderr("The local Supabase stack is not running.");
    return result.status;
  }

  try {
    dependencies.stdout(formatSafeStatus(result.stdout ?? ""));
    return 0;
  } catch {
    dependencies.stderr("Supabase returned an unreadable local status.");
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  process.exitCode = runSafeStatus({
    nodeExecutable: process.execPath,
    spawn: (command, arguments_, options) =>
      spawnSync(command, arguments_, options),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  });
}
