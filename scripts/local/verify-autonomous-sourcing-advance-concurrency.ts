import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how the cron's visit to a Role meets everything else
 * that writes to it. The visit takes the Role's locks with skip locked and never
 * waits, so a contender it meets answers busy and writes nothing; a Member command
 * that meets the visit waits on the Role and then sees what the visit wrote. Five
 * races: two visits of one Role, a visit and Run next cycle now, a visit and a
 * switch-off, a visit and a normal sourcing run starting, and a visit and a Resume
 * that read the page before the visit paused the Role. Each ends with exactly one
 * open cycle, one outbox event, one job run and one audit row where a cycle opened.
 * A wait is proven with pg_blocking_pids and a busy answer with the answer itself,
 * never with a sleep.
 */

export function parseAutonomousSourcingAdvanceConcurrencyArguments(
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
    application_name: `provena_advance_${name}`,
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

async function script(connection: Client, role: Role, sql: string) {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${role}`);
    await connection.query(sql);
    await connection.query("commit");
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

/** Opens a transaction as the role, runs one door and leaves the transaction open. */
async function holdAs<Row extends QueryResultRow>(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  const result = await connection.query<Row>(sql, [...values]);
  assert.ok(result.rows[0]);
  return result.rows[0];
}

/** Starts a statement in an open transaction and answers once it waits on a lock. */
async function startBlockedAs<Row extends QueryResultRow>(
  owner: Client,
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  const waiting = connection.query<Row>(sql, [...values]);
  waiting.catch(() => undefined);
  await blocked(owner, pid.rows[0].pid);
  return { pending: waiting };
}

type Member = Readonly<{ auth: string; id: string }>;
type World = Readonly<{ company: string; member: Member }>;

async function createWorld(owner: Client): Promise<World> {
  const auth = randomUUID();
  const id = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [id, auth, `advance-${id}@example.test`],
  );
  await owner.query("commit");
  const company = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values('${company}','Synthetic advance company','advance-${company}','UTC','${id}');
     insert into app.company_brains(id,company_id) values('${brain}','${company}');
     insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values('${version}','${brain}',1,'human_edit',1,'lane-${version}','{}'::jsonb,'${id}');
     update app.company_brains set current_version_id='${version}' where id='${brain}';`,
  );
  return { company, member: { auth, id } };
}

/**
 * A Role the way production holds one the moment it is switched on: an approved Role
 * Brain naming a company, a switch that is on, no cycle, and a queued company so the
 * list is never exhausted.
 */
async function createRole(owner: Client, world: World): Promise<string> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const approved = randomUUID();
  const member = world.member.id;
  const item = (key: string, section: string, text: string, ordinal: number) =>
    `('${approved}','${key}','${section}','${text}',${ordinal},'human_authored','${member}')`;
  await script(
    owner,
    "provena_migrator",
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values('${roleId}','${world.company}','Synthetic advance role','active','UTC',pg_catalog.now(),'${member}');
     insert into app.role_brains(id,role_id) values('${brain}','${roleId}');
     insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values('${approved}','${brain}',1,'human_edit',1,'lane-${approved}','{}'::jsonb,'${member}');
     insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id) values
       ${item("must_have:1", "must_have", "Five years running payment systems", 0)},
       ${item("must_have:2", "must_have", "Has led a team of engineers", 1)},
       ${item("target:1", "target_company", "Aurora Pay", 0)};
     update app.role_brains set current_version_id='${approved}', latest_approved_version_id='${approved}' where id='${brain}';
     insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
       values('${roleId}',true,'${member}',pg_catalog.now());
     insert into app.autonomous_sourcing_target_companies(role_id,provider,provider_company_id,name,domain,source_group,status)
       values('${roleId}','exa','exa-lane-${roleId}','Lane Pay','lane-${roleId}.example.test','recommended','queued');`,
  );
  return roleId;
}

const visitSql = `select outcome, state, cleared_reason as "clearedReason",
    cycle_id::text as "cycleId", outbox_event_id::text as "outboxEventId"
  from private.advance_autonomous_sourcing_role($1::uuid, $2::uuid)`;
const runNowSql = `select outcome, cycle_id::text as "cycleId", was_replayed as "wasReplayed"
  from private.request_autonomous_sourcing_cycle_v2($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)`;
const switchOffSql = `select outcome, lock_version::text as "lockVersion"
  from private.set_autonomous_sourcing($1::uuid, $2::uuid, $3::uuid, false, $4::int8, $5::uuid, $6::uuid)`;
const resumeSql = `select outcome, lock_version::text as "lockVersion", was_replayed as "wasReplayed"
  from private.resume_autonomous_sourcing($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;

type Visit = Readonly<{
  outcome: string;
  state: string | null;
  clearedReason: string | null;
  cycleId: string | null;
  outboxEventId: string | null;
}>;

function visitValues(roleId: string): readonly unknown[] {
  return [roleId, randomUUID()];
}

/** A visit in its own short transaction. */
async function visit(connection: Client, roleId: string): Promise<Visit> {
  const result = await as<Visit>(
    connection,
    "provena_worker",
    visitSql,
    visitValues(roleId),
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

function runNowValues(world: World, roleId: string): readonly unknown[] {
  return [
    world.member.id,
    world.member.auth,
    roleId,
    randomUUID(),
    randomUUID(),
  ];
}

type RoleState = Readonly<{
  cycles: string;
  open: string;
  outbox: string;
  jobs: string;
  audits: string;
  settings: string;
}>;

/** What a Role holds, as exact strings: every race ends in one of a few of these. */
async function state(owner: Client, roleId: string): Promise<RoleState> {
  const result = await as<RoleState>(
    owner,
    "provena_migrator",
    `select
       (select pg_catalog.count(*) from app.autonomous_sourcing_cycles where role_id=$1::uuid)::text as cycles,
       coalesce((select pg_catalog.string_agg(trigger||':'||status, ',' order by cycle_number)
         from app.autonomous_sourcing_cycles where role_id=$1::uuid), '-') as open,
       (select pg_catalog.count(*) from app.outbox_events where event_type='provena/autonomous-sourcing-cycle.requested.v1'
         and payload_json->>'roleId'=$1::text)::text as outbox,
       (select pg_catalog.count(*) from app.job_runs where job_type='run-autonomous-sourcing-cycle-v1'
         and input_json->>'roleId'=$1::text)::text as jobs,
       (select pg_catalog.count(*) from app.audit_events where action='autonomous_sourcing.cycle_requested'
         and after_json->>'roleId'=$1::text)::text as audits,
       (select enabled::text||':'||coalesce(pause_reason,'-')||':'||lock_version::text||':'||coalesce(pause_override_reason,'-')
         from app.autonomous_sourcing_settings where role_id=$1::uuid) as settings`,
    [roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

/** The state of a Role with one cycle open and exactly one event, job run and audit row for it. */
function oneCycle(trigger: string, settings: string): RoleState {
  return {
    audits: "1",
    cycles: "1",
    jobs: "1",
    open: `${trigger}:queued`,
    outbox: "1",
    settings,
  };
}

const noCycle = (settings: string): RoleState => ({
  audits: "0",
  cycles: "0",
  jobs: "0",
  open: "-",
  outbox: "0",
  settings,
});

async function disableRole(owner: Client, roleId: string, member: Member) {
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_settings set enabled=false,
       enabled_changed_by_member_id='${member.id}', enabled_changed_at=pg_catalog.now()
     where role_id='${roleId}';`,
  );
}

/** Two visits of one Role: the one that holds it opens the cycle, the other finds it busy. */
async function twoVisits(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const [holder, contender] of [
    [first, second],
    [second, first],
  ] as const) {
    const roleId = await createRole(owner, world);
    const winner = await holdAs<Visit>(
      holder,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(winner.outcome, "started");
    assert.equal(winner.state, "waiting_for_cycle");
    assert.ok(winner.cycleId);
    assert.ok(winner.outboxEventId);

    // The second visit does not wait: it skips the Role the first holds.
    const loser = await visit(contender, roleId);
    assert.deepEqual(loser, {
      clearedReason: null,
      cycleId: null,
      outboxEventId: null,
      outcome: "busy",
      state: null,
    });
    assert.deepEqual(await state(owner, roleId), noCycle("true:-:0:-"));

    await holder.query("commit");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("switch_on", "true:-:0:-"),
    );

    // The next visit finds the open cycle and opens nothing.
    const later = await visit(contender, roleId);
    assert.equal(later.outcome, "waiting");
    assert.equal(later.state, "waiting_for_cycle");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("switch_on", "true:-:0:-"),
    );
    await disableRole(owner, roleId, world.member);
  }
}

/** A visit and Run next cycle now, in both orders. */
async function visitAgainstRunNow(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // Run now holds the Role first: the visit finds it busy.
  {
    const roleId = await createRole(owner, world);
    const requested = await holdAs<{ outcome: string; cycleId: string | null }>(
      first,
      "provena_web",
      runNowSql,
      runNowValues(world, roleId),
    );
    assert.equal(requested.outcome, "requested");
    const busy = await visit(second, roleId);
    assert.equal(busy.outcome, "busy");
    await first.query("commit");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("manual", "true:-:0:-"),
    );
    const later = await visit(second, roleId);
    assert.equal(later.outcome, "waiting");
    assert.equal(later.state, "waiting_for_cycle");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("manual", "true:-:0:-"),
    );
    await disableRole(owner, roleId, world.member);
  }

  // The visit holds the Role first: Run now waits, then finds the cycle open.
  {
    const roleId = await createRole(owner, world);
    const started = await holdAs<Visit>(
      first,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(started.outcome, "started");
    const contender = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      runNowSql,
      runNowValues(world, roleId),
    );
    await first.query("commit");
    const refused = await contender.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "cycle_active");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("switch_on", "true:-:0:-"),
    );
    const records = await as<{ count: string }>(
      owner,
      "provena_migrator",
      "select pg_catalog.count(*)::text as count from app.idempotency_records where scope='autonomous_sourcing.cycle:'||$1::text",
      [roleId],
    );
    assert.equal(records.rows[0]?.count, "0");
    await disableRole(owner, roleId, world.member);
  }
}

/** A visit and a switch-off, in both orders. */
async function visitAgainstSwitchOff(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const off = (roleId: string, lock: number) => [
    world.member.id,
    world.member.auth,
    roleId,
    lock,
    randomUUID(),
    randomUUID(),
  ];

  // The switch holds the Role first: the visit finds it busy, then not enabled.
  {
    const roleId = await createRole(owner, world);
    const changed = await holdAs<{ outcome: string; lockVersion: string }>(
      first,
      "provena_web",
      switchOffSql,
      off(roleId, 0),
    );
    assert.equal(changed.outcome, "disabled");
    const busy = await visit(second, roleId);
    assert.equal(busy.outcome, "busy");
    await first.query("commit");
    const later = await visit(second, roleId);
    assert.equal(later.outcome, "not_enabled");
    assert.deepEqual(await state(owner, roleId), noCycle("false:-:1:-"));
  }

  // The visit opens the cycle first: the switch waits, then turns the engine off, and
  // the cycle's first paid door refuses, so nothing is spent.
  {
    const roleId = await createRole(owner, world);
    const started = await holdAs<Visit>(
      first,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(started.outcome, "started");
    const contender = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      switchOffSql,
      off(roleId, 0),
    );
    await first.query("commit");
    const changed = await contender.pending;
    await second.query("commit");
    assert.equal(changed.rows[0]?.outcome, "disabled");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("switch_on", "false:-:1:-"),
    );

    const claimed = await as<{
      outcome: string;
      claimToken: string;
      lookups: readonly { targetCompanyId: string }[];
    }>(
      owner,
      "provena_worker",
      `select outcome, claim_token::text as "claimToken", pending_lookups_json as lookups
         from private.claim_autonomous_sourcing_cycle($1::uuid)`,
      [started.cycleId],
    );
    assert.equal(claimed.rows[0]?.outcome, "claimed");
    const lookup = claimed.rows[0]?.lookups[0];
    assert.ok(lookup);
    const begun = await as<{ outcome: string }>(
      owner,
      "provena_worker",
      "select outcome from private.begin_autonomous_sourcing_target_lookup($1::uuid, $2::uuid, $3::uuid, null)",
      [started.cycleId, claimed.rows[0]?.claimToken, lookup.targetCompanyId],
    );
    assert.equal(begun.rows[0]?.outcome, "not_enabled");
    const cost = await as<{ cost: string }>(
      owner,
      "provena_migrator",
      "select cost_micro_usd::text as cost from app.autonomous_sourcing_cycles where id=$1::uuid",
      [started.cycleId],
    );
    assert.equal(cost.rows[0]?.cost, "0");
  }
}

/** A normal sourcing run needs the Role the way the visit does; the engine never blocks it. */
function startRunSql(roleId: string): string {
  const strategy = randomUUID();
  const version = randomUUID();
  const job = randomUUID();
  const run = randomUUID();
  return `insert into app.strategies(id,role_id,title,current_version_id,latest_approved_version_id)
      values('${strategy}','${roleId}','Advance lane strategy','${version}','${version}');
    insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id)
      values('${version}','${strategy}',1,'human_edit',
        (select latest_approved_version_id from app.role_brains where role_id='${roleId}'),
        '{"filters":[],"ranking":[],"sort":"stable"}','No filters','No ranking criteria','PRO-649 lane',
        (select created_by_member_id from app.roles where id='${roleId}'));
    insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id)
      values('${job}','execute-sourcing-run-v1','bulk','sourcing_run','${run}','pending',1,'advance-lane-${job}','{}'::jsonb,'${randomUUID()}');
    insert into app.sourcing_runs(id,role_id,strategy_id,run_number,source,strategy_version_id,role_brain_version_id,requested_batch_size,status,requested_by_member_id,job_run_id,correlation_id,cost_cap_micro_usd,query_variant_cap)
      values('${run}','${roleId}','${strategy}',1,'exa_search','${version}',
        (select latest_approved_version_id from app.role_brains where role_id='${roleId}'),100,'queued',
        (select created_by_member_id from app.roles where id='${roleId}'),'${job}','${randomUUID()}',1000000,5);`;
}

const lockRoleSql =
  "select id from app.roles where id=$1::uuid for no key update";

/** A visit and a normal sourcing run starting, in both orders. */
async function visitAgainstSourcingRun(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const runs = async (roleId: string) =>
    (
      await as<{ count: string }>(
        owner,
        "provena_migrator",
        "select pg_catalog.count(*)::text as count from app.sourcing_runs where role_id=$1::uuid",
        [roleId],
      )
    ).rows[0]?.count;

  // The run holds the Role first: the visit finds it busy, then waits for the search.
  {
    const roleId = await createRole(owner, world);
    await first.query("begin");
    await first.query("set local role provena_migrator");
    await first.query(lockRoleSql, [roleId]);
    await first.query(startRunSql(roleId));
    const busy = await visit(second, roleId);
    assert.equal(busy.outcome, "busy");
    await first.query("commit");
    const later = await visit(second, roleId);
    assert.equal(later.outcome, "waiting");
    assert.equal(later.state, "waiting_for_sourcing_run");
    assert.deepEqual(await state(owner, roleId), noCycle("true:-:0:-"));
    assert.equal(await runs(roleId), "1");
    await disableRole(owner, roleId, world.member);
  }

  // The visit holds the Role first: the run waits for it and then starts, because the
  // engine never blocks a normal search. The cycle's own search stage waits for it.
  {
    const roleId = await createRole(owner, world);
    const started = await holdAs<Visit>(
      first,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(started.outcome, "started");
    const contender = await startBlockedAs(
      owner,
      second,
      "provena_migrator",
      lockRoleSql,
      [roleId],
    );
    await first.query("commit");
    await contender.pending;
    await second.query(startRunSql(roleId));
    await second.query("commit");
    assert.deepEqual(
      await state(owner, roleId),
      oneCycle("switch_on", "true:-:0:-"),
    );
    assert.equal(await runs(roleId), "1");
    await disableRole(owner, roleId, world.member);
  }
}

/** A Role two empty cycles have run for, which the next visit pauses for low approval. */
async function createLowApprovalRole(owner: Client, world: World) {
  const roleId = await createRole(owner, world);
  for (const expected of ["switch_on", "threshold"]) {
    const opened = await visit(owner, roleId);
    assert.equal(opened.outcome, "started");
    assert.ok(opened.cycleId);
    const trigger = await as<{ trigger: string }>(
      owner,
      "provena_migrator",
      "select trigger from app.autonomous_sourcing_cycles where id=$1::uuid",
      [opened.cycleId],
    );
    assert.equal(trigger.rows[0]?.trigger, expected);
    await script(
      owner,
      "provena_migrator",
      `update app.autonomous_sourcing_cycles set status='completed', completed_at=pg_catalog.now(),
         reject_sample_drawn_at=pg_catalog.now()
       where id='${opened.cycleId}';`,
    );
  }
  return roleId;
}

/** A Resume that read the page before the visit paused the Role, and one after. */
async function visitAgainstResume(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const resume = (roleId: string, lock: number) => [
    world.member.id,
    world.member.auth,
    roleId,
    lock,
    randomUUID(),
    randomUUID(),
  ];
  const roleId = await createLowApprovalRole(owner, world);

  // The visit pauses the Role first: the Resume waits, then finds the lock version moved.
  const paused = await holdAs<Visit>(
    first,
    "provena_worker",
    visitSql,
    visitValues(roleId),
  );
  assert.equal(paused.outcome, "paused");
  const contender = await startBlockedAs<{
    outcome: string;
    lockVersion: string | null;
  }>(owner, second, "provena_web", resumeSql, resume(roleId, 0));
  await first.query("commit");
  const stale = await contender.pending;
  await second.query("commit");
  assert.equal(stale.rows[0]?.outcome, "state_conflict");
  assert.equal(stale.rows[0]?.lockVersion, "1");
  assert.equal((await state(owner, roleId)).settings, "true:low_approval:1:-");

  // A Resume that holds the Role first lifts the pause: the visit finds it busy, and
  // the next visit does not pause the two cycles the Resume covered.
  const resumed = await holdAs<{ outcome: string; lockVersion: string }>(
    first,
    "provena_web",
    resumeSql,
    resume(roleId, 1),
  );
  assert.equal(resumed.outcome, "resumed");
  assert.equal(resumed.lockVersion, "2");
  const busy = await visit(second, roleId);
  assert.equal(busy.outcome, "busy");
  await first.query("commit");
  assert.equal((await state(owner, roleId)).settings, "true:-:2:low_approval");
  const later = await visit(second, roleId);
  assert.equal(later.outcome, "started");
  assert.equal((await state(owner, roleId)).settings, "true:-:2:low_approval");
  await disableRole(owner, roleId, world.member);
}

async function main() {
  if (
    !parseAutonomousSourcingAdvanceConcurrencyArguments(process.argv.slice(2))
  )
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    await twoVisits(owner, first, second, world);
    await visitAgainstRunNow(owner, first, second, world);
    await visitAgainstSwitchOff(owner, first, second, world);
    await visitAgainstSourcingRun(owner, first, second, world);
    await visitAgainstResume(owner, first, second, world);
    console.log("Autonomous sourcing advance concurrency passed.");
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
    console.error("Autonomous sourcing advance concurrency failed.");
    process.exitCode = 1;
  });
}
