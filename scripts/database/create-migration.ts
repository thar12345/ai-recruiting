import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { pathToFileURL } from "node:url";

import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

const migrationNamePattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
const maximumMigrationNameLength = 100;

interface SpawnResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
}

interface Dependencies {
  readonly nodeExecutable: string;
  readonly spawn: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptions,
  ) => SpawnResult;
  readonly stderr: (message: string) => void;
}

function validMigrationName(arguments_: readonly string[]): string | undefined {
  const normalizedArguments =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;

  if (normalizedArguments.length !== 1) {
    return undefined;
  }

  const [name] = normalizedArguments;
  if (
    name === undefined ||
    name.length > maximumMigrationNameLength ||
    name !== name.trim() ||
    !migrationNamePattern.test(name)
  ) {
    return undefined;
  }

  return name;
}

export function runCreateMigration(
  arguments_: readonly string[],
  dependencies: Dependencies,
): number {
  const name = validMigrationName(arguments_);
  if (name === undefined) {
    dependencies.stderr(
      "Usage: pnpm db:migration:new -- <lowercase_snake_case_name>",
    );
    return 2;
  }

  const result = dependencies.spawn(
    dependencies.nodeExecutable,
    [supabaseCliEntrypoint, "migration", "new", name],
    {
      cwd: repositoryRoot,
      shell: false,
      stdio: "inherit",
    },
  );

  if (result.error !== undefined) {
    dependencies.stderr("The repository-pinned Supabase CLI could not start.");
    return 1;
  }

  if (result.status === null) {
    dependencies.stderr(
      result.signal === null
        ? "The Supabase CLI ended without an exit status."
        : "The Supabase CLI was interrupted before creating the migration.",
    );
    return 1;
  }

  return result.status;
}

const [invokedModule, ...arguments_] = process.argv.slice(1);
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  process.exitCode = runCreateMigration(arguments_, {
    nodeExecutable: process.execPath,
    spawn: (command, arguments_, options) =>
      spawnSync(command, arguments_, options),
    stderr: (message) => console.error(message),
  });
}
