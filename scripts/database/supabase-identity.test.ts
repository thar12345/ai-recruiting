import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { repositoryRoot } from "./supabase-cli.js";
import {
  createIsolatedSupabaseHome,
  deriveLocalSupabaseProjectId,
  isolatedSupabaseHomeIsFresh,
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
} from "./supabase-identity.js";

const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-identity-tests-"),
);
test.after(() => rmSync(fixtureRoot, { force: true, recursive: true }));

function createRepositoryFixture(name: string): string {
  const root = path.join(fixtureRoot, name);
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  return realpathSync.native(root);
}

test("derives stable, fixed-width, non-hosted worktree project IDs", () => {
  const vectors = [
    ["/workspace/provena-os", "provena-os-ee6d13688c86f4d073d17cb3857cf"],
    [
      "/workspace/provena-os-feature",
      "provena-os-bb9e5914d3eb41fcf249da5de2aa5",
    ],
    ["C:\\workspace\\provena-os", "provena-os-33563933f3199403a20beb482987a"],
    ["/workspace/Prøvena-功能", "provena-os-e382db43ddc4984d28dbce067b67c"],
  ] as const;

  for (const [worktree, expected] of vectors) {
    const projectId = deriveLocalSupabaseProjectId(worktree);
    assert.equal(projectId, expected);
    assert.equal(projectId.length, 40);
    assert.match(projectId, /^provena-os-[0-9a-f]{29}$/u);
    assert.doesNotMatch(projectId, /^[a-z]{20}$/u);
    assert.equal(deriveLocalSupabaseProjectId(worktree), projectId);
  }
  assert.notEqual(vectors[0][1], vectors[1][1]);
  for (const invalid of ["", "\0", "canonical\0identity"]) {
    assert.throws(
      () => deriveLocalSupabaseProjectId(invalid),
      /worktree identity is unavailable/u,
    );
  }
});

test("resolves one frozen physical identity across symlink aliases", () => {
  const physical = createRepositoryFixture("physical-worktree");
  const alias = path.join(fixtureRoot, "worktree-alias");
  symlinkSync(physical, alias, platform() === "win32" ? "junction" : "dir");

  const direct = resolveLocalSupabaseIdentity(physical);
  const throughAlias = resolveLocalSupabaseIdentity(alias);
  assert.deepEqual(throughAlias, direct);
  assert.equal(Object.isFrozen(direct), true);
  assert.equal(direct.workdir, physical);
  assert.equal(direct.projectId, deriveLocalSupabaseProjectId(physical));
  assert.equal(direct.networkId, `supabase_network_${direct.projectId}`);
  assert.equal(direct.networkId.length, 57);
  assert.equal(`supabase_edge_runtime_${direct.projectId}`.length, 62);
});

test(
  "realpaths symlink parents before interpreting dot-dot components",
  { skip: platform() === "win32" },
  () => {
    const physicalParent = createRepositoryFixture("physical-parent");
    const nestedWorktree = path.join(physicalParent, "nested-worktree");
    mkdirSync(path.join(nestedWorktree, "supabase"), { recursive: true });
    writeFileSync(path.join(nestedWorktree, "package.json"), "{}\n");
    writeFileSync(
      path.join(nestedWorktree, "supabase", "config.toml"),
      'project_id = "provena-os"\n',
    );
    const alias = path.join(fixtureRoot, "nested-alias");
    symlinkSync(nestedWorktree, alias, "dir");

    assert.deepEqual(
      resolveLocalSupabaseIdentity(`${alias}${path.sep}..`),
      resolveLocalSupabaseIdentity(physicalParent),
    );
  },
);

test("keeps distinct physical worktrees distinct and rejects unsafe roots", () => {
  const first = createRepositoryFixture("first-worktree");
  const second = createRepositoryFixture("second-worktree");
  assert.notEqual(
    resolveLocalSupabaseIdentity(first).projectId,
    resolveLocalSupabaseIdentity(second).projectId,
  );

  const regularFile = path.join(fixtureRoot, "not-a-directory");
  writeFileSync(regularFile, "not a repository\n");
  for (const candidate of [
    "relative/worktree",
    regularFile,
    path.join(fixtureRoot, "missing"),
    fixtureRoot,
  ]) {
    assert.throws(
      () => resolveLocalSupabaseIdentity(candidate),
      /^Error: The local Supabase worktree identity is unavailable\.$/u,
    );
  }
});

test(
  "rejects repository identity markers redirected through symlinks",
  { skip: platform() === "win32" },
  () => {
    const externalPackage = path.join(fixtureRoot, "external-package.json");
    const externalConfig = path.join(fixtureRoot, "external-config.toml");
    writeFileSync(externalPackage, "{}\n");
    writeFileSync(externalConfig, 'project_id = "provena-os"\n');

    const packageLinkRoot = path.join(fixtureRoot, "package-link-root");
    mkdirSync(path.join(packageLinkRoot, "supabase"), { recursive: true });
    symlinkSync(externalPackage, path.join(packageLinkRoot, "package.json"));
    writeFileSync(
      path.join(packageLinkRoot, "supabase", "config.toml"),
      'project_id = "provena-os"\n',
    );

    const configLinkRoot = path.join(fixtureRoot, "config-link-root");
    mkdirSync(path.join(configLinkRoot, "supabase"), { recursive: true });
    writeFileSync(path.join(configLinkRoot, "package.json"), "{}\n");
    symlinkSync(
      externalConfig,
      path.join(configLinkRoot, "supabase", "config.toml"),
    );

    for (const root of [packageLinkRoot, configLinkRoot]) {
      assert.throws(
        () => resolveLocalSupabaseIdentity(root),
        /worktree identity is unavailable/u,
      );
    }
  },
);

test("keeps tracked config generic while runtime identity is worktree-specific", () => {
  const configuration = readFileSync(
    new URL("../../supabase/config.toml", import.meta.url),
    "utf8",
  );
  const configuredProjectIds = [
    ...configuration.matchAll(/^project_id\s*=\s*"([^"]+)"\s*$/gmu),
  ].map((match) => match[1]);
  assert.deepEqual(configuredProjectIds, ["provena-os"]);
  assert.notEqual(localSupabaseIdentity.projectId, configuredProjectIds[0]);
  assert.equal(
    localSupabaseIdentity.workdir,
    realpathSync.native(repositoryRoot),
  );
});

test("creates a fresh private CLI home and removes all invocation state", () => {
  const first = createIsolatedSupabaseHome();
  assert.equal(path.isAbsolute(first.directory), true);
  assert.equal(first.directory.trim(), first.directory);
  assert.equal(realpathSync.native(first.directory), first.directory);
  assert.equal(lstatSync(first.directory).isDirectory(), true);
  assert.equal(lstatSync(first.directory).isSymbolicLink(), false);
  if (platform() !== "win32") {
    assert.equal(lstatSync(first.directory).mode & 0o077, 0);
  }
  assert.deepEqual(readdirSync(first.directory), []);
  assert.equal(isolatedSupabaseHomeIsFresh(first.directory), true);
  writeFileSync(path.join(first.directory, "access-token"), "stale-token\n");
  assert.equal(isolatedSupabaseHomeIsFresh(first.directory), false);
  assert.equal(first.dispose(), true);
  assert.equal(first.dispose(), true);
  assert.equal(existsSync(first.directory), false);

  const second = createIsolatedSupabaseHome();
  try {
    assert.notEqual(second.directory, first.directory);
    assert.deepEqual(readdirSync(second.directory), []);
  } finally {
    assert.equal(second.dispose(), true);
  }
});
