import { spawnSync } from "node:child_process";

const checkTimeoutMilliseconds = 120_000;

export type LocalPrismaSchemaCheckOperation = "format" | "validate";

export interface LocalPrismaSchemaCheckInvocation {
  readonly cacheDirectory: string;
  readonly cliEntrypoint: string;
  readonly configPath: string;
  readonly directory: string;
  readonly homeDirectory: string;
  readonly schemaPath: string;
  readonly temporaryDirectory: string;
}

function checkEnvironment(
  invocation: LocalPrismaSchemaCheckInvocation,
): NodeJS.ProcessEnv {
  return Object.assign(Object.create(null) as NodeJS.ProcessEnv, {
    APPDATA: invocation.cacheDirectory,
    CHECKPOINT_DISABLE: "1",
    CI: "1",
    HOME: invocation.homeDirectory,
    LOCALAPPDATA: invocation.cacheDirectory,
    NO_COLOR: "1",
    PRISMA_HIDE_UPDATE_MESSAGE: "1",
    TEMP: invocation.temporaryDirectory,
    TMP: invocation.temporaryDirectory,
    TMPDIR: invocation.temporaryDirectory,
    USERPROFILE: invocation.homeDirectory,
    XDG_CACHE_HOME: invocation.cacheDirectory,
  });
}

/**
 * Run one non-database Prisma schema check with no inherited environment.
 * Database introspection remains isolated in local-prisma-introspection.ts,
 * where migration-authority lint protects its one exact command callsite.
 */
export function runLocalPrismaSchemaCheck(
  operation: LocalPrismaSchemaCheckOperation,
  invocation: LocalPrismaSchemaCheckInvocation,
): boolean {
  if (operation !== "format" && operation !== "validate") return false;

  try {
    const result = spawnSync(
      process.execPath,
      [
        invocation.cliEntrypoint,
        operation,
        "--config",
        invocation.configPath,
        "--schema",
        invocation.schemaPath,
      ],
      {
        cwd: invocation.directory,
        env: checkEnvironment(invocation),
        killSignal: "SIGKILL",
        shell: false,
        stdio: "ignore",
        timeout: checkTimeoutMilliseconds,
        windowsHide: true,
      },
    );
    return (
      result.error === undefined &&
      result.signal === null &&
      result.status === 0
    );
  } catch {
    return false;
  }
}
