import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants as fileSystemConstants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { platform, tmpdir, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  freezeLocalSupabaseAsyncResult,
  isLocalSupabaseProxy,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import { runLocalPrismaSchemaCheck } from "./local-prisma-schema-check.js";
import {
  createPrismaMultiSchemaIntrospectionSeed,
  sanitizePrismaMultiSchemaIntrospection,
} from "./prisma-projection.js";

const pinnedPrismaVersion = "7.10.0" as const;
const maximumSchemaUnits = 4 * 1_024 * 1_024;
const maximumSchemaBytes = 3 * maximumSchemaUnits;
const maximumManifestBytes = 128 * 1_024;
const maximumDatabaseUrlUnits = 2 * 1_024;
const maximumPasswordUnits = 512;
const pullTimeoutMilliseconds = 120_000;
const workspacePrefix = "provena-prisma-introspection-";
const schemaFilename = "schema.prisma" as const;
const configFilename = "prisma.config.ts" as const;
const checkConfig = 'export default { schema: "./schema.prisma" };\n' as const;
const pullConfig =
  'export default { datasource: { url: process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL }, schema: "./schema.prisma" };\n' as const;
const generalFailureMessage =
  "The local Prisma projection could not be introspected safely.";
const checkedSchemaFailureMessage =
  "The checked Prisma schema could not be verified safely.";
const installationFailureMessage =
  "The repository-pinned Prisma CLI installation could not be verified.";
const workspaceFailureMessage =
  "The isolated Prisma introspection workspace could not be verified.";
const checkFailureMessage =
  "The checked Prisma schema did not pass the pinned Prisma checks.";
const pullFailureMessage =
  "The local app schema could not be introspected with pinned Prisma.";
const cleanupFailureMessage =
  "The isolated Prisma introspection workspace could not be removed safely.";
const databaseUrlFailureMessage =
  "The local Prisma introspection URL is invalid.";

export interface LocalPrismaIntrospectionInstallation {
  readonly cliEntrypoint: string;
}

export interface LocalPrismaIntrospectionRun {
  readonly cacheDirectory: string;
  readonly configPath: string;
  readonly directory: string;
  readonly homeDirectory: string;
  readonly schemaPath: string;
  readonly temporaryDirectory: string;
}

export type LocalPrismaIntrospectionRunName = "check" | "first" | "second";

export interface LocalPrismaIntrospectionWorkspace {
  readonly check: LocalPrismaIntrospectionRun;
  readonly dispose: () => boolean;
  readonly first: LocalPrismaIntrospectionRun;
  readonly pullSchema: string;
  readonly root: string;
  readonly second: LocalPrismaIntrospectionRun;
  readonly verify: (
    run: LocalPrismaIntrospectionRunName,
    expectedSchema: string,
  ) => boolean;
}

export interface LocalPrismaIntrospectionResult {
  readonly checkedSchema: string;
  readonly firstEnrichedLiveSchema: string;
  readonly secondEnrichedLiveSchema: string;
}

export class LocalPrismaIntrospectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalPrismaIntrospectionError";
  }
}

function failure(
  message = generalFailureMessage,
): LocalPrismaIntrospectionError {
  return new LocalPrismaIntrospectionError(message);
}

function exactErrno(error: unknown, code: string): boolean {
  try {
    return (
      typeof error === "object" &&
      error !== null &&
      !isLocalSupabaseProxy(error) &&
      (error as NodeJS.ErrnoException).code === code
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function metadataIdentityMatches(left: Stats, right: Stats): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

function readBoundedFile(filePath: string, maximumBytes: number): Buffer {
  let descriptor: number | undefined;
  try {
    const before = lstatSync(filePath);
    if (
      before.isSymbolicLink() ||
      !before.isFile() ||
      !Number.isSafeInteger(before.size) ||
      before.size < 0 ||
      before.size > maximumBytes
    ) {
      throw failure();
    }

    const noFollow =
      typeof fileSystemConstants.O_NOFOLLOW === "number"
        ? fileSystemConstants.O_NOFOLLOW
        : 0;
    descriptor = openSync(filePath, fileSystemConstants.O_RDONLY | noFollow);
    const opened = fstatSync(descriptor);
    if (!metadataIdentityMatches(before, opened)) throw failure();

    const contents = Buffer.allocUnsafe(opened.size + 1);
    let offset = 0;
    while (offset < contents.length) {
      const count = readSync(
        descriptor,
        contents,
        offset,
        contents.length - offset,
        null,
      );
      if (count === 0) break;
      offset += count;
    }
    const after = fstatSync(descriptor);
    if (
      offset !== opened.size ||
      offset > maximumBytes ||
      !metadataIdentityMatches(opened, after)
    ) {
      throw failure();
    }
    return Buffer.from(contents.subarray(0, offset));
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function decodeUtf8(contents: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(contents);
}

function readBoundedUtf8File(filePath: string, maximumBytes: number): string {
  return decodeUtf8(readBoundedFile(filePath, maximumBytes));
}

function isSchemaText(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return (
      value.length > 0 &&
      value.length <= maximumSchemaUnits &&
      Buffer.byteLength(value, "utf8") <= maximumSchemaBytes &&
      !value.includes("\0") &&
      !value.includes("\f") &&
      !value.startsWith("\uFEFF")
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function canonicalRepositoryRoot(): string {
  const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
  return realpathSync.native(sourceRoot);
}

function parsedJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      !isLocalSupabaseProxy(parsed) &&
      Object.getPrototypeOf(parsed) === Object.prototype
      ? (parsed as Record<string, unknown>)
      : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function ownJsonObject(
  value: Record<string, unknown>,
  property: string,
): Record<string, unknown> | null {
  const descriptor = Object.getOwnPropertyDescriptor(value, property);
  if (
    descriptor === undefined ||
    !("value" in descriptor) ||
    typeof descriptor.value !== "object" ||
    descriptor.value === null ||
    Array.isArray(descriptor.value) ||
    isLocalSupabaseProxy(descriptor.value) ||
    Object.getPrototypeOf(descriptor.value) !== Object.prototype
  ) {
    return null;
  }
  return descriptor.value as Record<string, unknown>;
}

function ownJsonValue(
  value: Record<string, unknown>,
  property: string,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, property);
  return descriptor !== undefined && "value" in descriptor
    ? descriptor.value
    : undefined;
}

export function readCheckedPrismaSchema(): string {
  try {
    const root = canonicalRepositoryRoot();
    const schemaPath = path.join(
      root,
      "packages",
      "database",
      "prisma",
      schemaFilename,
    );
    if (realpathSync.native(schemaPath) !== schemaPath) {
      throw failure(checkedSchemaFailureMessage);
    }
    const schema = readBoundedUtf8File(schemaPath, maximumSchemaBytes);
    if (!isSchemaText(schema)) throw failure(checkedSchemaFailureMessage);
    return schema;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    throw caught instanceof LocalPrismaIntrospectionError
      ? caught
      : failure(checkedSchemaFailureMessage);
  }
}

export function resolvePinnedPrismaIntrospectionInstallation(): LocalPrismaIntrospectionInstallation {
  try {
    const root = canonicalRepositoryRoot();
    const packageDirectory = path.join(root, "packages", "database");
    const checkedManifestPath = path.join(packageDirectory, "package.json");
    if (realpathSync.native(checkedManifestPath) !== checkedManifestPath) {
      throw failure(installationFailureMessage);
    }
    const checkedManifest = parsedJsonObject(
      readBoundedUtf8File(checkedManifestPath, maximumManifestBytes),
    );
    const checkedDependencies =
      checkedManifest === null
        ? null
        : ownJsonObject(checkedManifest, "devDependencies");
    if (
      checkedDependencies === null ||
      ownJsonValue(checkedDependencies, "prisma") !== pinnedPrismaVersion
    ) {
      throw failure(installationFailureMessage);
    }

    const linkedPackageDirectory = path.join(
      packageDirectory,
      "node_modules",
      "prisma",
    );
    const installedManifestPath = realpathSync.native(
      path.join(linkedPackageDirectory, "package.json"),
    );
    const cliEntrypoint = realpathSync.native(
      path.join(linkedPackageDirectory, "build", "index.js"),
    );
    const storePrefix = path.join(root, "node_modules", ".pnpm") + path.sep;
    const installedPackageDirectory = path.dirname(installedManifestPath);
    if (
      !installedManifestPath.startsWith(storePrefix) ||
      path.basename(installedPackageDirectory) !== "prisma" ||
      path.basename(path.dirname(installedPackageDirectory)) !==
        "node_modules" ||
      cliEntrypoint !==
        path.join(installedPackageDirectory, "build", "index.js")
    ) {
      throw failure(installationFailureMessage);
    }

    const installedManifest = parsedJsonObject(
      readBoundedUtf8File(installedManifestPath, maximumManifestBytes),
    );
    const installedBin =
      installedManifest === null
        ? null
        : ownJsonObject(installedManifest, "bin");
    if (
      installedManifest === null ||
      installedBin === null ||
      ownJsonValue(installedManifest, "name") !== "prisma" ||
      ownJsonValue(installedManifest, "version") !== pinnedPrismaVersion ||
      ownJsonValue(installedBin, "prisma") !== "build/index.js"
    ) {
      throw failure(installationFailureMessage);
    }
    const cliMetadata = lstatSync(cliEntrypoint);
    if (cliMetadata.isSymbolicLink() || !cliMetadata.isFile()) {
      throw failure(installationFailureMessage);
    }
    return Object.freeze({ cliEntrypoint });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    throw caught instanceof LocalPrismaIntrospectionError
      ? caught
      : failure(installationFailureMessage);
  }
}

function currentUid(): number | null {
  if (platform() === "win32") return null;
  const uid = userInfo().uid;
  return Number.isSafeInteger(uid) && uid >= 0 ? uid : null;
}

function privateMetadata(
  metadata: Stats,
  kind: "directory" | "file",
  uid: number | null,
): boolean {
  const expectedMode = kind === "directory" ? 0o700 : 0o600;
  return (
    !metadata.isSymbolicLink() &&
    (kind === "directory" ? metadata.isDirectory() : metadata.isFile()) &&
    (kind === "directory" || metadata.nlink === 1) &&
    (uid === null ||
      (metadata.uid === uid && (metadata.mode & 0o777) === expectedMode))
  );
}

function canonicalPrivateDirectory(
  directory: string,
  uid: number | null,
): boolean {
  try {
    return (
      path.isAbsolute(directory) &&
      path.resolve(directory) === directory &&
      privateMetadata(lstatSync(directory), "directory", uid) &&
      realpathSync.native(directory) === directory
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function writePrivateFile(filePath: string, contents: string): void {
  writeFileSync(filePath, contents, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  chmodSync(filePath, 0o600);
}

function createRun(
  root: string,
  name: "check" | "pull-1" | "pull-2",
  config: string,
  schema: string,
): LocalPrismaIntrospectionRun {
  const directory = path.join(root, name);
  mkdirSync(directory, { mode: 0o700, recursive: false });
  chmodSync(directory, 0o700);
  const homeDirectory = path.join(directory, "home");
  const cacheDirectory = path.join(directory, "cache");
  const temporaryDirectory = path.join(directory, "tmp");
  for (const child of [homeDirectory, cacheDirectory, temporaryDirectory]) {
    mkdirSync(child, { mode: 0o700, recursive: false });
    chmodSync(child, 0o700);
  }
  const configPath = path.join(directory, configFilename);
  const schemaPath = path.join(directory, schemaFilename);
  writePrivateFile(configPath, config);
  writePrivateFile(schemaPath, schema);
  return Object.freeze({
    cacheDirectory,
    configPath,
    directory,
    homeDirectory,
    schemaPath,
    temporaryDirectory,
  });
}

function expectedRunPaths(
  root: string,
  name: "check" | "pull-1" | "pull-2",
): LocalPrismaIntrospectionRun {
  const directory = path.join(root, name);
  return {
    cacheDirectory: path.join(directory, "cache"),
    configPath: path.join(directory, configFilename),
    directory,
    homeDirectory: path.join(directory, "home"),
    schemaPath: path.join(directory, schemaFilename),
    temporaryDirectory: path.join(directory, "tmp"),
  };
}

function runsMatch(
  actual: LocalPrismaIntrospectionRun,
  expected: LocalPrismaIntrospectionRun,
): boolean {
  return (
    actual.cacheDirectory === expected.cacheDirectory &&
    actual.configPath === expected.configPath &&
    actual.directory === expected.directory &&
    actual.homeDirectory === expected.homeDirectory &&
    actual.schemaPath === expected.schemaPath &&
    actual.temporaryDirectory === expected.temporaryDirectory
  );
}

function workspaceRunIsSafe(
  root: string,
  name: "check" | "pull-1" | "pull-2",
  run: LocalPrismaIntrospectionRun,
  expectedConfig: string,
  expectedSchema: string,
  uid: number | null,
): boolean {
  try {
    const expected = expectedRunPaths(root, name);
    if (!runsMatch(run, expected)) return false;
    if (
      !canonicalPrivateDirectory(run.directory, uid) ||
      !canonicalPrivateDirectory(run.homeDirectory, uid) ||
      !canonicalPrivateDirectory(run.cacheDirectory, uid) ||
      !canonicalPrivateDirectory(run.temporaryDirectory, uid)
    ) {
      return false;
    }
    for (const filePath of [run.configPath, run.schemaPath]) {
      if (!privateMetadata(lstatSync(filePath), "file", uid)) return false;
      if (realpathSync.native(filePath) !== filePath) return false;
    }
    return (
      readBoundedUtf8File(run.configPath, 4 * 1_024) === expectedConfig &&
      readBoundedUtf8File(run.schemaPath, maximumSchemaBytes) === expectedSchema
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function workspaceRootIsSafe(
  root: string,
  temporaryRoot: string,
  uid: number | null,
): boolean {
  return (
    path.dirname(root) === temporaryRoot &&
    path.basename(root).startsWith(workspacePrefix) &&
    canonicalPrivateDirectory(root, uid)
  );
}

export function createLocalPrismaIntrospectionWorkspace(
  checkedSchema: string,
): LocalPrismaIntrospectionWorkspace {
  if (!isSchemaText(checkedSchema)) throw failure(workspaceFailureMessage);

  let root: string | undefined;
  try {
    const pullSchema = createPrismaMultiSchemaIntrospectionSeed(checkedSchema);
    if (!isSchemaText(pullSchema)) throw failure(workspaceFailureMessage);
    const temporaryRoot = realpathSync.native(tmpdir());
    const uid = currentUid();
    if (!path.isAbsolute(temporaryRoot)) throw failure(workspaceFailureMessage);
    root = mkdtempSync(path.join(temporaryRoot, workspacePrefix));
    const workspaceRoot = root;
    chmodSync(workspaceRoot, 0o700);
    if (!workspaceRootIsSafe(workspaceRoot, temporaryRoot, uid)) {
      throw failure(workspaceFailureMessage);
    }

    const check = createRun(workspaceRoot, "check", checkConfig, checkedSchema);
    const first = createRun(workspaceRoot, "pull-1", pullConfig, pullSchema);
    const second = createRun(workspaceRoot, "pull-2", pullConfig, pullSchema);
    let disposed = false;

    const verify = (
      run: LocalPrismaIntrospectionRunName,
      expectedSchema: string,
    ): boolean => {
      if (disposed || !isSchemaText(expectedSchema)) return false;
      if (!workspaceRootIsSafe(workspaceRoot, temporaryRoot, uid)) return false;
      if (run === "check") {
        return workspaceRunIsSafe(
          workspaceRoot,
          "check",
          check,
          checkConfig,
          expectedSchema,
          uid,
        );
      }
      if (run === "first") {
        return workspaceRunIsSafe(
          workspaceRoot,
          "pull-1",
          first,
          pullConfig,
          expectedSchema,
          uid,
        );
      }
      if (run === "second") {
        return workspaceRunIsSafe(
          workspaceRoot,
          "pull-2",
          second,
          pullConfig,
          expectedSchema,
          uid,
        );
      }
      return false;
    };

    const dispose = (): boolean => {
      if (disposed) return false;
      disposed = true;
      try {
        if (!workspaceRootIsSafe(workspaceRoot, temporaryRoot, uid))
          return false;
        rmSync(workspaceRoot, { force: false, maxRetries: 0, recursive: true });
        try {
          lstatSync(workspaceRoot);
          return false;
        } catch (caught) {
          return exactErrno(caught, "ENOENT");
        }
      } catch (caught) {
        sinkRejectedLocalSupabasePromise(caught);
        return false;
      }
    };

    const workspace = Object.freeze({
      check,
      dispose,
      first,
      pullSchema,
      root: workspaceRoot,
      second,
      verify,
    });
    if (
      !verify("check", checkedSchema) ||
      !verify("first", pullSchema) ||
      !verify("second", pullSchema)
    ) {
      throw failure(workspaceFailureMessage);
    }
    return workspace;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    let cleanupFailed = false;
    if (root !== undefined) {
      try {
        rmSync(root, { force: true, maxRetries: 0, recursive: true });
      } catch (cleanupCaught) {
        sinkRejectedLocalSupabasePromise(cleanupCaught);
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) throw failure(cleanupFailureMessage);
    throw caught instanceof LocalPrismaIntrospectionError
      ? caught
      : failure(workspaceFailureMessage);
  }
}

function pullEnvironment(
  databaseUrl: string,
  run: LocalPrismaIntrospectionRun,
): NodeJS.ProcessEnv {
  return Object.assign(Object.create(null) as NodeJS.ProcessEnv, {
    APPDATA: run.cacheDirectory,
    CHECKPOINT_DISABLE: "1",
    CI: "1",
    HOME: run.homeDirectory,
    LOCALAPPDATA: run.cacheDirectory,
    NO_COLOR: "1",
    PRISMA_HIDE_UPDATE_MESSAGE: "1",
    PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: databaseUrl,
    TEMP: run.temporaryDirectory,
    TMP: run.temporaryDirectory,
    TMPDIR: run.temporaryDirectory,
    USERPROFILE: run.homeDirectory,
    XDG_CACHE_HOME: run.cacheDirectory,
  });
}

export function isLocalPrismaIntrospectionUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximumDatabaseUrlUnits ||
    /[\0\s]/u.test(value)
  ) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.toString() === value &&
      parsed.protocol === "postgresql:" &&
      parsed.username === "postgres" &&
      parsed.password.length > 0 &&
      parsed.password.length <= maximumPasswordUnits &&
      parsed.hostname === "127.0.0.1" &&
      parsed.port === "54322" &&
      parsed.pathname === "/postgres" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function runLocalPrismaPull(
  databaseUrl: string,
  installation: LocalPrismaIntrospectionInstallation,
  run: LocalPrismaIntrospectionRun,
): string {
  if (!isLocalPrismaIntrospectionUrl(databaseUrl)) {
    throw failure(databaseUrlFailureMessage);
  }
  try {
    const prismaCliEntrypoint = installation.cliEntrypoint;
    const configPath = run.configPath;
    const schemaPath = run.schemaPath;
    const temporaryDirectory = run.directory;
    const result = spawnSync(
      process.execPath,
      [
        prismaCliEntrypoint,
        "db",
        "pull",
        "--print",
        "--config",
        configPath,
        "--schema",
        schemaPath,
        "--schemas",
        "app,auth",
      ],
      {
        cwd: temporaryDirectory,
        encoding: "buffer",
        env: pullEnvironment(databaseUrl, run),
        killSignal: "SIGKILL",
        maxBuffer: maximumSchemaBytes + 1,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: pullTimeoutMilliseconds,
        windowsHide: true,
      },
    );
    if (
      result.error !== undefined ||
      result.signal !== null ||
      result.status !== 0 ||
      !Buffer.isBuffer(result.stdout) ||
      result.stdout.length > maximumSchemaBytes
    ) {
      throw failure(pullFailureMessage);
    }
    const output = decodeUtf8(result.stdout);
    if (!isSchemaText(output)) throw failure(pullFailureMessage);
    return output;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    throw failure(pullFailureMessage);
  }
}

/**
 * Validate and format an isolated copy of the checked query projection, then
 * perform two independent non-force app/Auth enrichment pulls from separate
 * exact derived seeds. Managed Auth blocks and the reviewed cross-schema
 * relation metadata are removed before returning the app-only projections.
 * This function does not discover or start Supabase, mutate a schema, compare
 * projections, or expose a product model.
 */
export function introspectLocalPrismaProjection(
  databaseUrl: string,
): LocalPrismaIntrospectionResult {
  if (!isLocalPrismaIntrospectionUrl(databaseUrl)) {
    throw failure(databaseUrlFailureMessage);
  }
  let workspace: LocalPrismaIntrospectionWorkspace | undefined;
  let result: LocalPrismaIntrospectionResult | undefined;
  let operationFailure: LocalPrismaIntrospectionError | undefined;

  try {
    const checkedSchema = readCheckedPrismaSchema();
    const installation = resolvePinnedPrismaIntrospectionInstallation();
    workspace = createLocalPrismaIntrospectionWorkspace(checkedSchema);

    if (workspace.verify("check", checkedSchema) !== true) {
      throw failure(workspaceFailureMessage);
    }
    for (const operation of ["validate", "format"] as const) {
      if (
        runLocalPrismaSchemaCheck(operation, {
          cacheDirectory: workspace.check.cacheDirectory,
          cliEntrypoint: installation.cliEntrypoint,
          configPath: workspace.check.configPath,
          directory: workspace.check.directory,
          homeDirectory: workspace.check.homeDirectory,
          schemaPath: workspace.check.schemaPath,
          temporaryDirectory: workspace.check.temporaryDirectory,
        }) !== true ||
        workspace.verify("check", checkedSchema) !== true
      ) {
        throw failure(checkFailureMessage);
      }
    }

    const pullSchema = workspace.pullSchema;
    const pull = (
      name: "first" | "second",
      run: LocalPrismaIntrospectionRun,
    ): string => {
      if (workspace?.verify(name, pullSchema) !== true) {
        throw failure(workspaceFailureMessage);
      }
      const rawSchema = runLocalPrismaPull(databaseUrl, installation, run);
      if (workspace?.verify(name, pullSchema) !== true) {
        throw failure(pullFailureMessage);
      }
      const liveSchema = sanitizePrismaMultiSchemaIntrospection(rawSchema);
      if (!isSchemaText(liveSchema)) throw failure(pullFailureMessage);
      return liveSchema;
    };

    const firstEnrichedLiveSchema = pull("first", workspace.first);
    const secondEnrichedLiveSchema = pull("second", workspace.second);
    result = freezeLocalSupabaseAsyncResult({
      checkedSchema,
      firstEnrichedLiveSchema,
      secondEnrichedLiveSchema,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    operationFailure =
      caught instanceof LocalPrismaIntrospectionError ? caught : failure();
  }

  if (workspace !== undefined) {
    try {
      if (workspace.dispose() !== true) {
        operationFailure = failure(cleanupFailureMessage);
      }
    } catch (caught) {
      sinkRejectedLocalSupabasePromise(caught);
      operationFailure = failure(cleanupFailureMessage);
    }
  }

  if (operationFailure !== undefined || result === undefined) {
    throw operationFailure ?? failure();
  }
  return result;
}
