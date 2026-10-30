import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

export function parseCompanyDomainConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

function client(name: string): Client {
  return new Client({
    application_name: name,
    connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

async function waitForBlockedQuery(owner: Client, pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
      [pid],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Competing company-domain query did not block");
}

async function main(): Promise<void> {
  if (!parseCompanyDomainConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("company-domain-owner");
  const first = client("company-domain-first");
  const second = client("company-domain-second");
  const auth = randomUUID(),
    member = randomUUID(),
    company = randomUUID();
  const roleA = randomUUID(),
    roleB = randomUUID(),
    correlation = randomUUID();
  const domainName = `shared-${company}.example.test`;
  const reuseKey = randomUUID();
  const inbox = (localPart: string) =>
    JSON.stringify([
      {
        localPart,
        firstName: "Synthetic",
        lastName: "Sender",
        title: "Founder",
      },
    ]);
  const reuseSql = `select * from private.reuse_company_sending_domain($1,$2,$3,$4,0,$5::jsonb,$6,$7)`;
  try {
    await Promise.all(
      [owner, first, second].map((connection) => connection.connect()),
    );
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name) values($1,$2,$3,'Synthetic domain member')`,
      [member, auth, `shared-${member}@example.test`],
    );
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,primary_domain,created_by_member_id) values($1,'Synthetic domain company',$2,'UTC','client.example.test',$3)`,
      [company, `shared-${company}`, member],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$3,'Role A','active','UTC',$4),($2,$3,'Role B','active','UTC',$4)`,
      [roleA, roleB, company, member],
    );
    await owner.query("set local role provena_web");
    const setup = await owner.query<{
      outcome: string;
      sending_domain_id: string;
    }>(
      `select * from private.setup_role_sending($1,$2,$3,$4,$5::jsonb,$6,$7)`,
      [
        member,
        auth,
        roleA,
        domainName,
        inbox("original"),
        randomUUID(),
        correlation,
      ],
    );
    assert.equal(setup.rows[0]?.outcome, "set_up");
    const domainId = setup.rows[0]?.sending_domain_id;
    assert(domainId !== undefined);
    await owner.query("set local role provena_worker");
    await owner.query(
      "select private.record_provider_connection_probe('instantly','connected',null)",
    );
    await owner.query("select private.record_sending_domain_ordered($1,$2)", [
      domainId,
      domainName,
    ]);
    await owner.query("commit");
    await Promise.all([
      first.query("set role provena_web"),
      second.query("set role provena_web"),
    ]);

    // Both callers claim one address on the same company domain, through different role doors.
    await first.query("begin");
    const winner = await first.query<{ outcome: string }>(
      `select * from private.add_role_sending_mailbox($1,$2,$3,'contended','Synthetic','Sender','Founder',$4,$5)`,
      [member, auth, roleA, randomUUID(), correlation],
    );
    assert.equal(winner.rows[0]?.outcome, "added");
    const backend = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const competingPid = backend.rows[0]?.pid;
    assert(competingPid !== undefined);
    const competing = second.query<{ outcome: string }>(reuseSql, [
      member,
      auth,
      roleB,
      domainId,
      inbox("contended"),
      reuseKey,
      correlation,
    ]);
    await waitForBlockedQuery(owner, competingPid);
    await first.query("commit");
    assert.equal((await competing).rows[0]?.outcome, "local_part_taken");
    const noPartialSetup = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.sending_domains where role_id=$1",
      [roleB],
    );
    assert.equal(noPartialSetup.rows[0]?.count, 0);

    // A retry racing the first successful reuse returns the same setup and order events.
    const args = [
      member,
      auth,
      roleB,
      domainId,
      inbox("newrole"),
      reuseKey,
      correlation,
    ];
    await first.query("begin");
    const attached = await first.query<{
      outcome: string;
      sending_domain_id: string;
      outbox_event_ids: string[];
    }>(reuseSql, args);
    assert.equal(attached.rows[0]?.outcome, "set_up");
    const retry = second.query<{
      outcome: string;
      sending_domain_id: string;
      outbox_event_ids: string[];
    }>(reuseSql, args);
    await waitForBlockedQuery(owner, competingPid);
    await first.query("commit");
    const replay = await retry;
    assert.equal(replay.rows[0]?.outcome, "already_set_up");
    assert.equal(
      replay.rows[0]?.sending_domain_id,
      attached.rows[0]?.sending_domain_id,
    );
    assert.deepEqual(
      replay.rows[0]?.outbox_event_ids,
      attached.rows[0]?.outbox_event_ids,
    );
    const counts = await owner.query<{
      assets: number;
      setups: number;
      inboxes: number;
      mailbox_events: number;
      domain_events: number;
    }>(
      `select (select count(*)::integer from app.company_sending_domains where company_id=$1) as assets,
       (select count(*)::integer from app.sending_domains where company_id=$1) as setups,
       (select count(*)::integer from app.sending_inboxes where company_id=$1) as inboxes,
       (select count(*)::integer from app.outbox_events where payload_json->>'companyId'=$1::text and event_type='provena/role-sending.mailbox.requested.v1') as mailbox_events,
       (select count(*)::integer from app.outbox_events where payload_json->>'companyId'=$1::text and event_type='provena/role-sending.setup.requested.v1') as domain_events`,
      [company],
    );
    assert.deepEqual(counts.rows[0], {
      assets: 1,
      setups: 2,
      inboxes: 3,
      mailbox_events: 2,
      domain_events: 1,
    });

    // An archive that wins the Role lock refuses a mailbox add that was
    // waiting on it, and an add that already holds the Role is released by the
    // archive that waited behind it: no live mailbox outlives its Role's archive.
    const archiveSql = `select * from private.archive_role($1,$2,$3,$4)`;
    const addSql = `select * from private.add_role_sending_mailbox($1,$2,$3,$4,'Synthetic','Sender','Founder',$5,$6)`;
    await first.query("begin");
    const archived = await first.query<{
      outcome: string;
      released_inbox_count: number;
    }>(archiveSql, [member, auth, roleB, correlation]);
    assert.deepEqual(archived.rows[0], {
      outcome: "archived",
      released_inbox_count: 1,
    });
    const lateAdd = second.query<{ outcome: string }>(addSql, [
      member,
      auth,
      roleB,
      "toolate",
      randomUUID(),
      correlation,
    ]);
    await waitForBlockedQuery(owner, competingPid);
    await first.query("commit");
    assert.equal((await lateAdd).rows[0]?.outcome, "role_not_found");

    await first.query("begin");
    const added = await first.query<{ outcome: string }>(addSql, [
      member,
      auth,
      roleA,
      "latecomer",
      randomUUID(),
      correlation,
    ]);
    assert.equal(added.rows[0]?.outcome, "added");
    const waitingArchive = second.query<{
      outcome: string;
      released_inbox_count: number;
    }>(archiveSql, [member, auth, roleA, correlation]);
    await waitForBlockedQuery(owner, competingPid);
    await first.query("commit");
    assert.deepEqual((await waitingArchive).rows[0], {
      outcome: "archived",
      released_inbox_count: 3,
    });

    // A mailbox order queued before the archive is only safe because the
    // worker's loader reports the archive and the release: the worker refuses
    // to buy from the provider when either is set.
    const queued = await owner.query<{ id: string }>(
      "select id from app.sending_inboxes where company_id=$1",
      [company],
    );
    await owner.query("begin");
    await owner.query("set local role provena_worker");
    const fence = {
      rows: [] as { mailbox_released: boolean; role_archived: boolean }[],
    };
    for (const { id } of queued.rows) {
      const loaded = await owner.query<{
        mailbox_released: boolean;
        role_archived: boolean;
      }>(
        "select mailbox_released, role_archived from private.load_role_sending_mailbox_intent($1)",
        [id],
      );
      fence.rows.push(...loaded.rows);
    }
    await owner.query("rollback");
    assert.equal(fence.rows.length, 4);
    assert(
      fence.rows.every(
        (row) => row.mailbox_released === true && row.role_archived === true,
      ),
    );

    const archiveState = await owner.query<{
      archived_roles: number;
      unreleased_live: number;
      late_mailboxes: number;
    }>(
      `select (select count(*)::integer from app.roles where company_id=$1 and status='archived') as archived_roles,
       (select count(*)::integer from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
         where d.company_id=$1 and i.retired_at is null and i.released_at is null) as unreleased_live,
       (select count(*)::integer from app.sending_inboxes where company_id=$1 and local_part='toolate') as late_mailboxes`,
      [company],
    );
    assert.deepEqual(archiveState.rows[0], {
      archived_roles: 2,
      unreleased_live: 0,
      late_mailboxes: 0,
    });
    console.log(
      "Company-domain concurrency passed: one address owner, no partial setup, exact retries converge, and an archive never leaves a live mailbox unreleased.",
    );
  } finally {
    await Promise.allSettled(
      [owner, first, second].map(async (connection) => {
        await connection.query("rollback").catch(() => undefined);
        await connection.end();
      }),
    );
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error("Company-domain concurrency verification failed.");
    process.exitCode = 1;
  });
}
