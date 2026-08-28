import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { arch, platform } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  localSupabaseEnvironment,
  repositoryRoot,
  resolveSupabaseCliBinary,
  resolveSupabaseCliBinaryFromInstallation,
  type SupabaseCliInstallationDependencies,
} from "./supabase-cli.js";

const pinnedVersion = "2.115.0";
const wrapperEntrypoint = "/store/supabase/dist/supabase.js";
const wrapperPackageJson = "/store/supabase/package.json";
const nativePackageDirectory = "/store/native";
const nativePackageJson = `${nativePackageDirectory}/package.json`;
const nativeBinary = `${nativePackageDirectory}/bin/supabase`;
const isolatedHomeDirectory = path.resolve(
  repositoryRoot,
  "supabase",
  ".temp",
  "test-cli-home",
);

interface InstallationOverrides {
  readonly binaryIsFile?: boolean;
  readonly binaryMode?: number;
  readonly binaryRealpath?: string;
  readonly findPackageJson?: SupabaseCliInstallationDependencies["findPackageJson"];
  readonly nativeName?: string;
  readonly nativeVersion?: string;
  readonly platform?: NodeJS.Platform;
  readonly rootVersion?: string;
  readonly wrapperName?: string;
  readonly wrapperVersion?: string;
}

function installation(
  overrides: InstallationOverrides = {},
): SupabaseCliInstallationDependencies {
  const runtimePlatform = overrides.platform ?? "darwin";
  const nativeName =
    overrides.nativeName ??
    `@supabase/cli-${runtimePlatform === "win32" ? "windows" : runtimePlatform}-x64`;
  const files = new Map([
    [
      "/repo/package.json",
      JSON.stringify({
        devDependencies: { supabase: overrides.rootVersion ?? pinnedVersion },
      }),
    ],
    [
      wrapperPackageJson,
      JSON.stringify({
        name: overrides.wrapperName ?? "supabase",
        version: overrides.wrapperVersion ?? pinnedVersion,
      }),
    ],
    [
      nativePackageJson,
      JSON.stringify({
        name: nativeName,
        version: overrides.nativeVersion ?? pinnedVersion,
      }),
    ],
  ]);

  return {
    architecture: "x64",
    entrypoint: wrapperEntrypoint,
    findPackageJson: overrides.findPackageJson ?? (() => nativePackageJson),
    platform: runtimePlatform,
    readFile: (filePath) => {
      const contents = files.get(filePath);
      if (contents === undefined)
        throw new Error(`missing fixture: ${filePath}`);
      return contents;
    },
    realpath: (filePath) =>
      filePath === nativeBinary
        ? (overrides.binaryRealpath ?? nativeBinary)
        : filePath,
    rootPackageJson: "/repo/package.json",
    stat: () => ({
      isFile: () => overrides.binaryIsFile ?? true,
      mode: overrides.binaryMode ?? 0o755,
    }),
  };
}

test("sanitizes inherited selectors and applies owned local overrides", () => {
  const inherited: NodeJS.ProcessEnv = {
    docker_cert_path: "/other/certificates",
    DOCKER_CONTEXT: "remote-builder",
    DOCKER_HOST: "tcp://remote.invalid:2376",
    Docker_Tls_Verify: "1",
    GIT_DIR: "/other/git",
    gIt_work_tree: "/other/worktree",
    PATH: "/runtime/bin",
    Supabase_Access_Token: "must-not-be-forwarded",
    SUPABASE_DB_PORT: "1",
    supabase_project_id: "other-project",
    SUPABASE_TELEMETRY_DISABLED: "0",
    SUPABASE_USE_PG_DELTA_NEXT: "0",
    SUPABASE_WORKDIR: "/other/project",
  };
  const original = { ...inherited };

  const environment = localSupabaseEnvironment(
    {
      apiPort: 54_321,
      databasePort: 54_322,
      homeDirectory: isolatedHomeDirectory,
      projectId: "provena-os",
      shadowPort: 54_320,
      smtpPort: 54_324,
      studioPort: 54_323,
      usePgDeltaNext: true,
    },
    inherited,
  );

  assert.deepEqual(environment, {
    PATH: "/runtime/bin",
    SUPABASE_API_PORT: "54321",
    SUPABASE_DB_PORT: "54322",
    SUPABASE_DB_SHADOW_PORT: "54320",
    SUPABASE_HOME: isolatedHomeDirectory,
    SUPABASE_NO_KEYRING: "1",
    SUPABASE_NO_UPDATE_NOTIFIER: "1",
    SUPABASE_PROJECT_ID: "provena-os",
    SUPABASE_LOCAL_SMTP_PORT: "54324",
    SUPABASE_STUDIO_PORT: "54323",
    SUPABASE_TELEMETRY_DISABLED: "1",
    SUPABASE_USE_PG_DELTA_NEXT: "1",
  });
  assert.deepEqual(inherited, original);
});

test("validates local project IDs and port overrides", () => {
  for (const projectId of ["a", "a".repeat(40), "provena-os", "a.b"])
    assert.equal(
      localSupabaseEnvironment({ projectId }, {}).SUPABASE_PROJECT_ID,
      projectId,
    );

  for (const projectId of [
    "",
    "UPPERCASE",
    "-leading",
    "contains/slash",
    "contains\nnewline",
    "a".repeat(41),
  ]) {
    assert.throws(
      () => localSupabaseEnvironment({ projectId }, {}),
      /project ID is invalid/u,
    );
  }

  for (const port of [1, 65_535]) {
    assert.equal(
      localSupabaseEnvironment({ databasePort: port }, {}).SUPABASE_DB_PORT,
      String(port),
    );
  }
  for (const port of [
    0,
    65_536,
    1.5,
    Number.NaN,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () => localSupabaseEnvironment({ shadowPort: port }, {}),
      /port override is invalid/u,
    );
  }
});

test("requires an absolute normalized isolated Supabase home", () => {
  assert.equal(localSupabaseEnvironment({}, {}).SUPABASE_NO_KEYRING, undefined);
  assert.equal(
    localSupabaseEnvironment({ homeDirectory: isolatedHomeDirectory }, {})
      .SUPABASE_HOME,
    isolatedHomeDirectory,
  );
  for (const homeDirectory of [
    "relative/home",
    `${isolatedHomeDirectory}${path.sep}..`,
    `${isolatedHomeDirectory} `,
  ]) {
    assert.throws(
      () => localSupabaseEnvironment({ homeDirectory }, {}),
      /home directory is invalid/u,
    );
  }
});

test("does not preserve an ambient pg-delta selector unless explicitly enabled", () => {
  assert.equal(
    localSupabaseEnvironment(
      { usePgDeltaNext: false },
      { SUPABASE_USE_PG_DELTA_NEXT: "1" },
    ).SUPABASE_USE_PG_DELTA_NEXT,
    undefined,
  );
  assert.equal(
    localSupabaseEnvironment(
      { usePgDeltaNext: true },
      { SUPABASE_USE_PG_DELTA_NEXT: "0" },
    ).SUPABASE_USE_PG_DELTA_NEXT,
    "1",
  );
});

test("resolves a matching pinned native installation", () => {
  assert.equal(
    resolveSupabaseCliBinaryFromInstallation(installation()),
    nativeBinary,
  );
});

test("rejects stale, mismatched, non-executable, and escaping installations", () => {
  for (const fixture of [
    installation({ rootVersion: "^2.115.0" }),
    installation({ wrapperName: "not-supabase" }),
    installation({ wrapperVersion: "2.114.0" }),
    installation({ nativeName: "@supabase/cli-darwin-arm64" }),
    installation({ nativeVersion: "2.114.0" }),
    installation({ binaryIsFile: false }),
    installation({ binaryMode: 0o644 }),
    installation({ binaryRealpath: "/outside/supabase" }),
    { ...installation(), architecture: "unsupported" },
  ]) {
    assert.throws(
      () => resolveSupabaseCliBinaryFromInstallation(fixture),
      /pinned Supabase CLI binary is unavailable/u,
    );
  }
});

test("falls through a broken Linux candidate without leaking its failure", () => {
  let lookups = 0;
  const fixture = installation({
    findPackageJson: (packageName) => {
      lookups += 1;
      if (packageName === "@supabase/cli-linux-x64") {
        throw new Error("sensitive broken candidate path");
      }
      return nativePackageJson;
    },
    nativeName: "@supabase/cli-linux-x64-musl",
    platform: "linux",
  });

  assert.equal(resolveSupabaseCliBinaryFromInstallation(fixture), nativeBinary);
  assert.equal(lookups, 2);
});

test("the production resolver returns the exact executable from the pinned package", () => {
  const binary = resolveSupabaseCliBinary();
  const packageDirectory = realpathSync(
    path.resolve(path.dirname(binary), ".."),
  );
  const packageManifest = JSON.parse(
    readFileSync(path.join(packageDirectory, "package.json"), "utf8"),
  ) as { readonly name?: unknown; readonly version?: unknown };
  const rootManifest = JSON.parse(
    readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
  ) as { readonly devDependencies?: { readonly supabase?: unknown } };
  const executableName = platform() === "win32" ? "supabase.exe" : "supabase";
  const expectedPackageNames = new Set(
    platform() === "linux"
      ? [`@supabase/cli-linux-${arch()}`, `@supabase/cli-linux-${arch()}-musl`]
      : [
          `@supabase/cli-${platform() === "win32" ? "windows" : platform()}-${arch()}`,
        ],
  );
  const stats = statSync(binary);

  assert.equal(path.isAbsolute(binary), true);
  assert.equal(binary, realpathSync(binary));
  assert.equal(binary, path.join(packageDirectory, "bin", executableName));
  assert.equal(
    typeof packageManifest.name === "string" &&
      expectedPackageNames.has(packageManifest.name),
    true,
  );
  assert.equal(packageManifest.version, rootManifest.devDependencies?.supabase);
  assert.equal(stats.isFile(), true);
  if (platform() !== "win32") assert.notEqual(stats.mode & 0o111, 0);
});
