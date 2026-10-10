# Fixture template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```ts
// Lifted and trimmed from apps/web/e2e/company-suppression-fixture.ts (a fresh
// Company written as the migrator) and apps/web/e2e/triage-fixture.ts (the
// withClient/withMigrator/withWorker wrappers and withPromptActive).
//
// Imports below resolve from this folder so the file type-checks in place.
// When you copy it to apps/web/e2e/<name>-fixture.ts, change
//   "../../../../../../scripts/" -> "../../../scripts/"
//
// Rules this file follows (see references/fixture-rules.md):
// - producers where they exist, direct migrator writes only for facts with none
// - a fresh Company per call, owned by the signed-in synthetic Member
// - no teardown of append-only history
// - shared state that is changed is restored in a finally block

import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../../../../scripts/local/environment.js";

export type ExampleFixture = Readonly<{
  companyId: string;
  companyName: string;
  slug: string;
}>;

/** One transaction per connection; roll back and rethrow with context. */
async function withClient<T>(
  connectionString: string,
  applicationName: string,
  prepare: readonly string[],
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    for (const statement of prepare) await client.query(statement);
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw new Error(
      `Synthetic example fixture failed (${applicationName})${
        error instanceof Error ? `: ${error.message}` : ""
      }`,
      { cause: error },
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

function withMigrator<T>(operation: (client: Client) => Promise<T>) {
  return withClient(
    resolveLocalDatabaseConnectionUrl(),
    "provena_e2e_example_fixture",
    ["set local role provena_migrator"],
    operation,
  );
}

/** The fixture owner may not assume runtime roles; use their real logins. */
export function withWorker<T>(operation: (client: Client) => Promise<T>) {
  return withClient(
    localWorkerDatabaseUrl,
    "provena_e2e_example_worker",
    [],
    operation,
  );
}

export function only<Row>(rows: readonly Row[], what: string): Row {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) {
    throw new Error(`Expected exactly one ${what}`);
  }
  return row;
}

/** A Company of its own per test, so no test depends on order or earlier runs. */
export async function createExampleFixture(
  memberId: string,
): Promise<ExampleFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Example ${suffix}`;
  const slug = `example-${suffix}`;

  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );
  });

  return Object.freeze({ companyId, companyName, slug });
}

/**
 * Activates a seeded prompt for `operation` alone and puts it back exactly as
 * it was, even when the operation throws, so no other suite sees it active.
 */
export async function withPromptActive<T>(
  promptId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = await withMigrator(async (owner) => {
    const lifecycle = only(
      (
        await owner.query<{
          activated_at: Date | null;
          retired_at: Date | null;
        }>(
          "select activated_at, retired_at from app.ai_prompt_versions where id = $1::uuid",
          [promptId],
        )
      ).rows,
      "prompt",
    );
    if (lifecycle.retired_at !== null) {
      throw new Error("The seeded prompt is retired");
    }
    await owner.query(
      `update app.ai_prompt_versions
          set activated_at = coalesce(activated_at, clock_timestamp())
        where id = $1::uuid`,
      [promptId],
    );
    return lifecycle;
  });
  try {
    return await operation();
  } finally {
    await withClient(
      resolveLocalDatabaseConnectionUrl(),
      "provena_e2e_example_prompt_restore",
      [
        "set local session_replication_role = replica",
        "set local role provena_migrator",
      ],
      async (owner) => {
        await owner.query(
          `update app.ai_prompt_versions
              set activated_at = $2::timestamptz, retired_at = $3::timestamptz
            where id = $1::uuid`,
          [promptId, previous.activated_at, previous.retired_at],
        );
      },
    );
  }
}
```
