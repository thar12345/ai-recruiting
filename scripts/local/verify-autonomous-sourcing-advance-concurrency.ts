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
 * PRO-651 adds the monthly cap door, which takes the same locks in the same order and
 * waits for them: it against a visit, against the paid calls of a cycle (a search
 * dispatch, a lookup begun after it and a lookup admitted before it), against a
 * Resume, a switch-off and a second cap change, and against the Role Brain suggestion
 * sweep, each in both orders. A cap below the month's spend pauses the Role and the
 * visit that follows writes nothing; with a cycle open nothing is paused and the pause
 * is deferred. A wait is proven with pg_blocking_pids and a busy answer with the
 * answer itself, never with a sleep.
 * PRO-789 adds the persona round, which takes the Company and the Role before anything
 * else and waits for them: two opens of one Role, an open and a switch-off, and an open
 * and a normal sourcing run starting, each in both orders, then a per-company claim and a
 * persona claim of one persona cycle and two persona claims of it. The per-company claim
 * answers not_found for a persona cycle whoever holds the lease, and a second persona claim
 * answers busy.
 * PRO-790 adds the automatic start: the sweep's start of a Role against a Member's start of it and
 * against the move to role_personas, each in both orders, and two records of one start's first
 * round. The sweep takes the Role without waiting and answers busy for a Role another session
 * holds; a Member waits for it. Either way a Role ends with one settings row, one build and one
 * start, and a start is settled once.
 * PRO-800 adds the next round rules: a Member's pause against the persona round's next-round door
 * and against the per-company visit, a Member's extra round and a target change against the persona
 * visit, each in both orders, and two Resumes of one key. A Member's door takes the Company and the
 * Role and waits for them; the visit skips them and answers busy. A pause committed before a door
 * opens a round is seen by it (held, or paused by the cycle gate); a pause that waits for an open
 * lets the round run on, so a round in flight is never stopped. A Resume of one key lifts a pause
 * once and replays the second time, with one audit row and one event.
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
     update app.company_brains set current_version_id='${version}' where id='${brain}';
     insert into app.client_company_stages(company_id,headcount,source,observed_at)
       values('${company}',50,'provider',pg_catalog.now());`,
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
     insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values('${approved}','${brain}',1,'human_edit',1,'lane-${approved}','{}'::jsonb,'${member}','{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb);
     insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id) values
       ${item("must_have:1", "must_have", "Five years running payment systems", 0)},
       ${item("must_have:2", "must_have", "Has led a team of engineers", 1)},
       ${item("target:1", "target_company", "Aurora Pay", 0)};
     update app.role_brains set current_version_id='${approved}', latest_approved_version_id='${approved}' where id='${brain}';
     insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
       values('${roleId}',true,'${member}',pg_catalog.now());
     insert into app.autonomous_sourcing_target_companies(role_id,provider,provider_company_id,name,domain,source_group,status)
       values('${roleId}','exa','exa-lane-${roleId}','Lane Pay','lane-${roleId}.example.test','recommended','queued');
     insert into app.autonomous_sourcing_company_stages(provider_company_id,lookup_status,headcount,facts_observed_at)
       values('exa-lane-${roleId}','found',10,pg_catalog.now());`,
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
       pause_reason=null, paused_at=null,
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

// ---------------------------------------------------------------------------
// PRO-651: the monthly cap door
// ---------------------------------------------------------------------------

const capSql = `select outcome, monthly_cap_micro_usd::text as cap,
    effective_cap_micro_usd::text as effective, pause_reason as "pauseReason",
    pause_deferred as deferred, lock_version::text as "lockVersion",
    was_replayed as "wasReplayed"
  from private.set_autonomous_sourcing_monthly_cap(
    $1::uuid, $2::uuid, $3::uuid, $4::int8, $5::int8, $6::uuid, $7::uuid)`;

type CapRow = Readonly<{
  outcome: string;
  cap: string | null;
  effective: string | null;
  pauseReason: string | null;
  deferred: boolean;
  lockVersion: string | null;
  wasReplayed: boolean;
}>;

/** outcome:cap:effective cap:pause:deferred:lock, as exact text. */
function capText(row: CapRow | undefined): string {
  assert.ok(row);
  return [
    row.outcome,
    row.cap ?? "-",
    row.effective ?? "-",
    row.pauseReason ?? "-",
    String(row.deferred),
    row.lockVersion ?? "-",
  ].join(":");
}

function capValues(
  world: World,
  roleId: string,
  cap: number | null,
  lock: number,
): readonly unknown[] {
  return [
    world.member.id,
    world.member.auth,
    roleId,
    cap,
    lock,
    randomUUID(),
    randomUUID(),
  ];
}

const oneDollar = 1_000_000;
const fiveDollars = 5_000_000;

/** How many audit rows an action has for the Role. */
async function audits(owner: Client, roleId: string, action: string) {
  const result = await as<{ count: string }>(
    owner,
    "provena_migrator",
    `select pg_catalog.count(*)::text as count from app.audit_events
       where action=$2 and (resource_id=$1::uuid or after_json->>'roleId'=$1::text)`,
    [roleId, action],
  );
  return result.rows[0]?.count;
}

async function cycleCount(owner: Client, roleId: string) {
  const result = await as<{ count: string }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::text as count from app.autonomous_sourcing_cycles where role_id=$1::uuid",
    [roleId],
  );
  return result.rows[0]?.count;
}

/**
 * A Role that has spent 5 dollars this month in an ended cycle, so a cap of 1 dollar is
 * below its spend. With `decided` the cycle was fully decided, so a visit would start the
 * next cycle; without it the Role waits for decisions.
 */
async function createSpentRole(
  owner: Client,
  world: World,
  decided: boolean,
): Promise<string> {
  const roleId = await createRole(owner, world);
  const job = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,completed_at)
       values('${job}','activity-lane-v1','bulk','activity_lane','${randomUUID()}','succeeded',1,'activity-lane-${job}','{}'::jsonb,'${randomUUID()}',pg_catalog.now());
     insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,cost_micro_usd,judged_count,queued_count,role_brain_version_id,job_run_id,started_at,completed_at,reject_sample_drawn_at)
       values('${randomUUID()}','${roleId}',1,'completed','threshold',
         (select id from app.autonomous_sourcing_policy_versions where version_number=1),
         ${fiveDollars},${decided ? 0 : 5},${decided ? 0 : 5},
         (select latest_approved_version_id from app.role_brains where role_id='${roleId}'),
         '${job}',pg_catalog.now(),pg_catalog.now(),${decided ? "pg_catalog.now()" : "null"});`,
  );
  return roleId;
}

/** The cap door and a visit, in both orders. */
async function capAgainstVisit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The door holds the Role first: it pauses the Role, the visit finds the Role busy and
  // writes nothing, and the visit after it finds the pause already written and writes
  // nothing again.
  {
    const roleId = await createSpentRole(owner, world, false);
    const held = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, roleId, oneDollar, 0),
    );
    assert.equal(
      capText(held),
      "paused:1000000:1000000:monthly_cap_reached:false:2",
    );
    const busy = await visit(second, roleId);
    assert.equal(busy.outcome, "busy");
    await first.query("commit");
    assert.equal(
      (await state(owner, roleId)).settings,
      "true:monthly_cap_reached:2:-",
    );
    const later = await visit(second, roleId);
    assert.deepEqual(later, {
      clearedReason: null,
      cycleId: null,
      outboxEventId: null,
      outcome: "paused",
      state: "paused",
    });
    assert.equal(
      (await state(owner, roleId)).settings,
      "true:monthly_cap_reached:2:-",
    );
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.paused"),
      "1",
    );
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.monthly_cap_changed"),
      "1",
    );
    assert.equal(await cycleCount(owner, roleId), "1");

    // Raising the cap clears the pause and the next visit finds nothing to change.
    const raised = await as<CapRow>(
      owner,
      "provena_web",
      capSql,
      capValues(world, roleId, 100 * oneDollar, 2),
    );
    assert.equal(
      capText(raised.rows[0]),
      "unpaused:100000000:100000000:-:false:4",
    );
    const after = await visit(second, roleId);
    assert.equal(after.outcome, "waiting");
    assert.equal(after.state, "waiting_for_decisions");
    assert.equal((await state(owner, roleId)).settings, "true:-:4:-");
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.paused"),
      "1",
    );
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.unpaused"),
      "1",
    );
    await disableRole(owner, roleId, world.member);
  }

  // The visit holds the Role first and opens a cycle: the door waits, then sees the open
  // cycle and defers the pause instead of pausing a cycle that has paid for work.
  {
    const roleId = await createSpentRole(owner, world, true);
    const started = await holdAs<Visit>(
      first,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(started.outcome, "started");
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, roleId, oneDollar, 0),
    );
    await first.query("commit");
    const answered = await contender.pending;
    await second.query("commit");
    assert.equal(capText(answered.rows[0]), "saved:1000000:1000000:-:true:1");
    assert.equal((await state(owner, roleId)).settings, "true:-:1:-");
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.paused"),
      "0",
    );
    assert.equal(await cycleCount(owner, roleId), "2");
    await disableRole(owner, roleId, world.member);
  }
}

type Claim = Readonly<{
  roleId: string;
  cycleId: string;
  token: string;
  targetId: string;
}>;

/** A Role whose first cycle is open, claimed by the worker and ready for its first lookup. */
async function createClaimedCycle(
  owner: Client,
  world: World,
  cost: number,
): Promise<Claim> {
  const roleId = await createRole(owner, world);
  const opened = await visit(owner, roleId);
  assert.equal(opened.outcome, "started");
  assert.ok(opened.cycleId);
  const claimed = await as<{
    outcome: string;
    claimToken: string;
    lookups: readonly { targetCompanyId: string }[];
  }>(
    owner,
    "provena_worker",
    `select outcome, claim_token::text as "claimToken", pending_lookups_json as lookups
       from private.claim_autonomous_sourcing_cycle($1::uuid)`,
    [opened.cycleId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const lookup = claimed.rows[0]?.lookups[0];
  assert.ok(lookup && claimed.rows[0]);
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_cycles set cost_micro_usd=${cost} where id='${opened.cycleId}';`,
  );
  return {
    cycleId: opened.cycleId,
    roleId,
    targetId: lookup.targetCompanyId,
    token: claimed.rows[0].claimToken,
  };
}

const beginLookupSql = `select outcome, lookup_id::text as "lookupId"
  from private.begin_autonomous_sourcing_target_lookup($1::uuid, $2::uuid, $3::uuid, null)`;
const recordLookupSql = `select outcome from private.record_autonomous_sourcing_target_lookup(
    $1::uuid, 'resolved', 'exa-cap-lane', 'Cap Lane Pay', 'cap-lane.example.test', 7000, true, null)`;

async function cycleCost(owner: Client, cycleId: string) {
  const result = await as<{ cost: string }>(
    owner,
    "provena_migrator",
    "select cost_micro_usd::text as cost from app.autonomous_sourcing_cycles where id=$1::uuid",
    [cycleId],
  );
  return result.rows[0]?.cost;
}

/** A cycle at the search stage with one planned search, claimed by the worker. */
async function createSearchingCycle(
  owner: Client,
  world: World,
  cost: number,
): Promise<Claim & Readonly<{ searchId: string }>> {
  const claim = await createClaimedCycle(owner, world, cost);
  const version = randomUUID();
  const search = randomUUID();
  const persona = JSON.stringify({
    company: {
      providerCompanyId: `exa-cap-${claim.targetId}`,
      targetCompanyId: claim.targetId,
    },
    education: null,
    employment: "current",
    experienceYears: { max: 12, min: 5 },
    locations: ["London"],
    minTenureMonths: 12,
    rationale: "Senior engineers who run payment systems at scale.",
    schemaVersion: 1,
    sourceGroup: "mentioned",
    titles: ["Staff Engineer"],
  });
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_target_companies set status='queued',
       provider_company_id='exa-cap-${claim.targetId}', domain='cap-${claim.targetId}.example.test'
       where id='${claim.targetId}';
     insert into app.autonomous_sourcing_company_stages(provider_company_id,lookup_status,headcount,facts_observed_at)
       values('exa-cap-${claim.targetId}','found',10,pg_catalog.now());
     insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values('${version}','${claim.roleId}','${claim.targetId}',1,'human_edit',1,'${persona}'::jsonb,
         'Senior engineers who run payment systems at scale.','${world.member.id}',
         (select latest_approved_version_id from app.role_brains where role_id='${claim.roleId}'));
     insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
       values('${search}','${claim.roleId}','${claim.cycleId}','${claim.targetId}','${version}');
     update app.autonomous_sourcing_cycles set status='searching', personas_planned_at=pg_catalog.now(),
       searches_planned_at=pg_catalog.now() where id='${claim.cycleId}';`,
  );
  return { ...claim, searchId: search };
}

const dispatchSql = `select outcome from private.mark_autonomous_sourcing_search_dispatched(
    $1::uuid, $2::uuid, $3::uuid, 'Staff Engineer London', 50)`;

/** The cap door against the paid calls of an open cycle. */
async function capAgainstPaidCalls(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // A search dispatch locks the Role the way the door does, so each waits for the other.
  // The door first: the dispatch waits behind it, then reads the lowered cap and is refused.
  {
    const cycle = await createSearchingCycle(owner, world, fiveDollars);
    const held = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, cycle.roleId, oneDollar, 0),
    );
    assert.equal(capText(held), "saved:1000000:1000000:-:true:1");
    const contender = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_worker",
      dispatchSql,
      [cycle.cycleId, cycle.token, cycle.searchId],
    );
    await first.query("commit");
    const refused = await contender.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "monthly_cap_reached");
    assert.equal(await cycleCost(owner, cycle.cycleId), String(fiveDollars));
    assert.equal((await state(owner, cycle.roleId)).settings, "true:-:1:-");
    await disableRole(owner, cycle.roleId, world.member);
  }

  // The dispatch first: the door waits behind it, then sees the dispatched search held
  // against the cap and the cycle still open, and defers the pause. The call that was
  // admitted before the cap changed stays admitted.
  {
    const cycle = await createSearchingCycle(owner, world, fiveDollars);
    const dispatched = await holdAs<{ outcome: string }>(
      first,
      "provena_worker",
      dispatchSql,
      [cycle.cycleId, cycle.token, cycle.searchId],
    );
    assert.equal(dispatched.outcome, "dispatched");
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, cycle.roleId, oneDollar, 0),
    );
    await first.query("commit");
    const answered = await contender.pending;
    await second.query("commit");
    assert.equal(capText(answered.rows[0]), "saved:1000000:1000000:-:true:1");
    const search = await as<{ status: string }>(
      owner,
      "provena_migrator",
      "select status from app.autonomous_sourcing_searches where id=$1::uuid",
      [cycle.searchId],
    );
    assert.equal(search.rows[0]?.status, "dispatched");
    await disableRole(owner, cycle.roleId, world.member);
  }

  // A lookup begun after the cap changed is refused: nothing is sent and nothing is charged.
  {
    const cycle = await createClaimedCycle(owner, world, fiveDollars);
    const changed = await as<CapRow>(
      owner,
      "provena_web",
      capSql,
      capValues(world, cycle.roleId, oneDollar, 0),
    );
    assert.equal(capText(changed.rows[0]), "saved:1000000:1000000:-:true:1");
    const begun = await as<{ outcome: string; lookupId: string | null }>(
      owner,
      "provena_worker",
      beginLookupSql,
      [cycle.cycleId, cycle.token, cycle.targetId],
    );
    assert.deepEqual(begun.rows[0], {
      lookupId: null,
      outcome: "monthly_cap_reached",
    });
    assert.equal(await cycleCost(owner, cycle.cycleId), String(fiveDollars));
    await disableRole(owner, cycle.roleId, world.member);
  }

  // A lookup admitted before the cap changed is not waited for by the door, because the
  // lookup doors take no Role lock: the door answers while the admission is still open.
  // The admitted call settles and charges once, a repeat of its record charges nothing,
  // and the cycle ends up over the new cap by exactly what that call cost.
  {
    const cycle = await createClaimedCycle(owner, world, fiveDollars);
    const admitted = await holdAs<{ outcome: string; lookupId: string }>(
      first,
      "provena_worker",
      beginLookupSql,
      [cycle.cycleId, cycle.token, cycle.targetId],
    );
    assert.equal(admitted.outcome, "admitted");
    const changed = await as<CapRow>(
      second,
      "provena_web",
      capSql,
      capValues(world, cycle.roleId, oneDollar, 0),
    );
    assert.equal(capText(changed.rows[0]), "saved:1000000:1000000:-:true:1");
    await first.query("commit");
    const recorded = await as<{ outcome: string }>(
      owner,
      "provena_worker",
      recordLookupSql,
      [admitted.lookupId],
    );
    assert.equal(recorded.rows[0]?.outcome, "recorded");
    assert.equal(
      await cycleCost(owner, cycle.cycleId),
      String(fiveDollars + 7000),
    );
    const again = await as<{ outcome: string }>(
      owner,
      "provena_worker",
      recordLookupSql,
      [admitted.lookupId],
    );
    assert.equal(again.rows[0]?.outcome, "unchanged");
    assert.equal(
      await cycleCost(owner, cycle.cycleId),
      String(fiveDollars + 7000),
    );
    await disableRole(owner, cycle.roleId, world.member);
  }
}

/** The cap door against a Resume, a switch-off and a second cap change, in both orders. */
async function capAgainstMemberCommands(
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
  const off = (roleId: string, lock: number) => [
    world.member.id,
    world.member.auth,
    roleId,
    lock,
    randomUUID(),
    randomUUID(),
  ];

  // A Resume that holds the Role first lifts the low approval pause and moves the lock
  // version: the door waits, then its page is stale. A door that holds the Role first
  // moves the lock version: the Resume waits, then is stale.
  {
    const roleId = await createLowApprovalRole(owner, world);
    const paused = await visit(owner, roleId);
    assert.equal(paused.outcome, "paused");
    assert.equal(
      (await state(owner, roleId)).settings,
      "true:low_approval:1:-",
    );
    const resumed = await holdAs<{ outcome: string; lockVersion: string }>(
      first,
      "provena_web",
      resumeSql,
      resume(roleId, 1),
    );
    assert.equal(resumed.outcome, "resumed");
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, roleId, 50 * oneDollar, 1),
    );
    await first.query("commit");
    const stale = await contender.pending;
    await second.query("commit");
    assert.equal(
      capText(stale.rows[0]),
      "state_conflict:-:500000000:-:false:2",
    );
    assert.equal(
      (await state(owner, roleId)).settings,
      "true:-:2:low_approval",
    );

    // The door first, on the page the Resume also read.
    const roleTwo = await createLowApprovalRole(owner, world);
    assert.equal((await visit(owner, roleTwo)).outcome, "paused");
    const changed = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, roleTwo, 50 * oneDollar, 1),
    );
    assert.equal(
      capText(changed),
      "saved:50000000:50000000:low_approval:false:2",
    );
    const waiting = await startBlockedAs<{
      outcome: string;
      lockVersion: string | null;
    }>(owner, second, "provena_web", resumeSql, resume(roleTwo, 1));
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "state_conflict");
    assert.equal(refused.rows[0]?.lockVersion, "2");
    assert.equal(
      (await state(owner, roleTwo)).settings,
      "true:low_approval:2:-",
    );
    await disableRole(owner, roleId, world.member);
    await disableRole(owner, roleTwo, world.member);
  }

  // A switch-off, in both orders. Either way the other command's page is stale.
  {
    const roleId = await createRole(owner, world);
    const switched = await holdAs<{ outcome: string }>(
      first,
      "provena_web",
      switchOffSql,
      off(roleId, 0),
    );
    assert.equal(switched.outcome, "disabled");
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, roleId, 50 * oneDollar, 0),
    );
    await first.query("commit");
    const stale = await contender.pending;
    await second.query("commit");
    assert.equal(
      capText(stale.rows[0]),
      "state_conflict:-:500000000:-:false:1",
    );

    const roleTwo = await createRole(owner, world);
    const changed = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, roleTwo, 50 * oneDollar, 0),
    );
    assert.equal(capText(changed), "saved:50000000:50000000:-:false:1");
    const waiting = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      switchOffSql,
      off(roleTwo, 0),
    );
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "state_conflict");
    assert.equal((await state(owner, roleTwo)).settings, "true:-:1:-");
  }

  // Two cap changes from one page: the first wins and the second is a conflict, or, when
  // they ask for the same cap, the second finds nothing to change.
  for (const [firstCap, secondCap, expected] of [
    [
      50 * oneDollar,
      60 * oneDollar,
      "state_conflict:50000000:50000000:-:false:1",
    ],
    [50 * oneDollar, 50 * oneDollar, "unchanged:50000000:50000000:-:false:1"],
  ] as const) {
    const roleId = await createRole(owner, world);
    const winner = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, roleId, firstCap, 0),
    );
    assert.equal(capText(winner), "saved:50000000:50000000:-:false:1");
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, roleId, secondCap, 0),
    );
    await first.query("commit");
    const loser = await contender.pending;
    await second.query("commit");
    assert.equal(capText(loser.rows[0]), expected);
    assert.equal((await state(owner, roleId)).settings, "true:-:1:-");
    assert.equal(
      await audits(owner, roleId, "autonomous_sourcing.monthly_cap_changed"),
      "1",
    );
    await disableRole(owner, roleId, world.member);
  }
}

const suggestionSweepSql = `select role_id::text as "roleId"
  from private.raise_autonomous_sourcing_role_brain_suggestions(100, $1::uuid)`;

async function checkRows(owner: Client, roleId: string) {
  const result = await as<{ count: string }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::text as count from app.autonomous_sourcing_role_brain_suggestion_checks where role_id=$1::uuid",
    [roleId],
  );
  return result.rows[0]?.count;
}

/**
 * The cap door against the Role Brain suggestion sweep, which takes the Company, the Role
 * and the Role Brain without waiting. The door first: the sweep skips the Role and
 * records no look at it. The sweep first: the door waits for it and then writes.
 */
async function capAgainstSuggestionSweep(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  {
    const roleId = await createRole(owner, world);
    const held = await holdAs<CapRow>(
      first,
      "provena_web",
      capSql,
      capValues(world, roleId, 50 * oneDollar, 0),
    );
    assert.equal(capText(held), "saved:50000000:50000000:-:false:1");
    const skipped = await as<{ roleId: string }>(
      second,
      "provena_worker",
      suggestionSweepSql,
      [randomUUID()],
    );
    assert.deepEqual(
      skipped.rows.filter((row) => row.roleId === roleId),
      [],
    );
    assert.equal(await checkRows(owner, roleId), "0");
    await first.query("commit");
    await as(second, "provena_worker", suggestionSweepSql, [randomUUID()]);
    assert.equal(await checkRows(owner, roleId), "1");
    await disableRole(owner, roleId, world.member);
  }
  {
    const roleId = await createRole(owner, world);
    await holdAs<{ roleId: string }>(
      first,
      "provena_worker",
      suggestionSweepSql,
      [randomUUID()],
    );
    const contender = await startBlockedAs<CapRow>(
      owner,
      second,
      "provena_web",
      capSql,
      capValues(world, roleId, 50 * oneDollar, 0),
    );
    await first.query("commit");
    const answered = await contender.pending;
    await second.query("commit");
    assert.equal(
      capText(answered.rows[0]),
      "saved:50000000:50000000:-:false:1",
    );
    assert.equal(await checkRows(owner, roleId), "1");
    await disableRole(owner, roleId, world.member);
  }
}

/**
 * A Role in the role_personas mode with a brief of its sources: the Role of createRole,
 * moved to the persona mode, which nothing has written yet.
 */
async function createPersonaRole(
  owner: Client,
  world: World,
): Promise<{ brief: string; roleId: string }> {
  const roleId = await createRole(owner, world);
  const brief = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_settings set persona_mode='role_personas' where role_id='${roleId}';
     insert into app.autonomous_sourcing_briefs(id,role_id,source_kind,role_brain_version_id,company_brain_version_id,client_stage_lock_version,schema_version,brief_json,fingerprint)
       values('${brief}','${roleId}','role_brain',
         (select latest_approved_version_id from app.role_brains where role_id='${roleId}'),
         (select current_version_id from app.company_brains where company_id='${world.company}'),
         (select lock_version from app.client_company_stages where company_id='${world.company}'),
         1,
         pg_catalog.jsonb_build_object('schemaVersion',1,
           'role',pg_catalog.jsonb_build_object('id','${roleId}'::uuid,'companyId','${world.company}'::uuid,'title','Synthetic advance role'),
           'mustHaves',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id','m1','sourceKey','must_have:1','text','Five years running payment systems')),
           'niceToHaves','[]'::jsonb,'antiPatterns','[]'::jsonb,'targetBackgrounds','[]'::jsonb,
           'locationRule','[]'::jsonb,'namedCompanies','[]'::jsonb,
           'seniority',pg_catalog.jsonb_build_object('band','{"levelMax":"senior","levelMin":"mid","yearsMax":10,"yearsMin":3}'::jsonb,'texts','[]'::jsonb),
           'company',pg_catalog.jsonb_build_object('whatTheyDo','[]'::jsonb,'sellsTo','[]'::jsonb,'stageAndFunding','[]'::jsonb,'growth','[]'::jsonb,
             'stage',pg_catalog.jsonb_build_object('latestRound',null,'headcount',50,'fundingTotalUsd',null,'growthBasisPoints',null))),
         pg_catalog.md5('${roleId}')||pg_catalog.md5('${brief}'));`,
  );
  return { brief, roleId };
}

const openPersonaSql = `select outcome, cycle_id::text as "cycleId"
  from private.open_autonomous_sourcing_persona_cycle($1::uuid, $2::uuid, 'switch_on', null, $3::uuid, $4::uuid)`;
const claimPersonaSql = `select outcome, claim_token::text as "claimToken"
  from private.claim_autonomous_sourcing_persona_cycle($1::uuid, true)`;
const claimOldSql = `select outcome, claim_token::text as "claimToken"
  from private.claim_autonomous_sourcing_cycle($1::uuid)`;

type PersonaOpen = Readonly<{ outcome: string; cycleId: string | null }>;
type PersonaClaim = Readonly<{ outcome: string; claimToken: string | null }>;

function openPersonaValues(
  role: { brief: string; roleId: string },
  key: string = randomUUID(),
): readonly unknown[] {
  return [role.roleId, role.brief, key, randomUUID()];
}

/** What a persona Role holds: its cycles and the one event, job run and audit row of each. */
async function personaState(owner: Client, roleId: string) {
  const result = await as<{ cycles: string; settings: string }>(
    owner,
    "provena_migrator",
    `select
       coalesce((select pg_catalog.string_agg(trigger||':'||status||':'||persona_mode, ',' order by cycle_number)
         from app.autonomous_sourcing_cycles where role_id=$1::uuid), '-')
       ||'/'||(select pg_catalog.count(*) from app.outbox_events
         where event_type='provena/autonomous-sourcing-persona-cycle.requested.v1'
           and payload_json->>'roleId'=$1::text)::text
       ||'/'||(select pg_catalog.count(*) from app.job_runs
         where job_type='run-autonomous-sourcing-persona-cycle-v1' and input_json->>'roleId'=$1::text)::text
       ||'/'||(select pg_catalog.count(*) from app.audit_events
         where action='autonomous_sourcing.cycle_requested' and after_json->>'roleId'=$1::text)::text as cycles,
       (select enabled::text from app.autonomous_sourcing_settings where role_id=$1::uuid) as settings`,
    [roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

const noPersonaCycle = "-/0/0/0";
const onePersonaCycle = "switch_on:queued:role_personas/1/1/1";

/**
 * Two opens of one Role: the one that holds the Role opens the round, the other waits on the
 * Role and then finds it open, or replays when it is the same request.
 */
async function personaOpenAgainstPersonaOpen(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const [holder, contender] of [
    [first, second],
    [second, first],
  ] as const) {
    const role = await createPersonaRole(owner, world);
    const key = randomUUID();
    const opened = await holdAs<PersonaOpen>(
      holder,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role, key),
    );
    assert.equal(opened.outcome, "opened");
    assert.ok(opened.cycleId);
    const waiting = await startBlockedAs<PersonaOpen>(
      owner,
      contender,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role),
    );
    await holder.query("commit");
    const refused = await waiting.pending;
    await contender.query("commit");
    assert.equal(refused.rows[0]?.outcome, "cycle_active");
    assert.equal(refused.rows[0]?.cycleId, null);
    assert.equal(
      (await personaState(owner, role.roleId)).cycles,
      onePersonaCycle,
    );

    // The same request again replays the round it opened and writes nothing.
    const replayed = await as<PersonaOpen>(
      contender,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role, key),
    );
    assert.equal(replayed.rows[0]?.outcome, "replayed");
    assert.equal(replayed.rows[0]?.cycleId, opened.cycleId);
    assert.equal(
      (await personaState(owner, role.roleId)).cycles,
      onePersonaCycle,
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/** An open and a switch-off, in both orders. */
async function personaOpenAgainstSwitchOff(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const off = (roleId: string) => [
    world.member.id,
    world.member.auth,
    roleId,
    0,
    randomUUID(),
    randomUUID(),
  ];

  // The switch holds the Role first: the open waits for it and then finds the engine off.
  {
    const role = await createPersonaRole(owner, world);
    const changed = await holdAs<{ outcome: string }>(
      first,
      "provena_web",
      switchOffSql,
      off(role.roleId),
    );
    assert.equal(changed.outcome, "disabled");
    const waiting = await startBlockedAs<PersonaOpen>(
      owner,
      second,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role),
    );
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "not_enabled");
    assert.deepEqual(await personaState(owner, role.roleId), {
      cycles: noPersonaCycle,
      settings: "false",
    });
  }

  // The open holds the Role first: the switch waits, then turns the engine off, and the
  // round's first paid door refuses, so nothing is spent.
  {
    const role = await createPersonaRole(owner, world);
    const opened = await holdAs<PersonaOpen>(
      first,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role),
    );
    assert.equal(opened.outcome, "opened");
    const waiting = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      switchOffSql,
      off(role.roleId),
    );
    await first.query("commit");
    const changed = await waiting.pending;
    await second.query("commit");
    assert.equal(changed.rows[0]?.outcome, "disabled");
    assert.deepEqual(await personaState(owner, role.roleId), {
      cycles: onePersonaCycle,
      settings: "false",
    });

    const claimed = await as<{
      outcome: string;
      claimToken: string;
      lookups: readonly { targetCompanyId: string }[];
    }>(
      owner,
      "provena_worker",
      `select outcome, claim_token::text as "claimToken", pending_lookups_json as lookups
         from private.claim_autonomous_sourcing_persona_cycle($1::uuid, true)`,
      [opened.cycleId],
    );
    assert.equal(claimed.rows[0]?.outcome, "claimed");
    const lookup = claimed.rows[0]?.lookups[0];
    assert.ok(lookup);
    const begun = await as<{ outcome: string }>(
      owner,
      "provena_worker",
      "select outcome from private.begin_autonomous_sourcing_target_lookup($1::uuid, $2::uuid, $3::uuid, null)",
      [opened.cycleId, claimed.rows[0]?.claimToken, lookup.targetCompanyId],
    );
    assert.equal(begun.rows[0]?.outcome, "not_enabled");
    const cost = await as<{ cost: string }>(
      owner,
      "provena_migrator",
      "select cost_micro_usd::text as cost from app.autonomous_sourcing_cycles where id=$1::uuid",
      [opened.cycleId],
    );
    assert.equal(cost.rows[0]?.cost, "0");
  }
}

/** An open and a normal sourcing run starting, in both orders. */
async function personaOpenAgainstSourcingRun(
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

  // The run holds the Role first: the open waits for it and then sees the search active.
  {
    const role = await createPersonaRole(owner, world);
    await first.query("begin");
    await first.query("set local role provena_migrator");
    await first.query(lockRoleSql, [role.roleId]);
    await first.query(startRunSql(role.roleId));
    const waiting = await startBlockedAs<PersonaOpen>(
      owner,
      second,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role),
    );
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "sourcing_search_active");
    assert.equal(
      (await personaState(owner, role.roleId)).cycles,
      noPersonaCycle,
    );
    assert.equal(await runs(role.roleId), "1");
    await disableRole(owner, role.roleId, world.member);
  }

  // The open holds the Role first: the run waits for it and then starts, because the engine
  // never blocks a normal search. The round's own search stage waits for it.
  {
    const role = await createPersonaRole(owner, world);
    const opened = await holdAs<PersonaOpen>(
      first,
      "provena_worker",
      openPersonaSql,
      openPersonaValues(role),
    );
    assert.equal(opened.outcome, "opened");
    const waiting = await startBlockedAs(
      owner,
      second,
      "provena_migrator",
      lockRoleSql,
      [role.roleId],
    );
    await first.query("commit");
    await waiting.pending;
    await second.query(startRunSql(role.roleId));
    await second.query("commit");
    assert.equal(
      (await personaState(owner, role.roleId)).cycles,
      onePersonaCycle,
    );
    assert.equal(await runs(role.roleId), "1");
    await disableRole(owner, role.roleId, world.member);
  }
}

/** A persona cycle, opened by the persona door and not claimed. */
async function openedPersonaCycle(owner: Client, world: World) {
  const role = await createPersonaRole(owner, world);
  const opened = await as<PersonaOpen>(
    owner,
    "provena_worker",
    openPersonaSql,
    openPersonaValues(role),
  );
  assert.equal(opened.rows[0]?.outcome, "opened");
  assert.ok(opened.rows[0]?.cycleId);
  return { cycleId: opened.rows[0].cycleId, role };
}

async function jobRunClaim(owner: Client, cycleId: string) {
  const result = await as<{ claim: string }>(
    owner,
    "provena_migrator",
    `select job_row.status::text||':'||coalesce(job_row.claim_token::text,'-') as claim
       from app.job_runs as job_row
       join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id=job_row.id
      where cycle_row.id=$1::uuid`,
    [cycleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].claim;
}

/**
 * A per-company claim and a persona claim of one persona cycle: whichever holds the cycle's row
 * first, the per-company claim answers not_found and writes nothing, and the persona claim
 * claims the round.
 */
async function oldClaimAgainstPersonaClaim(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The persona claim holds the cycle first: the per-company claim waits on the row, then
  // finds a job run of another type.
  {
    const { cycleId, role } = await openedPersonaCycle(owner, world);
    const held = await holdAs<PersonaClaim>(
      first,
      "provena_worker",
      claimPersonaSql,
      [cycleId],
    );
    assert.equal(held.outcome, "claimed");
    assert.ok(held.claimToken);
    const waiting = await startBlockedAs<PersonaClaim>(
      owner,
      second,
      "provena_worker",
      claimOldSql,
      [cycleId],
    );
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "not_found");
    assert.equal(refused.rows[0]?.claimToken, null);
    assert.equal(
      await jobRunClaim(owner, cycleId),
      `processing:${held.claimToken}`,
    );
    await disableRole(owner, role.roleId, world.member);
  }

  // The per-company claim holds the cycle first: it answers not_found with the row still
  // locked, the persona claim waits and then claims.
  {
    const { cycleId, role } = await openedPersonaCycle(owner, world);
    const refused = await holdAs<PersonaClaim>(
      first,
      "provena_worker",
      claimOldSql,
      [cycleId],
    );
    assert.equal(refused.outcome, "not_found");
    const waiting = await startBlockedAs<PersonaClaim>(
      owner,
      second,
      "provena_worker",
      claimPersonaSql,
      [cycleId],
    );
    await first.query("commit");
    const claimed = await waiting.pending;
    await second.query("commit");
    assert.equal(claimed.rows[0]?.outcome, "claimed");
    assert.equal(
      await jobRunClaim(owner, cycleId),
      `processing:${claimed.rows[0]?.claimToken}`,
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/** Two persona claims of one cycle: the one that holds it claims, the other waits and finds it busy. */
async function twoPersonaClaims(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const [holder, contender] of [
    [first, second],
    [second, first],
  ] as const) {
    const { cycleId, role } = await openedPersonaCycle(owner, world);
    const held = await holdAs<PersonaClaim>(
      holder,
      "provena_worker",
      claimPersonaSql,
      [cycleId],
    );
    assert.equal(held.outcome, "claimed");
    const waiting = await startBlockedAs<PersonaClaim>(
      owner,
      contender,
      "provena_worker",
      claimPersonaSql,
      [cycleId],
    );
    await holder.query("commit");
    const busy = await waiting.pending;
    await contender.query("commit");
    assert.equal(busy.rows[0]?.outcome, "busy");
    assert.equal(busy.rows[0]?.claimToken, null);
    assert.equal(
      await jobRunClaim(owner, cycleId),
      `processing:${held.claimToken}`,
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/**
 * PRO-790: the go-live date of the automatic start, today in UTC, so that every Role the lane
 * creates is one the sweep may start. It is a new policy version through the operator door and is
 * left in place for the races that follow; the lane's state is thrown away by the next reset.
 */
async function ensureGoLive(owner: Client, world: World) {
  const current = await as<{ day: string | null; version: number }>(
    owner,
    "provena_migrator",
    `select version_number as version, autostart_roles_created_from::text as day
       from private.current_autonomous_sourcing_policy()`,
  );
  const today = await as<{ day: string }>(
    owner,
    "provena_migrator",
    "select ((pg_catalog.now() at time zone 'UTC')::date)::text as day",
  );
  const day = today.rows[0]?.day;
  assert.ok(day);
  if (current.rows[0]?.day === day) return;
  const changed = await as<{ outcome: string }>(
    owner,
    "provena_migrator",
    `select outcome from private.set_autonomous_sourcing_policy(
       $1::uuid, $2::integer, $3::jsonb, 'Automatic start lane.')`,
    [
      world.member.id,
      current.rows[0]?.version,
      JSON.stringify({ autostart_roles_created_from: day }),
    ],
  );
  assert.equal(changed.rows[0]?.outcome, "changed");
}

/**
 * A ready Role that has never been started: the Role of createRole with no settings row, which
 * is where the sweep and a Member find a new Role.
 */
async function createNewRole(owner: Client, world: World): Promise<string> {
  const roleId = await createRole(owner, world);
  await script(
    owner,
    "provena_migrator",
    `delete from app.autonomous_sourcing_target_companies where role_id='${roleId}';
     delete from app.autonomous_sourcing_settings where role_id='${roleId}';`,
  );
  return roleId;
}

const enrolSql = `select outcome, start_id::text as "startId", build_id::text as "buildId"
  from private.enrol_autonomous_sourcing_role($1::uuid, $2::uuid)`;
const memberStartSql = `select outcome, start_id::text as "startId", lock_version::text as "lockVersion"
  from private.start_autonomous_sourcing_role_personas($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;
const moveSql = `select outcome, persona_mode as "personaMode", lock_version::text as "lockVersion"
  from private.move_autonomous_sourcing_to_role_personas($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;
const recordSql = `select outcome, status
  from private.record_autonomous_sourcing_role_start_attempt($1::uuid, $2::text, null, null, $3::uuid)`;

type Enrol = Readonly<{
  outcome: string;
  startId: string | null;
  buildId: string | null;
}>;

function enrolValues(roleId: string): readonly unknown[] {
  return [roleId, randomUUID()];
}

function memberStartValues(world: World, roleId: string): readonly unknown[] {
  return [
    world.member.id,
    world.member.auth,
    roleId,
    0,
    randomUUID(),
    randomUUID(),
  ];
}

/**
 * What a Role holds of a start, as exact strings: its settings (mode and switch), the target list
 * builds, the starts with their kind and state, and the audit rows of the start and of its settling.
 */
async function startState(owner: Client, roleId: string) {
  const result = await as<{
    audits: string;
    builds: string;
    settings: string;
    starts: string;
  }>(
    owner,
    "provena_migrator",
    `select
       coalesce((select persona_mode||':'||enabled::text from app.autonomous_sourcing_settings
         where role_id=$1::uuid), '-') as settings,
       (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds
         where role_id=$1::uuid)::text as builds,
       coalesce((select pg_catalog.string_agg(start_kind||':'||status, ',' order by created_at)
         from app.autonomous_sourcing_role_starts where role_id=$1::uuid), '-') as starts,
       (select pg_catalog.count(*) from app.audit_events where action='autonomous_sourcing.started'
         and after_json->>'roleId'=$1::text)::text
       ||'/'||(select pg_catalog.count(*) from app.audit_events where action='autonomous_sourcing.start_settled'
         and after_json->>'roleId'=$1::text)::text as audits`,
    [roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

const notStarted = { audits: "0/0", builds: "0", settings: "-", starts: "-" };
const sweptOnce = {
  audits: "1/0",
  builds: "1",
  settings: "role_personas:true",
  starts: "automatic:pending",
};
const memberStartedOnce = {
  audits: "1/0",
  builds: "1",
  settings: "role_personas:true",
  starts: "member:pending",
};

/**
 * The sweep's start of a Role and a Member's start of it. The sweep never waits: a Role a Member
 * holds answers busy, and once the Member has committed it answers has_settings. A Member who meets
 * the sweep's start waits on the Role and finds the Role switched on. Either way the Role has one
 * settings row, one build and one start.
 */
async function enrolAgainstMemberStart(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await ensureGoLive(owner, world);

  // The Member holds the Role first: the sweep answers busy at once, with the Member's rows still
  // uncommitted, and has_settings after.
  {
    const roleId = await createNewRole(owner, world);
    const started = await holdAs<{ outcome: string; startId: string | null }>(
      first,
      "provena_web",
      memberStartSql,
      memberStartValues(world, roleId),
    );
    assert.equal(started.outcome, "started");
    assert.ok(started.startId);
    const busy = await as<Enrol>(
      second,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(busy.rows[0]?.outcome, "busy");
    assert.equal(busy.rows[0]?.startId, null);
    await first.query("commit");
    const settled = await as<Enrol>(
      second,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(settled.rows[0]?.outcome, "has_settings");
    assert.deepEqual(await startState(owner, roleId), memberStartedOnce);
    await disableRole(owner, roleId, world.member);
  }

  // The sweep holds the Role first: the Member waits on it, then finds the Role switched on.
  {
    const roleId = await createNewRole(owner, world);
    const swept = await holdAs<Enrol>(
      first,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(swept.outcome, "started");
    assert.ok(swept.startId);
    const waiting = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      memberStartSql,
      memberStartValues(world, roleId),
    );
    await first.query("commit");
    const unchanged = await waiting.pending;
    await second.query("commit");
    assert.equal(unchanged.rows[0]?.outcome, "unchanged");
    assert.deepEqual(await startState(owner, roleId), sweptOnce);
    await disableRole(owner, roleId, world.member);
  }
}

/**
 * The sweep's start of a Role and the move to role_personas, which writes a switched-off settings
 * row for a Role with none: whichever holds the Role first, the Role ends with one settings row. The
 * sweep skips a Role the move holds and finds the row after; a move that meets the sweep's start
 * waits and finds the Role already moved and switched on.
 */
async function enrolAgainstMove(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await ensureGoLive(owner, world);
  const moveValues = (roleId: string) => [
    world.member.id,
    world.member.auth,
    roleId,
    0,
    randomUUID(),
    randomUUID(),
  ];

  // The move holds the Role first: the sweep answers busy at once, then has_settings, and starts
  // nothing for a Role a Member moved and left switched off.
  {
    const roleId = await createNewRole(owner, world);
    const moved = await holdAs<{ outcome: string }>(
      first,
      "provena_web",
      moveSql,
      moveValues(roleId),
    );
    assert.equal(moved.outcome, "moved");
    const busy = await as<Enrol>(
      second,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(busy.rows[0]?.outcome, "busy");
    await first.query("commit");
    const settled = await as<Enrol>(
      second,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(settled.rows[0]?.outcome, "has_settings");
    assert.deepEqual(await startState(owner, roleId), {
      ...notStarted,
      settings: "role_personas:false",
    });
    await disableRole(owner, roleId, world.member);
  }

  // The sweep holds the Role first: the move waits, then finds the Role already in role_personas.
  {
    const roleId = await createNewRole(owner, world);
    const swept = await holdAs<Enrol>(
      first,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(swept.outcome, "started");
    const waiting = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      moveSql,
      moveValues(roleId),
    );
    await first.query("commit");
    const refused = await waiting.pending;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "unchanged");
    assert.deepEqual(await startState(owner, roleId), sweptOnce);
    await disableRole(owner, roleId, world.member);
  }
}

/**
 * Two records of one start's first round: the one that holds the start row settles it, the other
 * waits on the row and finds it settled. The start has one attempt and one settlement audit row.
 */
async function twoStartRecords(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await ensureGoLive(owner, world);
  for (const [holder, contender] of [
    [first, second],
    [second, first],
  ] as const) {
    const roleId = await createNewRole(owner, world);
    const swept = await as<Enrol>(
      owner,
      "provena_worker",
      enrolSql,
      enrolValues(roleId),
    );
    assert.equal(swept.rows[0]?.outcome, "started");
    const startId = swept.rows[0]?.startId;
    assert.ok(startId);
    const settled = await holdAs<{ outcome: string; status: string }>(
      holder,
      "provena_worker",
      recordSql,
      [startId, "cycle_active", randomUUID()],
    );
    assert.equal(settled.outcome, "recorded");
    assert.equal(settled.status, "superseded");
    const waiting = await startBlockedAs<{ outcome: string; status: string }>(
      owner,
      contender,
      "provena_worker",
      recordSql,
      [startId, "no_target_companies", randomUUID()],
    );
    await holder.query("commit");
    const late = await waiting.pending;
    await contender.query("commit");
    assert.equal(late.rows[0]?.outcome, "already_settled");
    assert.equal(late.rows[0]?.status, "superseded");
    const row = await as<{ attempts: string; outcome: string | null }>(
      owner,
      "provena_migrator",
      `select attempt_count::text as attempts, last_outcome as outcome
         from app.autonomous_sourcing_role_starts where id=$1::uuid`,
      [startId],
    );
    assert.deepEqual(row.rows[0], { attempts: "1", outcome: "cycle_active" });
    assert.deepEqual(await startState(owner, roleId), {
      audits: "1/1",
      builds: "1",
      settings: "role_personas:true",
      starts: "automatic:superseded",
    });
    await disableRole(owner, roleId, world.member);
  }
}

// ---------------------------------------------------------------------------
// PRO-800: the next round rules
// ---------------------------------------------------------------------------

const memberPauseSql = `select outcome, lock_version::text as "lockVersion", was_replayed as "wasReplayed"
  from private.pause_autonomous_sourcing_by_member($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;
const resumeV2Sql = `select outcome, lifted, lock_version::text as "lockVersion", was_replayed as "wasReplayed"
  from private.resume_autonomous_sourcing_v2($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;
const extraRoundSql = `select outcome, lock_version::text as "lockVersion", was_replayed as "wasReplayed"
  from private.request_autonomous_sourcing_extra_round($1::uuid, $2::uuid, $3::uuid, $4::int8, $5::uuid, $6::uuid)`;
const weeklyTargetSql = `select outcome
  from private.update_role_weekly_approval_target($1::uuid, $2::uuid, $3::uuid, $4::int2, $5::int2, $6::uuid)`;
const personaVisitSql = `select outcome, state, hold, start_trigger as "startTrigger"
  from private.advance_autonomous_sourcing_persona_role($1::uuid, $2::uuid)`;
const nextRoundSql = `select outcome, cycle_id::text as "cycleId"
  from private.open_autonomous_sourcing_next_persona_cycle($1::uuid, $2::uuid, 'threshold', $3::uuid, $4::uuid)`;
const approveSql = `select outcome
  from private.approve_autonomous_sourcing_result($1::uuid, $2::uuid, $3::uuid, $4::uuid, null, '{}'::text[], null, 4200, $5::uuid, $6::uuid)`;

type MemberDoor = Readonly<{
  outcome: string;
  lockVersion: string;
  wasReplayed: boolean;
}>;
type PersonaVisit = Readonly<{
  outcome: string;
  state: string | null;
  hold: string | null;
  startTrigger: string | null;
}>;
type NextRound = Readonly<{ outcome: string; cycleId: string | null }>;

function memberValues(
  world: World,
  roleId: string,
  lock: string,
  key: string = randomUUID(),
): readonly unknown[] {
  return [world.member.id, world.member.auth, roleId, lock, key, randomUUID()];
}

async function settingsLock(owner: Client, roleId: string): Promise<string> {
  const result = await as<{ lock: string }>(
    owner,
    "provena_migrator",
    "select lock_version::text as lock from app.autonomous_sourcing_settings where role_id=$1::uuid",
    [roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].lock;
}

/** A persona Role whose newest round has ended and was decided enough, so it is ready for the next. */
async function createReadyPersonaRole(owner: Client, world: World) {
  const role = await createPersonaRole(owner, world);
  const opened = await as<PersonaOpen>(
    owner,
    "provena_worker",
    openPersonaSql,
    openPersonaValues(role),
  );
  assert.equal(opened.rows[0]?.outcome, "opened");
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_cycles set status='completed', completed_at=pg_catalog.now(),
       reject_sample_drawn_at=pg_catalog.now()
     where role_id='${role.roleId}';`,
  );
  return role;
}

/** A per-company Role whose newest cycle has ended and was decided enough. */
async function createReadyPerCompanyRole(owner: Client, world: World) {
  const roleId = await createRole(owner, world);
  const job = randomUUID();
  const cycle = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,completed_at)
       values('${job}','fixture-cycle-job','bulk','autonomous_sourcing_cycle','${cycle}','succeeded',1,'${job}','{}'::jsonb,'${randomUUID()}',pg_catalog.now());
     insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,role_brain_version_id,job_run_id,completed_at,reject_sample_drawn_at)
       select '${cycle}','${roleId}',1,'completed','manual',
         (select id from app.autonomous_sourcing_policy_versions order by version_number desc limit 1),
         latest_approved_version_id,'${job}',pg_catalog.now(),pg_catalog.now()
       from app.role_brains where role_id='${roleId}';`,
  );
  return roleId;
}

/**
 * A Member's approval of one result of the Role's newest round, by the review door, so the Role
 * has one approval this week: a result of a company, a persona and a search, judged and queued.
 */
async function approveOneResult(owner: Client, world: World, roleId: string) {
  const ids = Array.from({ length: 8 }, () => randomUUID());
  const [target, version, search, person, snapshot, result, batch, judgement] =
    ids as [string, string, string, string, string, string, string, string];
  await script(
    owner,
    "provena_migrator",
    `insert into app.autonomous_sourcing_target_companies(id,role_id,provider_company_id,name,domain,source_group,rank,status)
       values('${target}','${roleId}','exa-ap-${target}','Approval Pay','ap-${target}.example.test','recommended',90,'queued');
     insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       select '${version}','${roleId}','${target}',1,'human_edit',1,
         pg_catalog.jsonb_build_object('schemaVersion',1,
           'company',pg_catalog.jsonb_build_object('targetCompanyId','${target}'::uuid,'providerCompanyId','exa-ap-${target}'),
           'employment','current','titles',pg_catalog.jsonb_build_array('Staff Engineer'),
           'locations',pg_catalog.jsonb_build_array('London'),
           'experienceYears',pg_catalog.jsonb_build_object('min',5,'max',12),
           'minTenureMonths',12,'education',null,'sourceGroup','recommended',
           'rationale','Senior engineers who run payment systems at scale.'),
         'Senior engineers who run payment systems at scale.','${world.member.id}',latest_approved_version_id
       from app.role_brains where role_id='${roleId}';
     insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
       select '${search}','${roleId}',(select id from app.autonomous_sourcing_cycles where role_id='${roleId}' order by cycle_number desc limit 1),'${target}','${version}';
     insert into app.people(id,full_name) values('${person}','Lane Quillfeather');
     insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
       values('${snapshot}','${person}',5,'Lane Quillfeather',
         pg_catalog.jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),'lane-${snapshot}',pg_catalog.now());
     insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status)
       select '${result}','${roleId}','${person}','${snapshot}',cycle_id,'${search}','${target}','awaiting_judgement'
       from app.autonomous_sourcing_searches where id='${search}';
     insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
       select '${batch}','${roleId}',cycle_id,0,'persisted',array['${result}'::uuid],1,pg_catalog.now()
       from app.autonomous_sourcing_searches where id='${search}';
     insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_level,seniority_fit)
       select '${judgement}','${roleId}','${result}',search.cycle_id,'${batch}',1,'judged','maybe','maybe',
         pg_catalog.jsonb_build_array(
           pg_catalog.jsonb_build_object('stableKey','must_have:1','modelReading','met','reading','met','evidence','Led card payment systems.'),
           pg_catalog.jsonb_build_object('stableKey','must_have:2','modelReading','cant_tell','reading','cant_tell','evidence',null)),
         '[]'::jsonb,'The profile fits the role as the Role Brain describes it.',
         (select id from app.ai_prompt_versions where capability='autonomous_sourcing_judgement'),
         brain.latest_approved_version_id,'${snapshot}',1,'senior','within'
       from app.autonomous_sourcing_searches as search
       cross join app.role_brains as brain
       where search.id='${search}' and brain.role_id='${roleId}';
     update app.autonomous_sourcing_results set status='queued' where id='${result}';`,
  );
  const approved = await as<{ outcome: string }>(
    owner,
    "provena_web",
    approveSql,
    [
      world.member.id,
      world.member.auth,
      roleId,
      result,
      randomUUID(),
      randomUUID(),
    ],
  );
  assert.equal(approved.rows[0]?.outcome, "approved");
}

/** A persona Role the weekly target holds: one approval this week against a target of one. */
async function createHeldPersonaRole(owner: Client, world: World) {
  const role = await createReadyPersonaRole(owner, world);
  await script(
    owner,
    "provena_migrator",
    `update app.roles set weekly_approval_target=1 where id='${role.roleId}';`,
  );
  await approveOneResult(owner, world, role.roleId);
  return role;
}

async function personaVisitOf(
  connection: Client,
  roleId: string,
): Promise<PersonaVisit> {
  const result = await as<PersonaVisit>(
    connection,
    "provena_worker",
    personaVisitSql,
    [roleId, randomUUID()],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

const visitText = (visited: PersonaVisit) =>
  `${visited.outcome}:${visited.state ?? "-"}:${visited.hold ?? "-"}:${visited.startTrigger ?? "-"}`;

/** What a Role holds of the next round rules, as one string: the pause, its cycles and the events. */
async function nextRoundState(owner: Client, roleId: string) {
  const result = await as<{ held: string }>(
    owner,
    "provena_migrator",
    `select
       (select (member_paused_at is not null)::text||':'||(extra_round_week_start is not null)::text
         from app.autonomous_sourcing_settings where role_id=$1::uuid)
       ||'/'||(select pg_catalog.count(*) from app.autonomous_sourcing_cycles where role_id=$1::uuid)::text
       ||'/'||coalesce((select status from app.autonomous_sourcing_cycles where role_id=$1::uuid order by cycle_number desc limit 1), '-')
       ||'/'||(select pg_catalog.count(*) from app.outbox_events
         where event_type='provena/autonomous-sourcing-persona-advance.requested.v1' and aggregate_id=$1::uuid)::text
       ||'/'||(select pg_catalog.count(*) from app.audit_events
         where action in ('autonomous_sourcing.member_paused','autonomous_sourcing.member_resumed','autonomous_sourcing.extra_round_requested')
           and resource_id=$1::uuid)::text as held`,
    [roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].held;
}

/**
 * A Member's pause and the persona round's next-round door, in both orders. A pause that commits
 * first is seen by the door, which answers held and opens nothing. A door that holds the Role first
 * opens its round and the pause waits for it, then pauses: the round keeps running.
 */
async function pauseAgainstNextPersonaCycle(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The pause holds the Role first.
  {
    const role = await createReadyPersonaRole(owner, world);
    const lock = await settingsLock(owner, role.roleId);
    const paused = await holdAs<MemberDoor>(
      first,
      "provena_web",
      memberPauseSql,
      memberValues(world, role.roleId, lock),
    );
    assert.equal(paused.outcome, "paused");
    const waiting = await startBlockedAs<NextRound>(
      owner,
      second,
      "provena_worker",
      nextRoundSql,
      [role.roleId, role.brief, randomUUID(), randomUUID()],
    );
    await first.query("commit");
    const late = await waiting.pending;
    await second.query("commit");
    assert.equal(late.rows[0]?.outcome, "held");
    assert.equal(late.rows[0]?.cycleId, null);
    assert.equal(
      await nextRoundState(owner, role.roleId),
      "true:false/1/completed/0/1",
    );
    await disableRole(owner, role.roleId, world.member);
  }
  // The door holds the Role first.
  {
    const role = await createReadyPersonaRole(owner, world);
    const lock = await settingsLock(owner, role.roleId);
    const opened = await holdAs<NextRound>(
      first,
      "provena_worker",
      nextRoundSql,
      [role.roleId, role.brief, randomUUID(), randomUUID()],
    );
    assert.equal(opened.outcome, "opened");
    assert.ok(opened.cycleId);
    const waiting = await startBlockedAs<MemberDoor>(
      owner,
      second,
      "provena_web",
      memberPauseSql,
      memberValues(world, role.roleId, lock),
    );
    await first.query("commit");
    const late = await waiting.pending;
    await second.query("commit");
    // The settings row was locked by the door, so the lock version the Member read still holds.
    assert.equal(late.rows[0]?.outcome, "paused");
    assert.equal(
      await nextRoundState(owner, role.roleId),
      "true:false/2/queued/0/1",
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/**
 * A Member's pause and the per-company visit, in both orders. The visit skips a Role the pause
 * holds and answers busy. After the pause commits the visit finds the cycle gate refusing and opens
 * nothing. A visit that opened a cycle first makes the pause wait, and the cycle runs on.
 */
async function pauseAgainstPerCompanyVisit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The pause holds the Role first.
  {
    const roleId = await createReadyPerCompanyRole(owner, world);
    const lock = await settingsLock(owner, roleId);
    const paused = await holdAs<MemberDoor>(
      first,
      "provena_web",
      memberPauseSql,
      memberValues(world, roleId, lock),
    );
    assert.equal(paused.outcome, "paused");
    assert.equal((await visit(second, roleId)).outcome, "busy");
    await first.query("commit");
    assert.equal((await visit(second, roleId)).outcome, "waiting");
    assert.equal(await cycleCount(owner, roleId), "1");
    await disableRole(owner, roleId, world.member);
  }
  // The visit holds the Role first.
  {
    const roleId = await createReadyPerCompanyRole(owner, world);
    const lock = await settingsLock(owner, roleId);
    const started = await holdAs<Visit>(
      first,
      "provena_worker",
      visitSql,
      visitValues(roleId),
    );
    assert.equal(started.outcome, "started");
    const waiting = await startBlockedAs<MemberDoor>(
      owner,
      second,
      "provena_web",
      memberPauseSql,
      memberValues(world, roleId, lock),
    );
    await first.query("commit");
    const late = await waiting.pending;
    await second.query("commit");
    assert.equal(late.rows[0]?.outcome, "paused");
    assert.equal(await cycleCount(owner, roleId), "2");
    await disableRole(owner, roleId, world.member);
  }
}

/**
 * A Member's extra round and the persona visit, in both orders. A grant that holds the Role makes
 * the visit answer busy, and the visit after it finds the Role ready. A visit that holds the Role
 * first answers held, then the grant waits, lands, and the next visit finds the Role ready.
 */
async function extraRoundAgainstPersonaVisit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The grant holds the Role first.
  {
    const role = await createHeldPersonaRole(owner, world);
    assert.equal(
      visitText(await personaVisitOf(second, role.roleId)),
      "held:starting:weekly_target_met:threshold",
    );
    const lock = await settingsLock(owner, role.roleId);
    const granted = await holdAs<MemberDoor>(
      first,
      "provena_web",
      extraRoundSql,
      memberValues(world, role.roleId, lock),
    );
    assert.equal(granted.outcome, "requested");
    assert.equal((await personaVisitOf(second, role.roleId)).outcome, "busy");
    await first.query("commit");
    assert.equal(
      visitText(await personaVisitOf(second, role.roleId)),
      "ready:starting:-:threshold",
    );
    assert.equal(
      await nextRoundState(owner, role.roleId),
      "false:true/1/completed/1/1",
    );
    await disableRole(owner, role.roleId, world.member);
  }
  // The visit holds the Role first.
  {
    const role = await createHeldPersonaRole(owner, world);
    const lock = await settingsLock(owner, role.roleId);
    const visited = await holdAs<PersonaVisit>(
      first,
      "provena_worker",
      personaVisitSql,
      [role.roleId, randomUUID()],
    );
    assert.equal(
      visitText(visited),
      "held:starting:weekly_target_met:threshold",
    );
    const waiting = await startBlockedAs<MemberDoor>(
      owner,
      second,
      "provena_web",
      extraRoundSql,
      memberValues(world, role.roleId, lock),
    );
    await first.query("commit");
    const late = await waiting.pending;
    await second.query("commit");
    assert.equal(late.rows[0]?.outcome, "requested");
    assert.equal(
      visitText(await personaVisitOf(second, role.roleId)),
      "ready:starting:-:threshold",
    );
    assert.equal(
      await nextRoundState(owner, role.roleId),
      "false:true/1/completed/1/1",
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/**
 * A change of the weekly target and the persona visit, in both orders. The change takes the Role
 * and the visit that meets it answers busy; a visit that holds the Role makes the change wait. Either
 * way the next visit reads the new target: raised past the approvals it finds the Role ready.
 */
async function targetAgainstPersonaVisit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The change holds the Role first.
  {
    const role = await createHeldPersonaRole(owner, world);
    const changed = await holdAs<{ outcome: string }>(
      first,
      "provena_web",
      weeklyTargetSql,
      [world.member.id, world.member.auth, role.roleId, 1, 2, randomUUID()],
    );
    assert.equal(changed.outcome, "updated");
    assert.equal((await personaVisitOf(second, role.roleId)).outcome, "busy");
    await first.query("commit");
    assert.equal(
      visitText(await personaVisitOf(second, role.roleId)),
      "ready:starting:-:threshold",
    );
    await disableRole(owner, role.roleId, world.member);
  }
  // The visit holds the Role first.
  {
    const role = await createHeldPersonaRole(owner, world);
    const visited = await holdAs<PersonaVisit>(
      first,
      "provena_worker",
      personaVisitSql,
      [role.roleId, randomUUID()],
    );
    assert.equal(
      visitText(visited),
      "held:starting:weekly_target_met:threshold",
    );
    const waiting = await startBlockedAs<{ outcome: string }>(
      owner,
      second,
      "provena_web",
      weeklyTargetSql,
      [world.member.id, world.member.auth, role.roleId, 1, 2, randomUUID()],
    );
    await first.query("commit");
    const late = await waiting.pending;
    await second.query("commit");
    assert.equal(late.rows[0]?.outcome, "updated");
    assert.equal(
      visitText(await personaVisitOf(second, role.roleId)),
      "ready:starting:-:threshold",
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/**
 * Two Resumes of one key for a Member's pause, in both orders: the one that holds the Role lifts the
 * pause, the other waits and replays what it lifted. There is one audit row of the lift, one event
 * for the persona Role, and no pause left.
 */
async function twoResumesOfOneKey(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const [holder, contender] of [
    [first, second],
    [second, first],
  ] as const) {
    const role = await createReadyPersonaRole(owner, world);
    await script(
      owner,
      "provena_migrator",
      `update app.autonomous_sourcing_settings set member_paused_at=pg_catalog.now(),
         member_paused_by_member_id='${world.member.id}', lock_version=lock_version+1
       where role_id='${role.roleId}';`,
    );
    const lock = await settingsLock(owner, role.roleId);
    const values = memberValues(world, role.roleId, lock);
    const lifted = await holdAs<{ outcome: string; lifted: string | null }>(
      holder,
      "provena_web",
      resumeV2Sql,
      values,
    );
    assert.equal(lifted.outcome, "resumed");
    assert.equal(lifted.lifted, "member_paused");
    const waiting = await startBlockedAs<{
      outcome: string;
      lifted: string | null;
      wasReplayed: boolean;
    }>(owner, contender, "provena_web", resumeV2Sql, values);
    await holder.query("commit");
    const late = await waiting.pending;
    await contender.query("commit");
    assert.equal(late.rows[0]?.outcome, "replayed");
    assert.equal(late.rows[0]?.lifted, "member_paused");
    assert.equal(late.rows[0]?.wasReplayed, true);
    assert.equal(
      await nextRoundState(owner, role.roleId),
      "false:false/1/completed/1/1",
    );
    await disableRole(owner, role.roleId, world.member);
  }
}

/** Every race the lane runs, in order. The test pins the names so none is dropped silently. */
const races = [
  ["twoVisits", twoVisits],
  ["visitAgainstRunNow", visitAgainstRunNow],
  ["visitAgainstSwitchOff", visitAgainstSwitchOff],
  ["visitAgainstSourcingRun", visitAgainstSourcingRun],
  ["visitAgainstResume", visitAgainstResume],
  ["capAgainstVisit", capAgainstVisit],
  ["capAgainstPaidCalls", capAgainstPaidCalls],
  ["capAgainstMemberCommands", capAgainstMemberCommands],
  ["capAgainstSuggestionSweep", capAgainstSuggestionSweep],
  ["personaOpenAgainstPersonaOpen", personaOpenAgainstPersonaOpen],
  ["personaOpenAgainstSwitchOff", personaOpenAgainstSwitchOff],
  ["personaOpenAgainstSourcingRun", personaOpenAgainstSourcingRun],
  ["oldClaimAgainstPersonaClaim", oldClaimAgainstPersonaClaim],
  ["twoPersonaClaims", twoPersonaClaims],
  ["enrolAgainstMemberStart", enrolAgainstMemberStart],
  ["enrolAgainstMove", enrolAgainstMove],
  ["twoStartRecords", twoStartRecords],
  ["pauseAgainstNextPersonaCycle", pauseAgainstNextPersonaCycle],
  ["pauseAgainstPerCompanyVisit", pauseAgainstPerCompanyVisit],
  ["extraRoundAgainstPersonaVisit", extraRoundAgainstPersonaVisit],
  ["targetAgainstPersonaVisit", targetAgainstPersonaVisit],
  ["twoResumesOfOneKey", twoResumesOfOneKey],
] as const;

export const autonomousSourcingAdvanceConcurrencyRaces = Object.freeze(
  races.map(([name]) => name),
);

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
    for (const [, race] of races) {
      await race(owner, first, second, world);
    }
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
