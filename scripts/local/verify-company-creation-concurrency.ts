import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
export function parseCompanyCreationConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}
function client(name: string) {
  return new Client({
    application_name: `provena_company_creation_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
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
  throw new Error("Company creation contender did not block.");
}
async function main() {
  if (!parseCompanyCreationConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner"),
    first = client("first"),
    second = client("second");
  const auth = randomUUID(),
    member = randomUUID();
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Company Creator','active')",
      [member, auth, `company-creation-${member}@example.test`],
    );
    await owner.query("commit");
    const pid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    assert.ok(pid.rows[0]);
    const sql =
      "select * from private.create_company($1::uuid,$2::uuid,$3::text,null,'denied',$4::uuid,$5::uuid)";
    for (const replay of [false, true]) {
      const name = `Company concurrency ${randomUUID()}`,
        key = randomUUID(),
        correlation = randomUUID();
      await first.query("begin");
      await first.query("set local role provena_web");
      const winner = await first.query<{
        outcome: string;
        company_id: string;
        job_id: string;
        outbox_event_id: string;
      }>(sql, [member, auth, name, key, correlation]);
      assert.equal(winner.rows[0]?.outcome, "created");
      await second.query("begin");
      await second.query("set local role provena_web");
      const waiting = second
        .query(sql, [
          member,
          auth,
          name,
          replay ? key : randomUUID(),
          correlation,
        ])
        .then(
          (result) => ({ result }),
          (error) => ({ error }),
        );
      try {
        await blocked(owner, pid.rows[0].pid);
        await first.query("commit");
      } catch (error) {
        await first.query("rollback");
        await waiting;
        throw error;
      }
      const loser = await waiting;
      if ("error" in loser)
        throw new Error("Company creation contender failed.");
      assert.equal(
        loser.result.rows[0]?.outcome,
        replay ? "replayed" : "company_already_exists",
      );
      if (replay) {
        assert.equal(
          loser.result.rows[0]?.company_id,
          winner.rows[0]?.company_id,
        );
        assert.equal(loser.result.rows[0]?.job_id, winner.rows[0]?.job_id);
        assert.equal(
          loser.result.rows[0]?.outbox_event_id,
          winner.rows[0]?.outbox_event_id,
        );
      }
      await second.query("commit");
      await owner.query("begin isolation level repeatable read read only");
      await owner.query("set local role provena_migrator");
      const counts = await owner.query(
        `select
        (select count(*)::integer from app.companies where name=$1) as companies,
        (select count(*)::integer from app.company_brains b join app.companies c on c.id=b.company_id where c.name=$1) as brains,
        (select count(*)::integer from app.job_runs j join app.company_brains b on b.id=j.subject_id join app.companies c on c.id=b.company_id where c.name=$1 and j.job_type='generate-company-brain-v1') as jobs,
        (select count(*)::integer from app.company_data_use_policies p join app.companies c on c.id=p.company_id where c.name=$1) as policies,
        (select count(*)::integer from app.roles r join app.companies c on c.id=r.company_id where c.name=$1) as roles`,
        [name],
      );
      assert.deepEqual(counts.rows[0], {
        companies: 1,
        brains: 1,
        jobs: 1,
        policies: 1,
        roles: 0,
      });
      await owner.query("commit");
    }
    console.log("Standalone Company creation concurrency passed.");
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Standalone Company creation concurrency failed.");
    process.exitCode = 1;
  });
