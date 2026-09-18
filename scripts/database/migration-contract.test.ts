import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  type MigrationFile,
  type MigrationInventoryDependencies,
  isValidMigrationVersion,
  parseMigrationFilename,
  readMigrationInventory,
  splitSupabaseSql,
} from "./migration-contract.js";

const trackedFiles: MigrationInventoryDependencies = {
  isIgnored: () => false,
  isTracked: () => true,
};
const firstMigration: MigrationFile = {
  filename: "20260228010203_create_foundation.sql",
  name: "create_foundation",
  statements: ["select 1"],
  version: "20260228010203",
};
const secondMigration: MigrationFile = {
  filename: "20260301010203_add_index.sql",
  name: "add_index",
  statements: ["select 2"],
  version: "20260301010203",
};

async function withTemporaryRoot(
  callback: (root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "provena-migrations-test-"));
  try {
    await callback(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

async function createMigrationsDirectory(root: string): Promise<string> {
  const migrations = path.join(root, "supabase/migrations");
  await mkdir(migrations, { recursive: true });
  return migrations;
}

test("validates real fourteen-digit UTC migration timestamps", () => {
  assert.equal(isValidMigrationVersion("20240229010203"), true);
  assert.equal(isValidMigrationVersion("20260229010203"), false);
  assert.equal(isValidMigrationVersion("20261301000000"), false);
  assert.equal(isValidMigrationVersion("20261231240000"), false);
  assert.equal(isValidMigrationVersion("20261231235960"), false);
  assert.equal(isValidMigrationVersion("2026123123595"), false);
});

test("parses only strict migration filenames", () => {
  assert.deepEqual(
    parseMigrationFilename("20260827114317_create_database_foundations.sql"),
    {
      filename: "20260827114317_create_database_foundations.sql",
      name: "create_database_foundations",
      version: "20260827114317",
    },
  );

  for (const filename of [
    "20260827114317_Create_database.sql",
    "20260827114317_create-database.sql",
    "20260827114317__create_database.sql",
    "20260827114317_create_database.txt",
    "20260229000000_impossible_date.sql",
    `20260827114317_a${"b".repeat(100)}.sql`,
  ]) {
    assert.throws(() => parseMigrationFilename(filename));
  }
});

test("splits SQL with the pinned Supabase statement boundaries", () => {
  assert.deepEqual(
    splitSupabaseSql(`-- leading; comment
select ';';
select $$dollar; body$$;
/* outer; /* nested; */ done; */
select (1);`),
    [
      "-- leading; comment\nselect ';'",
      "select $$dollar; body$$",
      "/* outer; /* nested; */ done; */\nselect (1)",
    ],
  );

  assert.deepEqual(splitSupabaseSql("select 'escaped ''; still'; select 2;"), [
    "select 'escaped ''; still'",
    "select 2",
  ]);

  assert.deepEqual(splitSupabaseSql("select $a²$foo; bar$a²$ language sql;"), [
    "select $a²$foo",
    "bar$a²$ language sql",
  ]);

  assert.deepEqual(splitSupabaseSql("select '\\'; select 1;"), [
    "select '\\'",
    "select 1",
  ]);

  assert.deepEqual(splitSupabaseSql("𐐀begin atomic; select 1;"), [
    "𐐀begin atomic",
    "select 1",
  ]);

  assert.deepEqual(
    splitSupabaseSql(`create function app.answer()
returns integer
language sql
begin atomic
  select 1;
  select 2;
end;
select 3;`),
    [
      `create function app.answer()
returns integer
language sql
begin atomic
  select 1;
  select 2;
end`,
      "select 3",
    ],
  );
});

test("rejects unterminated SQL parser states", () => {
  for (const sql of [
    "select 'unterminated",
    "select $$unterminated",
    "select (1",
    "/* unterminated",
    "begin atomic select 1;",
  ]) {
    assert.throws(() => splitSupabaseSql(sql));
  }
});

test("sending QA migrations restore the session before Supabase bookkeeping", async () => {
  for (const filename of [
    "20260914030000_preserve_reply_stops_across_resume.sql",
    "20260914040000_complete_sequences_from_confirmed_sends.sql",
    "20260914045000_recover_exact_step_bounce_before_send.sql",
    "20260914050000_recover_missing_send_observations.sql",
    "20260914060000_project_late_member_replies.sql",
    "20260915010000_sending_resume_safety_pause.sql",
    "20260915020000_reconcile_superseded_day_controls.sql",
    "20260915030000_bind_sending_day_release_authority.sql",
    "20260915040000_recover_pending_sending_commands.sql",
    "20260915050000_replan_remaining_sequence_steps.sql",
    "20260915060000_attribute_resumed_sequence_sends.sql",
    "20260915070001_project_current_sequence_plan_progress.sql",
    "20260915080000_confirm_resumed_sending_day_projection.sql",
    "20260915090000_restore_sequence_plan_history.sql",
    "20260916140000_enforce_sending_history_email_budget.sql",
    "20260917000000_extract_reply_stop_cascade.sql",
    "20260917043000_count_unmatched_replies_by_receiving_mailbox.sql",
    "20260917044000_attach_late_reply_content.sql",
    "20260917100000_show_the_reply_sender_address.sql",
    "20260918120000_harden_triage_before_staging.sql",
  ]) {
    const statements = splitSupabaseSql(
      await readFile(
        new URL(`../../supabase/migrations/${filename}`, import.meta.url),
        "utf8",
      ),
    ).map((statement) => statement.trim().toLowerCase());
    assert.equal(
      statements.includes("set role provena_migrator"),
      true,
      filename,
    );
    // Per-file psql exits hide session SET leakage. Supabase instead writes its
    // own migration ledger on the same connection after this final COMMIT.
    assert.deepEqual(
      statements.slice(-3),
      ["reset search_path", "reset role", "commit"],
      filename,
    );
  }
});

test("reads, validates, and sorts tracked migration files", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await writeFile(
      path.join(migrations, secondMigration.filename),
      "select 2;",
    );
    await writeFile(
      path.join(migrations, firstMigration.filename),
      "select 1;",
    );

    assert.deepEqual(
      await readMigrationInventory(root, migrations, trackedFiles),
      [firstMigration, secondMigration],
    );
  });
});

test("rejects empty, duplicate, unrecognized, and non-file entries", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await assert.rejects(
      readMigrationInventory(root, migrations, trackedFiles),
    );
  });

  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await writeFile(
      path.join(migrations, firstMigration.filename),
      "select 1;",
    );
    await writeFile(
      path.join(migrations, "20260228010203_different_name.sql"),
      "select 2;",
    );
    await assert.rejects(
      readMigrationInventory(root, migrations, trackedFiles),
    );
  });

  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await writeFile(path.join(migrations, "README.md"), "not a migration");
    await assert.rejects(
      readMigrationInventory(root, migrations, trackedFiles),
    );
  });

  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await mkdir(path.join(migrations, firstMigration.filename));
    await assert.rejects(
      readMigrationInventory(root, migrations, trackedFiles),
    );
  });
});

test("rejects pathspec-like filenames before consulting Git", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await writeFile(
      path.join(migrations, "20260827114317_[pathspec].sql"),
      "select 1;",
    );
    let gitChecks = 0;

    await assert.rejects(
      readMigrationInventory(root, migrations, {
        isIgnored: () => {
          gitChecks += 1;
          return false;
        },
        isTracked: () => {
          gitChecks += 1;
          return true;
        },
      }),
    );
    assert.equal(gitChecks, 0);
  });
});

test("bounds directory entries before consulting Git", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await Promise.all(
      Array.from({ length: 10_001 }, (_value, index) =>
        writeFile(path.join(migrations, `entry-${index}.probe`), ""),
      ),
    );
    let gitChecks = 0;

    await assert.rejects(
      readMigrationInventory(root, migrations, {
        isIgnored: () => {
          gitChecks += 1;
          return false;
        },
        isTracked: () => {
          gitChecks += 1;
          return true;
        },
      }),
      /verification count/u,
    );
    assert.equal(gitChecks, 0);
  });
});

test("requires every migration to be Git-tracked and not ignored", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    await writeFile(
      path.join(migrations, firstMigration.filename),
      "select 1;",
    );

    await assert.rejects(
      readMigrationInventory(root, migrations, {
        isIgnored: () => false,
        isTracked: () => false,
      }),
    );
    await assert.rejects(
      readMigrationInventory(root, migrations, {
        isIgnored: () => true,
        isTracked: () => true,
      }),
    );
  });
});

test("rejects symbolic links in migration files and path ancestry", async () => {
  await withTemporaryRoot(async (root) => {
    const migrations = await createMigrationsDirectory(root);
    const target = path.join(root, "target.sql");
    await writeFile(target, "select 1;");
    await symlink(target, path.join(migrations, firstMigration.filename));
    await assert.rejects(
      readMigrationInventory(root, migrations, trackedFiles),
    );
  });

  await withTemporaryRoot(async (root) => {
    const target = path.join(root, "target/migrations");
    await mkdir(target, { recursive: true });
    await symlink(path.dirname(target), path.join(root, "supabase"));
    await assert.rejects(
      readMigrationInventory(
        root,
        path.join(root, "supabase/migrations"),
        trackedFiles,
      ),
    );
  });
});
