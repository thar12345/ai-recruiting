import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseContextRetentionConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Runtime = "provena_web" | "provena_worker";
type Call = Readonly<{
  runtime: Runtime;
  sql: string;
  args: readonly unknown[];
}>;
export type ContextRetentionFixture = Readonly<{
  companyId: string;
  memberId: string;
  authUserId: string;
  itemIds: readonly string[];
}>;
type FixtureOptions = Readonly<{
  /** Days ago the Company's only Role was archived, or null for a Company with an open Role. */
  archivedRoleDaysAgo: number | null;
  itemCount: number;
}>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_context_retention_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

const redactSql =
  "select private.redact_expired_context_items($1::integer,$2::uuid)::jsonb as value";
const processSql =
  "select private.process_context_deletion_requests($1::integer,$2::uuid)::jsonb as value";
const requestSql =
  "select private.request_context_deletion($1::uuid,$2::uuid,$3::uuid,'company',null,null,$4::uuid,$5::uuid)::jsonb as value";
const publishSql =
  "select private.publish_context_brain_version($1::uuid,null,0,null,$2::uuid,null,$3::jsonb,$4::jsonb,$5::uuid)::jsonb as value";

const redactCall = (): Call => ({
  runtime: "provena_worker",
  sql: redactSql,
  args: [100, randomUUID()],
});
const processCall = (): Call => ({
  runtime: "provena_worker",
  sql: processSql,
  args: [100, randomUUID()],
});

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer))>0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Context retention contender did not block.");
}

async function run(connection: Client, call: Call): Promise<Outcome> {
  const result = await connection.query<{ value: Outcome }>(call.sql, [
    ...call.args,
  ]);
  const value = result.rows[0]?.value;
  assert.ok(value);
  return value;
}

/** A call that opens its transaction and leaves it open, so it holds what it locked. */
async function hold(connection: Client, call: Call): Promise<Outcome> {
  await connection.query("begin");
  await connection.query(`set local role ${call.runtime}`);
  return run(connection, call);
}

/** A statement run as the owner role that leaves its transaction open. */
async function holdAsOwner(
  connection: Client,
  query: string,
  args: readonly unknown[],
): Promise<void> {
  await connection.query("begin");
  await connection.query("set local role provena_migrator");
  await connection.query(query, [...args]);
}

async function asRuntime(connection: Client, call: Call): Promise<Outcome> {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${call.runtime}`);
    const value = await run(connection, call);
    await connection.query("commit");
    return value;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

async function asOwner(
  owner: Client,
  query: string,
  args: readonly unknown[],
): Promise<readonly Record<string, unknown>[]> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query(query, [...args]);
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

/**
 * A call that must not wait: it answers while the first session still holds its locks. A door
 * that skips what another session holds returns at once, so waiting here is a failure.
 */
async function answersWhileHeld(
  connection: Client,
  call: Call,
): Promise<Outcome> {
  const pending = asRuntime(connection, call).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const timer = new Promise<"waiting">((resolve) =>
    setTimeout(() => resolve("waiting"), 5_000),
  );
  const settled = await Promise.race([pending, timer]);
  if (settled === "waiting") {
    await pending;
    throw new Error("Context retention contender waited.");
  }
  if ("error" in settled)
    throw new Error("Context retention contender failed.");
  return settled.value;
}

/**
 * A call that must wait: the second session is proven blocked behind the first before the first
 * releases, and then sees what the first committed. A deadlock (40P01) fails the lane.
 */
async function waitsThenRuns(
  owner: Client,
  second: Client,
  call: Call,
  release: () => Promise<void>,
): Promise<Outcome> {
  const pid = await backendPid(second);
  await second.query("begin");
  await second.query(`set local role ${call.runtime}`);
  const waiting = run(second, call).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    await blocked(owner, pid);
    await release();
  } catch (error) {
    await waiting;
    await second.query("rollback").catch(() => undefined);
    throw error;
  }
  const settled = await waiting;
  if ("error" in settled) {
    await second.query("rollback").catch(() => undefined);
    throw new Error("Context retention contender failed.");
  }
  await second.query("commit");
  return settled.value;
}

const sectionKeys = [
  "what_they_do",
  "customers_and_business_model",
  "competitors",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_points",
] as const;

const itemText = (index: number) =>
  `Race company ${index} sells freight software to regional carriers.`;

/**
 * A Company with complete items and either one Role archived long ago or one open Role, written
 * as the owner role: the lane proves the doors' locks, not the flows that normally write these
 * rows. A Company whose only Role was archived 120 days ago is past its retention date.
 */
export async function createLocalContextRetentionFixture(
  owner: Client,
  options: FixtureOptions,
): Promise<ContextRetentionFixture> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const itemIds = Array.from({ length: options.itemCount }, () => randomUUID());
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Retention Owner','active')",
      [member, auth, `retention-owner-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
      [
        company,
        `Retention Race ${company}`,
        `retention-race-${company}`,
        member,
      ],
    );
    if (options.archivedRoleDaysAgo === null)
      await owner.query(
        "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Open Race Role','active','UTC',$3::uuid)",
        [randomUUID(), company, member],
      );
    else
      await owner.query(
        "insert into app.roles(id,company_id,title,status,time_zone,archived_at,created_by_member_id) values($1::uuid,$2::uuid,'Archived Race Role','archived','UTC',pg_catalog.now() - ($4::integer * interval '1 day'),$3::uuid)",
        [randomUUID(), company, member, options.archivedRoleDaysAgo],
      );
    for (const [index, item] of itemIds.entries()) {
      const text = itemText(index);
      await owner.query(
        `insert into app.context_items(id,company_id,added_by_member_id,provenance,kind,source_group,origin_label,title,part_count,
           content,content_sha256,byte_length,segment_count,status,received_at,receiving_expires_at,completed_at,correlation_id)
         values($1::uuid,$2::uuid,$3::uuid,'member','note','member_paste','Member paste','Race item',1,
           $4,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to($4,'UTF8')),'hex'),pg_catalog.octet_length($4),1,'complete',
           pg_catalog.now() - interval '100 days',pg_catalog.now() - interval '100 days' + interval '24 hours',pg_catalog.now() - interval '100 days' + interval '1 minute',$5::uuid)`,
        [item, company, member, text, randomUUID()],
      );
      await owner.query(
        "insert into app.context_item_segments(item_id,position,text) values($1::uuid,1,$2)",
        [item, text],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return {
    companyId: company,
    memberId: member,
    authUserId: auth,
    itemIds,
  };
}

async function itemStates(
  owner: Client,
  fixture: ContextRetentionFixture,
): Promise<Readonly<{ complete: number; redacted: number; reasons: string }>> {
  const rows = await asOwner(
    owner,
    `select pg_catalog.count(*) filter (where status = 'complete')::integer as complete,
       pg_catalog.count(*) filter (where status = 'redacted' and content is null and redacted_at is not null
         and not exists (select 1 from app.context_item_segments as segment_row
           where segment_row.item_id = item_row.id and segment_row.text is not null))::integer as redacted,
       coalesce(pg_catalog.string_agg(distinct redaction_reason, ',' order by redaction_reason), '-') as reasons
     from app.context_items as item_row where company_id = $1::uuid`,
    [fixture.companyId],
  );
  const row = rows[0] as
    { complete: number; redacted: number; reasons: string } | undefined;
  assert.ok(row);
  return row;
}

async function records(
  owner: Client,
  fixture: ContextRetentionFixture,
): Promise<readonly string[]> {
  const rows = await asOwner(
    owner,
    `select cause || ':' || status || ':' || item_count::text as record
     from app.context_redactions where company_id = $1::uuid order by cause, item_count`,
    [fixture.companyId],
  );
  return rows.map((row) => String(row.record));
}

async function recordDeletion(
  owner: Client,
  fixture: ContextRetentionFixture,
): Promise<void> {
  const recorded = await asRuntime(owner, {
    runtime: "provena_web",
    sql: requestSql,
    args: [
      fixture.memberId,
      fixture.authUserId,
      fixture.companyId,
      randomUUID(),
      randomUUID(),
    ],
  });
  assert.equal(recorded.outcome, "recorded");
}

export async function verifyContextRetentionRaces(
  newClient: (name: string) => Client,
  createFixture: (
    owner: Client,
    options: FixtureOptions,
  ) => Promise<ContextRetentionFixture>,
) {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  const clients = [first, second, owner];
  try {
    await Promise.all(clients.map((client) => client.connect()));

    // A Role being created fences the redaction: the Company is past its date, but a Role insert
    // that has not committed holds a key share on the Company, so the job skips it. Once the Role
    // commits the Company has an open Role and nothing is redacted.
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: 120,
        itemCount: 2,
      });
      await holdAsOwner(
        first,
        "insert into app.roles(id,company_id,title,status,created_by_member_id) values($1::uuid,$2::uuid,'Reopened Race Role','draft',$3::uuid)",
        [randomUUID(), fixture.companyId, fixture.memberId],
      );
      const skipped = await answersWhileHeld(second, redactCall());
      assert.equal(skipped.outcome, "redacted");
      assert.equal(skipped.hasMore, true);
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 2,
        redacted: 0,
        reasons: "-",
      });
      await first.query("commit");
      const after = await asRuntime(second, redactCall());
      assert.equal(after.outcome, "redacted");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 2,
        redacted: 0,
        reasons: "-",
      });
      assert.deepEqual(await records(owner, fixture), []);
    }

    // Two sessions redact one due Company: the one that holds it redacts, the other skips it
    // instead of waiting, and the items are redacted once with one record.
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: 120,
        itemCount: 3,
      });
      const winner = await hold(first, redactCall());
      assert.equal(winner.outcome, "redacted");
      const skipped = await answersWhileHeld(second, redactCall());
      assert.equal(skipped.outcome, "redacted");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 3,
        redacted: 0,
        reasons: "-",
      });
      await first.query("commit");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 0,
        redacted: 3,
        reasons: "retention",
      });
      const again = await asRuntime(second, redactCall());
      assert.equal(again.outcome, "redacted");
      assert.deepEqual(await records(owner, fixture), [
        "retention:completed:3",
      ]);
    }

    // A publish that holds a cited item for share makes a deletion wait for it, and a deletion that
    // has redacted the item makes a publish that cites it fail closed.
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: null,
        itemCount: 1,
      });
      await recordDeletion(owner, fixture);
      await holdAsOwner(
        first,
        "select id from app.context_items where id=$1::uuid for share",
        [fixture.itemIds[0]],
      );
      const processed = await waitsThenRuns(
        owner,
        second,
        processCall(),
        async () => {
          await first.query("commit");
        },
      );
      assert.equal(processed.outcome, "processed");
      assert.equal(processed.itemCount, 1);
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 0,
        redacted: 1,
        reasons: "deletion_request",
      });
    }
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: null,
        itemCount: 1,
      });
      await recordDeletion(owner, fixture);
      const deleted = await hold(first, processCall());
      assert.equal(deleted.outcome, "processed");
      const quote = "sells freight software to regional carriers";
      const sections = sectionKeys.map((sectionKey) => ({
        sectionKey,
        coverage: sectionKey === "what_they_do" ? "covered" : "not_covered",
      }));
      const items = [
        {
          sectionKey: "what_they_do",
          position: 1,
          text: "Race company sells freight software",
          origin: "composed",
          stableKey: "0".repeat(31) + "1",
          pinned: false,
          evidence: [
            {
              position: 1,
              kind: "context_segment",
              contextItemId: fixture.itemIds[0],
              segmentPosition: 1,
              quote,
              webUrl: null,
              webTitle: null,
              webPublisher: null,
              memberId: null,
            },
          ],
        },
      ];
      const published = await waitsThenRuns(
        owner,
        second,
        {
          runtime: "provena_worker",
          sql: publishSql,
          args: [
            fixture.companyId,
            randomUUID(),
            JSON.stringify(sections),
            JSON.stringify(items),
            randomUUID(),
          ],
        },
        async () => {
          await first.query("commit");
        },
      );
      assert.equal(published.outcome, "invalid_version");
      assert.equal(published.reason, "evidence_unresolved");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 0,
        redacted: 1,
        reasons: "deletion_request",
      });
      const versions = await asOwner(
        owner,
        "select pg_catalog.count(*)::integer as versions from app.context_brain_versions where company_id=$1::uuid",
        [fixture.companyId],
      );
      assert.equal(versions[0]?.versions, 0);
    }

    // A deletion request and the timed redaction meet on the same items: whichever holds the
    // Company first redacts them, the other skips (the job) or waits (the deletion), and each item
    // is redacted once with no deadlock.
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: 120,
        itemCount: 3,
      });
      await recordDeletion(owner, fixture);
      const deleted = await hold(first, processCall());
      assert.equal(deleted.outcome, "processed");
      assert.equal(deleted.itemCount, 3);
      const skipped = await answersWhileHeld(second, redactCall());
      assert.equal(skipped.outcome, "redacted");
      await first.query("commit");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 0,
        redacted: 3,
        reasons: "deletion_request",
      });
      const again = await asRuntime(second, redactCall());
      assert.equal(again.outcome, "redacted");
      assert.deepEqual(await records(owner, fixture), [
        "deletion_request:completed:3",
      ]);
    }
    {
      const fixture = await createFixture(owner, {
        archivedRoleDaysAgo: 120,
        itemCount: 3,
      });
      await recordDeletion(owner, fixture);
      const redacted = await hold(first, redactCall());
      assert.equal(redacted.outcome, "redacted");
      const deleted = await waitsThenRuns(
        owner,
        second,
        processCall(),
        async () => {
          await first.query("commit");
        },
      );
      assert.equal(deleted.outcome, "processed");
      assert.deepEqual(await itemStates(owner, fixture), {
        complete: 0,
        redacted: 3,
        reasons: "retention",
      });
      assert.deepEqual(await records(owner, fixture), [
        "deletion_request:completed:0",
        "retention:completed:3",
      ]);
    }
  } finally {
    for (const connection of clients) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseContextRetentionConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyContextRetentionRaces(
    localClient,
    createLocalContextRetentionFixture,
  );
  console.log("Context retention concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Context retention concurrency failed.");
    process.exitCode = 1;
  });
