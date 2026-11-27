import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with two real sessions, the four races of the autonomous sourcing
 * search stage: a normal search taking the Role while a dispatch is attempted,
 * the switch turned off while a dispatch is attempted, two claimants of one
 * cycle, and the redaction job holding a profile a result is being stored
 * against. Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingSearchConcurrencyArguments(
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
    application_name: `provena_search_concurrency_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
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
  throw new Error("The contender did not block.");
}

type Role = "provena_migrator" | "provena_web" | "provena_worker";

/** One statement in its own short transaction as the given role. */
async function as<Row extends QueryResultRow = QueryResultRow>(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[] = [],
) {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${role}`);
    const result = await connection.query<Row>(sql, [...values]);
    await connection.query("commit");
    return result;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

type World = Readonly<{
  auth: string;
  member: string;
  company: string;
}>;

async function createWorld(owner: Client): Promise<World> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [member, auth, `search-${member}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic search company',$2,'UTC',$3::uuid)",
    [company, `search-${company}`, member],
  );
  await owner.query(
    "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
    [brain, company],
  );
  await owner.query(
    `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
     values($1::uuid,$2::uuid,1,'human_edit',1,'search-fixture','{}'::jsonb,$3::uuid)`,
    [version, brain, member],
  );
  await owner.query(
    "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    "insert into app.client_company_stages(company_id,headcount,source,observed_at) values($1::uuid,50,'provider',pg_catalog.now())",
    [company],
  );
  await owner.query("commit");
  return { auth, company, member };
}

type Cycle = Readonly<{
  cycleId: string;
  roleId: string;
  searchTargets: readonly string[];
}>;

/**
 * A Role with two target companies and a cycle the way production leaves one
 * after its persona stage: requested through the door, its target list built,
 * and a ready persona for each company.
 */
async function createCycle(
  owner: Client,
  world: World,
  label: string,
): Promise<Cycle> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,$3,'active','UTC',pg_catalog.now(),$4::uuid)`,
    [roleId, world.company, `Search race ${label}`, world.member],
  );
  await owner.query(
    "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
    [brain, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,'{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb)`,
    [version, brain, `search-${label}`, world.member],
  );
  await owner.query(
    `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
     values($1::uuid,'target-1','target_company','Synthetic One',0,'human_authored',$2::uuid),
           ($1::uuid,'target-2','target_company','Synthetic Two',1,'human_authored',$2::uuid)`,
    [version, world.member],
  );
  await owner.query(
    "update app.role_brains set current_version_id=$1::uuid,latest_approved_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
     values($1::uuid,true,$2::uuid,pg_catalog.now())`,
    [roleId, world.member],
  );
  await owner.query("commit");

  const requested = await as<{ outcome: string; cycle_id: string }>(
    owner,
    "provena_web",
    "select outcome, cycle_id from private.request_autonomous_sourcing_cycle($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)",
    [world.member, world.auth, roleId, randomUUID(), randomUUID()],
  );
  assert.equal(requested.rows[0]?.outcome, "requested");
  const cycleId = requested.rows[0]?.cycle_id;
  assert.ok(cycleId);
  const claimed = await as<{ claim_token: string }>(
    owner,
    "provena_worker",
    "select claim_token from private.claim_autonomous_sourcing_cycle($1::uuid)",
    [cycleId],
  );
  await as(
    owner,
    "provena_worker",
    "select outcome from private.release_autonomous_sourcing_cycle($1::uuid,$2::uuid)",
    [cycleId, claimed.rows[0]?.claim_token],
  );

  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `update app.autonomous_sourcing_target_companies
        set status='queued', provider_company_id='exa-'||rank::text||'-'||$2::text,
            domain='company-'||rank::text||'.example.test'
      where role_id=$1::uuid and status='pending_lookup'`,
    [roleId, label],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_company_stages(provider_company_id,lookup_status,headcount,facts_observed_at)
     select target_row.provider_company_id, 'found', 10, pg_catalog.now()
       from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id=$1::uuid and target_row.provider_company_id is not null
     on conflict do nothing`,
    [roleId],
  );
  await owner.query(
    "update app.autonomous_sourcing_cycles set personas_planned_at=pg_catalog.now() where id=$1::uuid",
    [cycleId],
  );
  const targets = await owner.query<{ id: string; provider: string }>(
    "select id, provider_company_id as provider from app.autonomous_sourcing_target_companies where role_id=$1::uuid order by rank",
    [roleId],
  );
  for (const [index, target] of targets.rows.entries()) {
    const personaVersion = randomUUID();
    await owner.query(
      `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
         pg_catalog.jsonb_build_object('schemaVersion',1,
           'company',pg_catalog.jsonb_build_object('targetCompanyId',$3::uuid,'providerCompanyId',$4::text),
           'employment','current','titles',pg_catalog.jsonb_build_array('Staff Engineer'),
           'locations','[]'::jsonb,'experienceYears',pg_catalog.jsonb_build_object('min',0,'max',null),
           'minTenureMonths',0,'education',null,'sourceGroup','mentioned','rationale','Synthetic persona.'),
         'Synthetic persona.',$5::uuid,$6::uuid)`,
      [
        personaVersion,
        roleId,
        target.id,
        target.provider,
        world.member,
        version,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_cycle_personas(role_id,cycle_id,target_company_id,rank,status,persona_version_id,settled_at)
       values($1::uuid,$2::uuid,$3::uuid,$4::integer,'ready',$5::uuid,pg_catalog.now())`,
      [roleId, cycleId, target.id, index + 1, personaVersion],
    );
  }
  await owner.query("commit");
  return { cycleId, roleId, searchTargets: targets.rows.map((row) => row.id) };
}

async function claimStage(owner: Client, cycle: Cycle) {
  const claimed = await as<{
    outcome: string;
    claim_token: string;
    pending_json: readonly { searchId: string }[];
  }>(
    owner,
    "provena_worker",
    "select outcome, claim_token, pending_json from private.claim_autonomous_sourcing_search_stage($1::uuid)",
    [cycle.cycleId],
  );
  const row = claimed.rows[0];
  assert.equal(row?.outcome, "claimed");
  assert.ok(row?.claim_token);
  const first = row.pending_json[0]?.searchId;
  assert.ok(first);
  return { claimToken: row.claim_token, firstSearchId: first };
}

const markSql =
  "select outcome from private.mark_autonomous_sourcing_search_dispatched($1::uuid,$2::uuid,$3::uuid,'Staff Engineer currently at Synthetic One',50)";

async function searchState(owner: Client, searchId: string) {
  const state = await as<{ status: string; reason: string | null }>(
    owner,
    "provena_migrator",
    "select status, failure_reason as reason from app.autonomous_sourcing_searches where id=$1::uuid",
    [searchId],
  );
  return state.rows[0];
}

/** A normal search takes the Role and is active when the dispatch is attempted. */
async function waitRule(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "wait");
  const stage = await claimStage(owner, cycle);
  const strategy = randomUUID();
  const strategyVersion = randomUUID();
  const job = randomUUID();
  const run = randomUUID();
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  // The same lock the normal request door takes before it reads the active run.
  await first.query("begin");
  await first.query("set local role provena_migrator");
  await first.query(
    "select 1 from app.roles where id=$1::uuid for no key update",
    [cycle.roleId],
  );
  await first.query(
    `insert into app.strategies(id,role_id,title,current_version_id,latest_approved_version_id)
     values($1::uuid,$2::uuid,'Race strategy',$3::uuid,$3::uuid)`,
    [strategy, cycle.roleId, strategyVersion],
  );
  await first.query(
    `insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id)
     values($1::uuid,$2::uuid,1,'human_edit',(select latest_approved_version_id from app.role_brains where role_id=$3::uuid),'{"filters":[],"ranking":[],"sort":"stable"}','No filters','No ranking criteria','Synthetic',$4::uuid)`,
    [strategyVersion, strategy, cycle.roleId, world.member],
  );
  await first.query(
    `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id)
     values($1::uuid,'execute-sourcing-run-v1','bulk','sourcing_run',$2::uuid,'pending',1,$3,'{}'::jsonb,$4::uuid)`,
    [job, run, `search-race-${job}`, randomUUID()],
  );
  await first.query(
    `insert into app.sourcing_runs(id,role_id,strategy_id,run_number,source,strategy_version_id,role_brain_version_id,requested_batch_size,status,requested_by_member_id,job_run_id,correlation_id,cost_cap_micro_usd,query_variant_cap)
     values($1::uuid,$2::uuid,$3::uuid,1,'exa_search',$4::uuid,(select latest_approved_version_id from app.role_brains where role_id=$2::uuid),100,'queued',$5::uuid,$6::uuid,$7::uuid,1000000,5)`,
    [
      run,
      cycle.roleId,
      strategy,
      strategyVersion,
      world.member,
      job,
      randomUUID(),
    ],
  );

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(markSql, [
    cycle.cycleId,
    stage.claimToken,
    stage.firstSearchId,
  ]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const result = await waiting;
  await second.query("commit");
  assert.equal(result.rows[0]?.outcome, "waiting");
  assert.deepEqual(await searchState(owner, stage.firstSearchId), {
    reason: null,
    status: "planned",
  });
}

/** The switch turned off holds the dispatch back; the other order dispatches. */
async function switchOff(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  const switchSql =
    "select outcome from private.set_autonomous_sourcing($1::uuid,$2::uuid,$3::uuid,false,0,$4::uuid,$5::uuid)";

  const refused = await createCycle(owner, world, "off");
  const refusedStage = await claimStage(owner, refused);
  await first.query("begin");
  await first.query("set local role provena_web");
  const switched = await first.query(switchSql, [
    world.member,
    world.auth,
    refused.roleId,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(switched.rows[0]?.outcome, "disabled");
  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(markSql, [
    refused.cycleId,
    refusedStage.claimToken,
    refusedStage.firstSearchId,
  ]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  assert.equal((await waiting).rows[0]?.outcome, "not_enabled");
  await second.query("commit");
  assert.deepEqual(await searchState(owner, refusedStage.firstSearchId), {
    reason: "not_enabled",
    status: "not_sent",
  });

  const sent = await createCycle(owner, world, "off-after");
  const sentStage = await claimStage(owner, sent);
  await second.query("begin");
  await second.query("set local role provena_worker");
  const dispatched = await second.query(markSql, [
    sent.cycleId,
    sentStage.claimToken,
    sentStage.firstSearchId,
  ]);
  assert.equal(dispatched.rows[0]?.outcome, "dispatched");
  const switching = first.query("begin").then(async () => {
    await first.query("set local role provena_web");
    return first.query(switchSql, [
      world.member,
      world.auth,
      sent.roleId,
      randomUUID(),
      randomUUID(),
    ]);
  });
  const firstPid = await first.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(firstPid.rows[0]);
  try {
    await blocked(owner, firstPid.rows[0].pid);
    await second.query("commit");
  } catch (error) {
    await second.query("rollback");
    await switching.catch(() => undefined);
    throw error;
  }
  assert.equal((await switching).rows[0]?.outcome, "disabled");
  await first.query("commit");
  assert.deepEqual(await searchState(owner, sentStage.firstSearchId), {
    reason: null,
    status: "dispatched",
  });
}

/** Two claimants of one cycle: one claims and plans once, the other is busy. */
async function stageClaim(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "stage");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  const sql =
    "select outcome from private.claim_autonomous_sourcing_search_stage($1::uuid)";
  await first.query("begin");
  await first.query("set local role provena_worker");
  const winner = await first.query(sql, [cycle.cycleId]);
  assert.equal(winner.rows[0]?.outcome, "claimed");
  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(sql, [cycle.cycleId]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  assert.equal((await waiting).rows[0]?.outcome, "busy");
  await second.query("commit");
  const planned = await as<{ searches: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as searches from app.autonomous_sourcing_searches where cycle_id=$1::uuid",
    [cycle.cycleId],
  );
  assert.equal(planned.rows[0]?.searches, 2);
}

const persistSql = `select outcome, persisted_count, redacted_profile_count
  from private.persist_autonomous_sourcing_results($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb,null,false,1,
    '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0}'::jsonb)`;

function profileRow(person: string) {
  return JSON.stringify([
    {
      contentChecksum: "a".repeat(64),
      currentCompanyName: null,
      currentTitle: null,
      firstName: null,
      fullName: "Synthetic Racer",
      headline: null,
      lastName: null,
      linkedinUrl: `https://www.linkedin.com/in/${person}`,
      photoUrl: null,
      profileJson: { fullName: "Synthetic Racer", schemaVersion: 5 },
      providerPersonId: person,
      providerRank: 1,
    },
  ]);
}

/** The redaction job holds the profile while a result is stored against it. */
async function redactionRace(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const person = `exa-race-${randomUUID()}`;
  const connection = await as<{ id: string }>(
    owner,
    "provena_worker",
    "select private.ensure_global_provider_connection_id('exa') as id",
  );
  const connectionId = connection.rows[0]?.id;
  assert.ok(connectionId);

  const earlier = await createCycle(owner, world, "redact-first");
  const earlierStage = await claimStage(owner, earlier);
  await as(owner, "provena_worker", markSql, [
    earlier.cycleId,
    earlierStage.claimToken,
    earlierStage.firstSearchId,
  ]);
  const stored = await as(owner, "provena_worker", persistSql, [
    earlier.cycleId,
    earlierStage.claimToken,
    earlierStage.firstSearchId,
    connectionId,
    profileRow(person),
  ]);
  assert.equal(stored.rows[0]?.outcome, "persisted");

  const later = await createCycle(owner, world, "redact-second");
  const laterStage = await claimStage(owner, later);
  await as(owner, "provena_worker", markSql, [
    later.cycleId,
    laterStage.claimToken,
    laterStage.firstSearchId,
  ]);
  const snapshot = await as<{ id: string }>(
    owner,
    "provena_migrator",
    "select id from app.person_profile_snapshots where external_profile_id=$1",
    [person],
  );
  const snapshotId = snapshot.rows[0]?.id;
  assert.ok(snapshotId);
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  // The redaction job's own claim: the profile locked for update, then blanked.
  await first.query("begin");
  await first.query("set local role provena_migrator");
  await first.query(
    "select id from app.person_profile_snapshots where id=$1::uuid for update",
    [snapshotId],
  );
  await first.query(
    "update app.person_profile_snapshots set profile_json='{\"redacted\":true}'::jsonb, profile_redacted_at=pg_catalog.now() where id=$1::uuid",
    [snapshotId],
  );
  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(persistSql, [
    later.cycleId,
    laterStage.claimToken,
    laterStage.firstSearchId,
    connectionId,
    profileRow(person),
  ]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const result = await waiting;
  await second.query("commit");
  assert.deepEqual(
    [
      result.rows[0]?.outcome,
      result.rows[0]?.persisted_count,
      result.rows[0]?.redacted_profile_count,
    ],
    ["persisted", 0, 1],
  );
  const results = await as<{ results: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as results from app.autonomous_sourcing_results where role_id=$1::uuid",
    [later.roleId],
  );
  assert.equal(results.rows[0]?.results, 0);
}

async function main() {
  if (!parseAutonomousSourcingSearchConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    const world = await createWorld(owner);
    await waitRule(owner, first, second, world);
    await switchOff(owner, first, second, world);
    await stageClaim(owner, first, second, world);
    await redactionRace(owner, first, second, world);
    console.log("Autonomous sourcing search concurrency passed.");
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
    console.error("Autonomous sourcing search concurrency failed.");
    process.exitCode = 1;
  });
}
