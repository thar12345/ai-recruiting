import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseCompanyBrainRegenerationConcurrencyArguments(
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
    application_name: `provena_brain_regeneration_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Regeneration contender did not block.");
}

async function main() {
  if (!parseCompanyBrainRegenerationConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner"),
    first = client("first"),
    second = client("second");
  const auth = randomUUID(),
    member = randomUUID();
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
      [member, auth, `regeneration-${member}@example.test`],
    );
    await owner.query("commit");
    const pid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    assert.ok(pid.rows[0]);
    const sql =
      "select * from private.prepare_company_brain_regeneration($1::uuid,$2::uuid,$3::uuid,$4::uuid,1,$5::uuid,$6::uuid,true)";
    for (const replay of [false, true]) {
      const company = randomUUID(),
        brain = randomUUID(),
        version = randomUUID(),
        key = randomUUID(),
        correlation = randomUUID();
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "insert into app.companies(id,name,slug,primary_domain,status,time_zone,created_by_member_id) values($1::uuid,'Synthetic regeneration company',$2,'regeneration.example.test','active','UTC',$3::uuid)",
        [company, `regeneration-${company}`, member],
      );
      await owner.query(
        "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
        [brain, company],
      );
      await owner.query(
        `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
        select $1::uuid,$2::uuid,1,'human_edit',2,repeat('a',64),jsonb_object_agg(section,jsonb_build_object(
          'coverage','supported','provenance','cpl_edited','researched_at',null,'human_edit_reason','Synthetic edit')),$3::uuid
        from unnest(array['what_they_do','stage_and_funding','competitor','talent_source','selling_point']) section`,
        [version, brain, member],
      );
      await owner.query(
        `insert into app.company_brain_items(company_brain_version_id,section,display_text,ordinal,stable_key,origin_kind,created_by_member_id)
        select $1::uuid,section,'Synthetic prior content',0,section||':old','human_authored',$2::uuid
        from unnest(array['what_they_do','stage_and_funding','competitor','talent_source','selling_point']) section`,
        [version, member],
      );
      await owner.query(
        "update app.company_brains set current_version_id=$1::uuid,lock_version=1 where id=$2::uuid",
        [version, brain],
      );
      await owner.query("commit");
      await first.query("begin");
      await first.query("set local role provena_release_operator");
      const winner = await first.query(sql, [
        member,
        auth,
        company,
        version,
        key,
        correlation,
      ]);
      assert.equal(winner.rows[0]?.outcome, "created");
      await second.query("begin");
      await second.query("set local role provena_release_operator");
      const waiting = second
        .query(sql, [
          member,
          auth,
          company,
          version,
          replay ? key : randomUUID(),
          correlation,
        ])
        .then(
          (result) => ({ result }),
          () => ({ failed: true }),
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
      if (!("result" in loser))
        throw new Error("Regeneration contender failed.");
      assert.equal(
        loser.result.rows[0]?.outcome,
        replay ? "replayed" : "active_job_exists",
      );
      if (replay)
        assert.equal(loser.result.rows[0]?.job_id, winner.rows[0]?.job_id);
      await second.query("commit");
      await owner.query("begin read only");
      await owner.query("set local role provena_migrator");
      const state = await owner.query(
        `select
        (select count(*)::integer from app.job_runs where subject_id=$1::uuid and job_type='generate-company-brain-v1') jobs,
        (select count(*)::integer from app.outbox_events where aggregate_id=$1::uuid and event_type='provena/company-brain.generate.requested.v1') events,
        (select count(*)::integer from app.audit_events where resource_id=$1::uuid and action='company_brain.regeneration_requested') audits,
        (select current_version_id::text from app.company_brains where id=$1::uuid) version`,
        [brain],
      );
      assert.deepEqual(state.rows[0], {
        jobs: 1,
        events: 1,
        audits: 1,
        version,
      });
      await owner.query("commit");
    }
    console.log("Company Brain regeneration concurrency passed.");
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
) {
  void main().catch(() => {
    console.error("Company Brain regeneration concurrency failed.");
    process.exitCode = 1;
  });
}
