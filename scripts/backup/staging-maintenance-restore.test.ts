import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  symlink,
  chmod,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  stagingFileRecord,
  type StagingDatabaseInventory,
} from "./staging-maintenance-inventory.js";
import {
  restoreRoleCreationStatements,
  restoreRoleStatements,
  safeStagingArchivePath,
  stagingRestoreContainerArguments,
  stagingMigrationReplaySql,
  stagingRestoreInitializationComplete,
  stagingRestoreInventoryQueryStatement,
  verifyRestoredStorageObjects,
  verifyStagingRestoreBundle,
} from "./staging-maintenance-restore.js";

import {
  stagingMaintenanceSources,
  type StagingMaintenanceSourceProfile,
} from "./staging-maintenance-source-profile.js";

const ref = "abcdefghijklmnopqrst";

test("replays parsed statements with delimiters and records the ledger in the same transaction", () => {
  const result = stagingMigrationReplaySql({
    filename: "20260920010000_synthetic.sql",
    name: "synthetic",
    version: "20260920010000",
    statements: [
      "begin",
      "set local statement_timeout='30s'",
      "select 'literal;semicolon'",
      "commit",
    ],
  });
  assert.match(
    result,
    /^begin;\nset local statement_timeout='30s';\nselect 'literal;semicolon';\ninsert/,
  );
  assert.match(result, /;\ncommit;$/);
  assert.throws(() =>
    stagingMigrationReplaySql({
      filename: "synthetic.sql",
      name: "synthetic",
      version: "20260920010000",
      statements: ["commit", "select 1"],
    }),
  );
});

test("recognizes only transaction wrappers after leading SQL comments", () => {
  const migration = {
    filename: "synthetic.sql",
    name: "synthetic",
    version: "20260920010000",
    statements: [
      "-- reviewed migration\n/* outer /* nested */ comment */\nbegin",
      "select '-- commit; /* literal */'",
      "-- close\ncommit",
    ],
  };
  assert.match(
    stagingMigrationReplaySql(migration),
    /^begin;\nselect '-- commit; \/\* literal \*\/'\;/,
  );
  assert.throws(() =>
    stagingMigrationReplaySql({
      ...migration,
      statements: ["select 1", "-- unexpected\ncommit", "select 2"],
    }),
  );
});
async function bundle(profile: StagingMaintenanceSourceProfile = "sending") {
  const root = await mkdtemp(path.join(tmpdir(), "staging-restore-test-"));
  await Promise.all([
    mkdir(path.join(root, "database")),
    mkdir(path.join(root, "platform")),
    mkdir(path.join(root, "storage/objects"), { recursive: true }),
  ]);
  const database: {
    -readonly [
      K in keyof StagingDatabaseInventory
    ]: StagingDatabaseInventory[K];
  } = {
    currentRevision: stagingMaintenanceSources[profile].head,
    minimumRuntimeRevision: stagingMaintenanceSources[profile].floor,
    migrationVersions: [stagingMaintenanceSources[profile].head],
    tables: [],
    security: {},
  };
  const data = {
    "database/full.dump": "synthetic archive bytes",
    "database/roles.sql":
      "CREATE ROLE provena_worker;\nALTER ROLE provena_worker WITH NOLOGIN;",
    "database/inventory.json": JSON.stringify(database),
    "platform/auth-config.json": "{}",
    "platform/storage-buckets.json": "[]",
    "storage/objects/0.bin": "synthetic private object",
  };
  const files = [];
  for (const [file, content] of Object.entries(data)) {
    await writeFile(path.join(root, file), content, { mode: 0o600 });
    files.push(await stagingFileRecord(path.join(root, file), file));
  }
  const manifest = {
    formatVersion: 1,
    environment: "staging",
    projectRef: ref,
    gitSha: "a".repeat(40),
    backupId: "synthetic",
    createdAt: "2026-09-19T00:00:00.000Z",
    database,
    files,
    storageObjects: [
      { bucket: "synthetic", name: "private.txt", ...files.at(-1)! },
    ],
  };
  const save = () =>
    writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest), {
      mode: 0o600,
    });
  await save();
  return { root, manifest, save };
}

test("accepts intact DB/Auth/Storage backup bytes in a private directory", async () => {
  const f = await bundle();
  try {
    assert.deepEqual(await verifyStagingRestoreBundle(f.root, ref), f.manifest);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("accepts the separately pinned Slack source and rejects a mixed source pair", async () => {
  const f = await bundle("slack");
  try {
    assert.deepEqual(await verifyStagingRestoreBundle(f.root, ref), f.manifest);
    f.manifest.database.minimumRuntimeRevision = "20260923073824";
    await f.save();
    await assert.rejects(verifyStagingRestoreBundle(f.root, ref));
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("requires every restored object to have the exact retained name and byte count", async () => {
  const f = await bundle();
  try {
    const manifest = await verifyStagingRestoreBundle(f.root, ref);
    const rows = manifest.storageObjects.map(({ bucket, name, bytes }) => ({
      bucket,
      name,
      bytes: String(bytes),
    }));
    verifyRestoredStorageObjects(manifest, rows);
    assert.throws(() =>
      verifyRestoredStorageObjects({ ...manifest, storageObjects: [] }, rows),
    );
    assert.throws(() =>
      verifyRestoredStorageObjects(manifest, [
        { ...rows[0]!, name: "different" },
      ]),
    );
    assert.throws(() =>
      verifyRestoredStorageObjects(manifest, [{ ...rows[0]!, bytes: "0" }]),
    );
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

for (const kind of [
  "wrong_project",
  "wrong_environment",
  "wrong_source",
  "changed_dump",
  "symlink",
  "traversal",
  "duplicate_file",
  "missing_auth_config",
  "missing_bucket_config",
  "different_inventory",
  "missing_object",
  "duplicate_object",
  "readable_directory",
] as const) {
  test(`refuses ${kind} before mounting or restoring a backup`, async () => {
    const f = await bundle();
    try {
      switch (kind) {
        case "wrong_project":
          f.manifest.projectRef = "z".repeat(20);
          break;
        case "wrong_environment":
          f.manifest.environment = "production";
          break;
        case "wrong_source":
          f.manifest.database.currentRevision = "20260920010000";
          break;
        case "changed_dump":
          await writeFile(path.join(f.root, "database/full.dump"), "tampered");
          break;
        case "symlink":
          await rm(path.join(f.root, "database/full.dump"));
          await symlink(
            path.join(f.root, "database/roles.sql"),
            path.join(f.root, "database/full.dump"),
          );
          break;
        case "traversal":
          f.manifest.files[0] = {
            ...f.manifest.files[0]!,
            path: "database/../../outside",
          };
          break;
        case "duplicate_file":
          f.manifest.files.push(f.manifest.files[0]!);
          break;
        case "missing_auth_config":
          f.manifest.files = f.manifest.files.filter(
            (file) => file.path !== "platform/auth-config.json",
          );
          break;
        case "missing_bucket_config":
          f.manifest.files = f.manifest.files.filter(
            (file) => file.path !== "platform/storage-buckets.json",
          );
          break;
        case "different_inventory":
          f.manifest.database.tables = [{ changed: true }] as never[];
          break;
        case "missing_object":
          f.manifest.storageObjects[0]!.path = "storage/objects/99.bin";
          break;
        case "duplicate_object":
          f.manifest.storageObjects.push(f.manifest.storageObjects[0]!);
          break;
        case "readable_directory":
          await chmod(f.root, 0o755);
          break;
      }
      await f.save();
      await assert.rejects(verifyStagingRestoreBundle(f.root, ref));
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });
}

test("archive paths cannot escape or address an arbitrary mount target", () => {
  for (const invalid of [
    "/tmp/dump",
    "database/../dump",
    "database//dump",
    "database/./dump",
    "database/a\\b",
    "database/a,b",
    "file",
    "storage/objects/../../x",
  ])
    assert.equal(safeStagingArchivePath(invalid), false);
  assert.equal(safeStagingArchivePath("database/full.dump"), true);
});

test("restores existing and quoted roles without dropping authoritative privileges", () => {
  const sql =
    'CREATE ROLE provena_worker;\nCREATE ROLE "quoted""role";\nALTER ROLE provena_worker WITH NOLOGIN NOSUPERUSER;\nGRANT provena_worker TO postgres WITH SET FALSE;';
  const converted = restoreRoleStatements(sql);
  assert.match(converted, /IF NOT EXISTS .*rolname='provena_worker'/);
  assert.match(converted, /rolname='quoted"role'/);
  assert.ok(
    converted.includes("ALTER ROLE provena_worker WITH NOLOGIN NOSUPERUSER;"),
  );
  assert.ok(
    converted.includes("GRANT provena_worker TO postgres WITH SET FALSE;"),
  );
  assert.throws(() =>
    restoreRoleStatements("CREATE ROLE staging_restore_admin;"),
  );
  assert.throws(() =>
    restoreRoleStatements("CREATE ROLE x;\nALTER ROLE x PASSWORD 'secret';"),
  );
  assert.throws(() => restoreRoleStatements("-- empty"));
});

test("creates archive roles before restore and defers authoritative attributes", () => {
  const sql =
    'CREATE ROLE postgres;\nCREATE ROLE "quoted""role";\nALTER ROLE postgres WITH NOSUPERUSER;\nGRANT postgres TO supabase_admin;';
  const initial = restoreRoleCreationStatements(sql);
  assert.match(initial, /rolname='postgres'/);
  assert.match(initial, /rolname='quoted"role'/);
  assert.ok(!initial.includes("ALTER ROLE"));
  assert.ok(!initial.includes("GRANT postgres"));
  assert.throws(() =>
    restoreRoleCreationStatements(
      "CREATE ROLE x;\nALTER ROLE x PASSWORD 'secret';",
    ),
  );
});

test("waits for final PostgreSQL initialization rather than temporary readiness", () => {
  assert.equal(
    stagingRestoreInitializationComplete("database is ready"),
    false,
  );
  assert.equal(
    stagingRestoreInitializationComplete(
      "PostgreSQL init process complete; ready for start up.\n",
    ),
    true,
  );
});

test("carries the protected inventory role across isolated psql queries", () => {
  const assumed = stagingRestoreInventoryQueryStatement(
    "set local role provena_migrator",
    undefined,
  );
  assert.deepEqual(assumed, { role: "provena_migrator" });
  const query = stagingRestoreInventoryQueryStatement(
    "select * from private.current_schema_state()",
    assumed.role,
  );
  assert.match(
    query.sql!,
    /^set role provena_migrator;\nset search_path to "\$user", public, extensions;\nselect coalesce/,
  );
  assert.equal(query.role, "provena_migrator");
  assert.deepEqual(
    stagingRestoreInventoryQueryStatement("reset role", query.role),
    {
      role: undefined,
    },
  );
  assert.throws(() =>
    stagingRestoreInventoryQueryStatement("set role postgres", undefined),
  );
});

test("removes staged lane references before their shared parent rows", async () => {
  const migration = await readFile(
    new URL(
      "../../supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const position = (sql: string) => {
    const index = migration.indexOf(sql);
    assert.notEqual(index, -1, sql);
    return index;
  };
  assert.ok(
    position("drop table if exists app.candidate_evaluations cascade;") <
      position("delete from app.ai_runs"),
  );
  assert.ok(
    position("delete from app.ai_runs") <
      position("delete from app.ai_prompt_versions"),
  );
  assert.ok(
    position("delete from app.job_runs") <
      position("delete from app.outbox_events"),
  );
  assert.ok(
    position("drop trigger if exists ai_run_sources_immutable") <
      position("delete from app.ai_run_sources"),
  );
  assert.ok(
    position("delete from app.ai_run_sources") <
      position("create trigger ai_run_sources_immutable"),
  );
  assert.ok(
    position("drop trigger if exists feedback_events_immutable") <
      position("delete from app.feedback_events"),
  );
  assert.ok(
    position("delete from app.feedback_events") <
      position("create trigger feedback_events_immutable"),
  );
});

test("restore container has no network, published port, mutable backup mount, or active cron", () => {
  const args = stagingRestoreContainerArguments(
    "/private/synthetic",
    `provena-staging-restore-${"a".repeat(32)}`,
    "10000000-0000-4000-8000-000000000001",
  );
  assert.equal(args[args.indexOf("--network") + 1], "none");
  assert.ok(args.includes("cron.launch_active_jobs=off"));
  assert.ok(
    args.includes(
      "type=bind,source=/private/synthetic,target=/recovery,readonly",
    ),
  );
  assert.ok(!args.some((arg) => /publish|54322|8288|docker.sock/.test(arg)));
  assert.throws(() =>
    stagingRestoreContainerArguments(
      "/private/a,b",
      `provena-staging-restore-${"a".repeat(32)}`,
      "10000000-0000-4000-8000-000000000001",
    ),
  );
});

test("production restore preserves full bundles for the reviewed sources only", async () => {
  for (const profile of [
    "sourcing",
    "review",
    "lineage",
    "judgement",
    "focus",
    "submissions",
    "outreach",
    "weekly_sending",
    "blank_subjects",
    "company_brain",
    "chat_sourcing_exa",
    "linkedin",
    "runtime_20261129",
  ] as const) {
    const f = await bundle(profile);
    const project = "rnhlaavrhzcjalzhsomi";
    try {
      f.manifest.environment = "production";
      f.manifest.projectRef = project;
      await f.save();
      assert.deepEqual(
        await verifyStagingRestoreBundle(f.root, project),
        f.manifest,
      );
      f.manifest.database.minimumRuntimeRevision = "20261008000000";
      await f.save();
      await assert.rejects(verifyStagingRestoreBundle(f.root, project));
      f.manifest.database.minimumRuntimeRevision =
        stagingMaintenanceSources[profile].floor;
      f.manifest.projectRef = ref;
      await f.save();
      await assert.rejects(verifyStagingRestoreBundle(f.root, ref));
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  }
});
