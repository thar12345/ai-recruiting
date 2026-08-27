import { readFileSync, realpathSync, statSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { arch, platform } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

export const supabaseCliEntrypoint = fileURLToPath(
  new URL("../../node_modules/supabase/dist/supabase.js", import.meta.url),
);

const rootPackageJson = path.join(repositoryRoot, "package.json");
const exactVersion =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

const nativePackageSuffixes: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  darwin: { arm64: ["darwin-arm64"], x64: ["darwin-x64"] },
  linux: {
    arm64: ["linux-arm64", "linux-arm64-musl"],
    x64: ["linux-x64", "linux-x64-musl"],
  },
  win32: { arm64: ["windows-arm64"], x64: ["windows-x64"] },
};

export interface LocalSupabaseEnvironmentOptions {
  readonly apiPort?: number;
  readonly databasePort?: number;
  readonly homeDirectory?: string;
  readonly projectId?: string;
  readonly shadowPort?: number;
  readonly smtpPort?: number;
  readonly studioPort?: number;
  readonly usePgDeltaNext?: boolean;
}

export function localSupabaseEnvironment(
  options: LocalSupabaseEnvironmentOptions = {},
  inheritedEnvironment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const environment = { ...inheritedEnvironment };
  for (const name of Object.keys(environment)) {
    const normalizedName = name.toUpperCase();
    if (
      normalizedName.startsWith("DOCKER_") ||
      normalizedName.startsWith("GIT_") ||
      normalizedName.startsWith("SUPABASE_")
    ) {
      delete environment[name];
    }
  }

  environment.SUPABASE_NO_UPDATE_NOTIFIER = "1";
  environment.SUPABASE_TELEMETRY_DISABLED = "1";

  if (options.homeDirectory !== undefined) {
    if (
      options.homeDirectory.trim() !== options.homeDirectory ||
      !path.isAbsolute(options.homeDirectory) ||
      path.resolve(options.homeDirectory) !== options.homeDirectory
    ) {
      throw new Error("The local Supabase home directory is invalid.");
    }
    environment.SUPABASE_HOME = options.homeDirectory;
    environment.SUPABASE_NO_KEYRING = "1";
  }

  if (options.projectId !== undefined) {
    if (!/^[a-z0-9][a-z0-9.-]{0,39}$/u.test(options.projectId)) {
      throw new Error("The local Supabase project ID is invalid.");
    }
    environment.SUPABASE_PROJECT_ID = options.projectId;
  }
  for (const [name, port] of [
    ["SUPABASE_API_PORT", options.apiPort],
    ["SUPABASE_DB_PORT", options.databasePort],
    ["SUPABASE_DB_SHADOW_PORT", options.shadowPort],
    ["SUPABASE_LOCAL_SMTP_PORT", options.smtpPort],
    ["SUPABASE_STUDIO_PORT", options.studioPort],
  ] as const) {
    if (port === undefined) continue;
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
      throw new Error("A local Supabase port override is invalid.");
    }
    environment[name] = String(port);
  }
  if (options.usePgDeltaNext === true) {
    environment.SUPABASE_USE_PG_DELTA_NEXT = "1";
  }

  return environment;
}

function packageIdentity(
  dependencies: SupabaseCliInstallationDependencies,
  packageJsonPath: string,
): { readonly name: string; readonly version: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(dependencies.readFile(packageJsonPath));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      !("name" in parsed) ||
      typeof parsed.name !== "string" ||
      !("version" in parsed) ||
      typeof parsed.version !== "string"
    ) {
      return undefined;
    }
    return { name: parsed.name, version: parsed.version };
  } catch {
    return undefined;
  }
}

function expectedSupabaseCliVersion(
  dependencies: SupabaseCliInstallationDependencies,
): string | undefined {
  try {
    const parsed: unknown = JSON.parse(
      dependencies.readFile(dependencies.rootPackageJson),
    );
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      !("devDependencies" in parsed) ||
      typeof parsed.devDependencies !== "object" ||
      parsed.devDependencies === null ||
      Array.isArray(parsed.devDependencies) ||
      !("supabase" in parsed.devDependencies) ||
      typeof parsed.devDependencies.supabase !== "string" ||
      !exactVersion.test(parsed.devDependencies.supabase)
    ) {
      return undefined;
    }
    return parsed.devDependencies.supabase;
  } catch {
    return undefined;
  }
}

export interface SupabaseCliInstallationDependencies {
  readonly architecture: string;
  readonly entrypoint: string;
  readonly findPackageJson: (
    packageName: string,
    base: URL,
  ) => string | undefined;
  readonly platform: NodeJS.Platform;
  readonly readFile: (filePath: string) => string;
  readonly realpath: (filePath: string) => string;
  readonly rootPackageJson: string;
  readonly stat: (filePath: string) => {
    readonly isFile: () => boolean;
    readonly mode: number;
  };
}

export function resolveSupabaseCliBinaryFromInstallation(
  dependencies: SupabaseCliInstallationDependencies,
): string {
  try {
    const candidates =
      nativePackageSuffixes[dependencies.platform]?.[dependencies.architecture];
    if (candidates === undefined) throw new Error("unsupported runtime");

    const runtimePath =
      dependencies.platform === "win32" ? path.win32 : path.posix;
    const realEntrypoint = dependencies.realpath(dependencies.entrypoint);
    const wrapperPackageJson = runtimePath.resolve(
      runtimePath.dirname(realEntrypoint),
      "../package.json",
    );
    const wrapper = packageIdentity(dependencies, wrapperPackageJson);
    if (
      wrapper?.name !== "supabase" ||
      wrapper.version !== expectedSupabaseCliVersion(dependencies)
    ) {
      throw new Error("invalid wrapper");
    }

    for (const suffix of candidates) {
      try {
        const packageName = `@supabase/cli-${suffix}`;
        const packageJsonPath = dependencies.findPackageJson(
          packageName,
          pathToFileURL(realEntrypoint),
        );
        if (packageJsonPath === undefined) continue;

        const nativePackage = packageIdentity(dependencies, packageJsonPath);
        if (
          nativePackage?.name !== packageName ||
          nativePackage.version !== wrapper.version
        ) {
          continue;
        }

        const packageDirectory = dependencies.realpath(
          runtimePath.dirname(packageJsonPath),
        );
        const extension = dependencies.platform === "win32" ? ".exe" : "";
        const expectedBinary = runtimePath.join(
          packageDirectory,
          "bin",
          `supabase${extension}`,
        );
        const binary = dependencies.realpath(expectedBinary);
        const stats = dependencies.stat(binary);
        if (
          binary === expectedBinary &&
          stats.isFile() &&
          (dependencies.platform === "win32" || (stats.mode & 0o111) !== 0)
        ) {
          return binary;
        }
      } catch {
        // A broken optional candidate must not mask a valid platform fallback.
      }
    }
  } catch {
    // Resolution failures are reported through a fixed caller-owned message.
  }

  throw new Error("The pinned Supabase CLI binary is unavailable.");
}

export function resolveSupabaseCliBinary(): string {
  return resolveSupabaseCliBinaryFromInstallation({
    architecture: arch(),
    entrypoint: supabaseCliEntrypoint,
    findPackageJson: (packageName, base) => findPackageJSON(packageName, base),
    platform: platform(),
    readFile: (filePath) => readFileSync(filePath, "utf8"),
    realpath: (filePath) => realpathSync(filePath),
    rootPackageJson,
    stat: (filePath) => statSync(filePath),
  });
}
