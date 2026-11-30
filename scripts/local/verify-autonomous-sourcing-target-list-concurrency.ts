import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { marketNewsTaskDropReasons } from "@provena/domain";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, the races of editing a target company and of the
 * Role exclusion list: two Members editing one company from the same page, a
 * removal and a worker marking the company's search dispatched in either order, a
 * removal and the search stage planning its searches, a pin against the persona
 * plan that drops a company the Members keep rejecting, an exclusion against the same
 * worker doors and the lookup, and two Members excluding one name. It also proves
 * the races of a Member adding a company: two Members adding one name, a removal
 * against the check's begin door, and the check's begin door against a second claim of
 * the same job. It proves the races of a target list build: two Refresh requests for
 * one Role, a switch-on against the end of a running build, a Member's removal
 * against the merge, and a dead-letter against the record of a lookup. It proves the
 * races of the market tables: a company two Roles confirm at once, two merges that list
 * the same companies in opposite order, a dormant company two Roles confirm at once, the
 * dormancy pass against a confirmation, two reservations that pass the daily cap
 * together, and a reservation against a settle of the same day. It proves the races of
 * the headcount backfill: two confirmations with one key, two keys while one request is
 * active, two admissions of one company from the same claim and from a stale and a fresh
 * claim, an admission against the dormancy pass in both orders, and an admission against
 * a reservation of another purpose at the edge of the day's cap, in both orders. It proves
 * the races of the daily Exa snapshots: two daily doors at once, two lookups whose prices pass
 * the day's cap together, a late answer against the claim that interrupts its lookup, the
 * daily door against an answer for a swept company, a lookup's begin against the dormancy
 * pass, and a lookup's begin against a backfill admission at the edge of the cap, each in both
 * orders where order matters. It proves the races of the market signals: two applies of one
 * evaluation read at once, an apply against the dormancy pass, and an apply against the record
 * of an Exa answer for the same company, each in both orders and each without a deadlock. It
 * proves the races of the market news research: two daily doors at once, two answers that
 * keep the same event, an answer against a signals apply and against the dormancy pass, and a
 * lookup that confirms a company against a Role's confirmation of the same Exa id. It proves
 * the races of the market group: the claim that adds a market company against a build merge of
 * the same Exa id, against a build merge that lists several of the same companies in the opposite
 * order (both hold the Role row, so the second waits for the first and neither is ended by a
 * deadlock), and against a Member's removal of the company it added, in both orders and
 * each proven by who the second waits for; and, because the claim reads the market rows and
 * signals without a lock, that it waits for nobody and nobody for it, with no deadlock, against
 * the signals apply, the record of an Exa snapshot, the dormancy pass and the record of a news
 * answer, against the dispatch of a search of the company whose queue-first stamp an apply arms,
 * and against another Role's claim of the same company. It proves the races of a Member's listing day:
 * the Member door against the signals apply, the tracking pass, the record of an Exa answer and the
 * record of a news answer that lists the same company, each in both orders and each without a deadlock,
 * and two Members who read the same lock version. It proves the races of an operator's change to the
 * autonomous sourcing settings: two sets with the same expected version, in both orders and with the
 * same values (the second waits on the policy's advisory lock and answers a version conflict or
 * unchanged), a set against an update of the actor's Member row in both orders, and a cycle that
 * opens against a set (nobody waits, and the cycle pins exactly the version it read). It proves the
 * races of direct and peer company tracking: two records of one new company, a Member's record against
 * a Role's record of the same Exa id in both orders, two peer requests at a daily limit of one, two
 * companies that claim one domain (the second skips the busy identifier and waits for nobody), and a
 * Member's record against the dormancy pass in both orders, and a peer request that names two
 * companies against the dormancy pass (its conflict row is written, never skipped). It proves the races
 * of market refresh runs: a manual request against the scheduled open and two Members' requests (one
 * advisory lock, so exactly one run is active either way), a manual run's snapshot queue against the
 * daily door in both orders (every company in scope has one job a day), and a run past its deadline
 * settled by its function while another Member's request closes it, in both orders.
 * Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingTargetListConcurrencyArguments(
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
    application_name: `provena_target_list_concurrency_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

/** The market scenarios also prove who the contender waits for. */
async function blockedBy(owner: Client, pid: number, holder: number) {
  await blocked(owner, pid);
  const state = await owner.query<{ holds: boolean }>(
    "select pg_blocking_pids($1::integer) @> array[$2::integer] as holds",
    [pid, holder],
  );
  assert.equal(state.rows[0]?.holds, true);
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

type Role =
  | "provena_migrator"
  | "provena_release_operator"
  | "provena_web"
  | "provena_worker";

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

type Person = Readonly<{ auth: string; member: string }>;
type World = Readonly<{ company: string; first: Person; second: Person }>;

async function createWorld(owner: Client): Promise<World> {
  const people = [0, 1].map(() => ({
    auth: randomUUID(),
    member: randomUUID(),
  }));
  const company = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  for (const person of people) {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      person.auth,
    ]);
  }
  await owner.query("set local role provena_migrator");
  for (const person of people) {
    await owner.query(
      "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
      [person.member, person.auth, `target-list-${person.member}@example.test`],
    );
  }
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic target list company',$2,'UTC',$3::uuid)",
    [company, `target-list-${company}`, people[0]!.member],
  );
  await owner.query(
    "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
    [brain, company],
  );
  await owner.query(
    `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
     values($1::uuid,$2::uuid,1,'human_edit',1,'target-list-fixture','{}'::jsonb,$3::uuid)`,
    [version, brain, people[0]!.member],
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
  return { company, first: people[0]!, second: people[1]! };
}

type Cycle = Readonly<{
  cycleId: string;
  claimToken: string;
  roleId: string;
  targets: readonly string[];
}>;

/**
 * A Role with two target companies and a cycle the way production leaves one
 * after its persona stage: requested through the door, its target list built, and
 * a ready persona for each company. With stage "lookups" the cycle stays at its
 * target stage instead: the claim is still held and both companies wait for
 * their lookup.
 */
async function createCycle(
  owner: Client,
  world: World,
  label: string,
  stage: "personas" | "lookups" | "plan" = "personas",
): Promise<Cycle> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,$3,'active','UTC',pg_catalog.now(),$4::uuid)`,
    [roleId, world.company, `Target list race ${label}`, world.first.member],
  );
  await owner.query(
    "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
    [brain, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,'{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb)`,
    [version, brain, `target-list-${label}`, world.first.member],
  );
  await owner.query(
    `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
     values($1::uuid,'target-1','target_company','Synthetic One',0,'human_authored',$2::uuid),
           ($1::uuid,'target-2','target_company','Synthetic Two',1,'human_authored',$2::uuid)`,
    [version, world.first.member],
  );
  await owner.query(
    "update app.role_brains set current_version_id=$1::uuid,latest_approved_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
     values($1::uuid,true,$2::uuid,pg_catalog.now())`,
    [roleId, world.first.member],
  );
  await owner.query("commit");

  const requested = await as<{ outcome: string; cycle_id: string }>(
    owner,
    "provena_web",
    "select outcome, cycle_id from private.request_autonomous_sourcing_cycle($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)",
    [world.first.member, world.first.auth, roleId, randomUUID(), randomUUID()],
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
  const claimToken = claimed.rows[0]?.claim_token;
  assert.ok(claimToken);
  if (stage === "lookups") {
    const listed = await as<{ id: string }>(
      owner,
      "provena_migrator",
      "select id from app.autonomous_sourcing_target_companies where role_id=$1::uuid order by rank",
      [roleId],
    );
    return {
      claimToken,
      cycleId,
      roleId,
      targets: listed.rows.map((row) => row.id),
    };
  }
  await as(
    owner,
    "provena_worker",
    "select outcome from private.release_autonomous_sourcing_cycle($1::uuid,$2::uuid)",
    [cycleId, claimToken],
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
  if (stage === "plan") {
    // The persona stage has not claimed the cycle: its companies are queued and
    // nothing is planned yet.
    const queued = await owner.query<{ id: string }>(
      "select id from app.autonomous_sourcing_target_companies where role_id=$1::uuid order by rank",
      [roleId],
    );
    await owner.query("commit");
    return {
      claimToken,
      cycleId,
      roleId,
      targets: queued.rows.map((row) => row.id),
    };
  }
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
        world.first.member,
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
  return {
    claimToken,
    cycleId,
    roleId,
    targets: targets.rows.map((row) => row.id),
  };
}

type Stage = Readonly<{
  claimToken: string;
  searches: ReadonlyMap<string, string>;
}>;

/** The search stage claim: plans a search for each ready company. */
async function claimStage(owner: Client, cycle: Cycle): Promise<Stage> {
  const claimed = await as<{
    outcome: string;
    claim_token: string;
    pending_json: readonly { searchId: string; targetCompanyId: string }[];
  }>(
    owner,
    "provena_worker",
    "select outcome, claim_token, pending_json from private.claim_autonomous_sourcing_search_stage($1::uuid)",
    [cycle.cycleId],
  );
  const row = claimed.rows[0];
  assert.equal(row?.outcome, "claimed");
  assert.ok(row?.claim_token);
  return {
    claimToken: row.claim_token,
    searches: new Map(
      row.pending_json.map((entry) => [entry.targetCompanyId, entry.searchId]),
    ),
  };
}

const pinSql =
  "select outcome, pinned, removed, lock_version::integer as lock from private.set_autonomous_sourcing_target_pin($1::uuid,$2::uuid,$3::uuid,$4::uuid,true,$5::bigint,$6::uuid,$7::uuid)";
const removeSql =
  "select outcome, pinned, removed, lock_version::integer as lock, cancelled_search_count as cancelled from private.remove_autonomous_sourcing_target($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::uuid,$7::uuid)";
const markSql =
  "select outcome from private.mark_autonomous_sourcing_search_dispatched($1::uuid,$2::uuid,$3::uuid,'Staff Engineer currently at Synthetic One',50)";

function editArguments(
  person: Person,
  cycle: Cycle,
  target: string,
  lock: number,
) {
  return [
    person.member,
    person.auth,
    cycle.roleId,
    target,
    lock,
    randomUUID(),
    randomUUID(),
  ];
}

const addExclusionSql =
  "select outcome, exclusion_id, cancelled_search_count as cancelled from private.add_autonomous_sourcing_exclusion($1::uuid,$2::uuid,$3::uuid,null,$4::text,null,null,$5::uuid,$6::uuid)";
const beginLookupSql =
  "select outcome, lookup_id from private.begin_autonomous_sourcing_target_lookup($1::uuid,$2::uuid,$3::uuid,null)";

function addArguments(
  person: Person,
  cycle: Readonly<{ roleId: string }>,
  name: string,
) {
  return [
    person.member,
    person.auth,
    cycle.roleId,
    name,
    randomUUID(),
    randomUUID(),
  ];
}

async function targetState(owner: Client, targetId: string) {
  const state = await as<{
    pinned: boolean;
    removed: boolean;
    lock: number;
  }>(
    owner,
    "provena_migrator",
    "select pinned, excluded as removed, lock_version::integer as lock from app.autonomous_sourcing_target_companies where id=$1::uuid",
    [targetId],
  );
  return state.rows[0];
}

async function searchState(owner: Client, searchId: string) {
  const state = await as<{ status: string; reason: string | null }>(
    owner,
    "provena_migrator",
    "select status, failure_reason as reason from app.autonomous_sourcing_searches where id=$1::uuid",
    [searchId],
  );
  return state.rows[0];
}

async function backendPid(connection: Client) {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

/**
 * Two Members edit one company from the same page. The first holds its pin open;
 * the second waits behind it, then is told the list changed and overwrites nothing.
 */
async function twoMembers(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "members");
  const target = cycle.targets[0]!;
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const pinned = await first.query(
    pinSql,
    editArguments(world.first, cycle, target, 0),
  );
  assert.equal(pinned.rows[0]?.outcome, "pinned");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query(
    removeSql,
    editArguments(world.second, cycle, target, 0),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "state_conflict");
  assert.deepEqual(await targetState(owner, target), {
    lock: 1,
    pinned: true,
    removed: false,
  });

  // Asking for the state the first Member already made is not a conflict.
  const same = await as<{ outcome: string }>(
    owner,
    "provena_web",
    pinSql,
    editArguments(world.second, cycle, target, 0),
  );
  assert.equal(same.rows[0]?.outcome, "unchanged");
}

/** The worker has marked the search dispatched; the removal waits, then leaves it. */
async function dispatchFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "dispatch-first");
  const stage = await claimStage(owner, cycle);
  const target = cycle.targets[0]!;
  const search = stage.searches.get(target);
  assert.ok(search);
  const firstPid = await backendPid(first);

  await second.query("begin");
  await second.query("set local role provena_worker");
  const dispatched = await second.query(markSql, [
    cycle.cycleId,
    stage.claimToken,
    search,
  ]);
  assert.equal(dispatched.rows[0]?.outcome, "dispatched");

  await first.query("begin");
  await first.query("set local role provena_web");
  const waiting = first.query(
    removeSql,
    editArguments(world.first, cycle, target, 0),
  );
  try {
    await blocked(owner, firstPid);
    await second.query("commit");
  } catch (error) {
    await second.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const removed = await waiting;
  await first.query("commit");
  assert.deepEqual(
    [removed.rows[0]?.outcome, removed.rows[0]?.cancelled],
    ["removed", 0],
  );
  assert.deepEqual(await searchState(owner, search), {
    reason: null,
    status: "dispatched",
  });
}

/** The removal holds the company; the worker's dispatch waits, then finds it settled. */
async function removeFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "remove-first");
  const stage = await claimStage(owner, cycle);
  const target = cycle.targets[0]!;
  const search = stage.searches.get(target);
  assert.ok(search);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const removed = await first.query(
    removeSql,
    editArguments(world.first, cycle, target, 0),
  );
  assert.deepEqual(
    [removed.rows[0]?.outcome, removed.rows[0]?.cancelled],
    ["removed", 1],
  );

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(markSql, [
    cycle.cycleId,
    stage.claimToken,
    search,
  ]);
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const marked = await waiting;
  await second.query("commit");
  assert.equal(marked.rows[0]?.outcome, "already_settled");
  assert.deepEqual(await searchState(owner, search), {
    reason: "target_removed",
    status: "not_sent",
  });
}

/** The removal holds the cycle; the search stage waits, then plans no search for it. */
async function planningRace(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "planning");
  const target = cycle.targets[0]!;
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const removed = await first.query(
    removeSql,
    editArguments(world.first, cycle, target, 0),
  );
  assert.deepEqual(
    [removed.rows[0]?.outcome, removed.rows[0]?.cancelled],
    ["removed", 0],
  );

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{
    outcome: string;
    pending_json: readonly { targetCompanyId: string }[];
  }>(
    "select outcome, pending_json from private.claim_autonomous_sourcing_search_stage($1::uuid)",
    [cycle.cycleId],
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const claimed = await waiting;
  await second.query("commit");
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  assert.deepEqual(
    claimed.rows[0]?.pending_json.map((entry) => entry.targetCompanyId),
    [cycle.targets[1]],
  );
  const planned = await as<{ planned: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as planned from app.autonomous_sourcing_searches where target_company_id=$1::uuid",
    [target],
  );
  assert.equal(planned.rows[0]?.planned, 0);
}

/**
 * The Members have rejected ten people of the first company and approved none, so
 * the persona plan drops it unless a Member pinned it first. The rejections are what
 * the review doors would have stored: a person, a profile, a judged result and a
 * rejecting decision each.
 */
async function seedRejections(
  owner: Client,
  world: World,
  cycle: Cycle,
  target: string,
) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const company = await owner.query<{ provider: string }>(
    "select provider_company_id as provider from app.autonomous_sourcing_target_companies where id=$1::uuid",
    [target],
  );
  const persona = randomUUID();
  await owner.query(
    `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
     select $1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
       pg_catalog.jsonb_build_object('schemaVersion',1,
         'company',pg_catalog.jsonb_build_object('targetCompanyId',$3::uuid,'providerCompanyId',$4::text),
         'employment','current','titles',pg_catalog.jsonb_build_array('Staff Engineer'),
         'locations','[]'::jsonb,'experienceYears',pg_catalog.jsonb_build_object('min',0,'max',null),
         'minTenureMonths',0,'education',null,'sourceGroup','mentioned','rationale','Synthetic persona.'),
       'Synthetic persona.',$5::uuid,brain_row.latest_approved_version_id
     from app.role_brains as brain_row where brain_row.role_id=$2::uuid`,
    [
      persona,
      cycle.roleId,
      target,
      company.rows[0]?.provider,
      world.first.member,
    ],
  );
  const search = randomUUID();
  await owner.query(
    `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
     values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
    [search, cycle.roleId, cycle.cycleId, target, persona],
  );
  for (let index = 0; index < 10; index += 1) {
    const person = randomUUID();
    const snapshot = randomUUID();
    const result = randomUUID();
    const batch = randomUUID();
    await owner.query(
      "insert into app.people(id,full_name) values($1::uuid,$2)",
      [person, `Synthetic Rejected ${person}`],
    );
    await owner.query(
      `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
       values($1::uuid,$2::uuid,5,$3,pg_catalog.jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),$4,pg_catalog.now())`,
      [snapshot, person, `Synthetic Rejected ${person}`, `pin-plan-${person}`],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'queued')`,
      [result, cycle.roleId, person, snapshot, cycle.cycleId, search, target],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
       select $1::uuid,$2::uuid,$3::uuid,coalesce(max(batch_row.batch_index),-1)+1,'persisted',array[$4::uuid],1,pg_catalog.now()
       from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id=$3::uuid`,
      [batch, cycle.roleId, cycle.cycleId, result],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_judgements(role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit)
       select $1::uuid,$2::uuid,$3::uuid,$4::uuid,1,'judged','strong','strong',
         pg_catalog.jsonb_build_array(
           pg_catalog.jsonb_build_object('stableKey','must_have:1','modelReading','met','reading','met','evidence','Led card payment systems.')),
         '[]'::jsonb,'The profile fits the role.',prompt_row.id,brain_row.latest_approved_version_id,$5::uuid,1,'unknown'
       from app.ai_prompt_versions as prompt_row, app.role_brains as brain_row
       where prompt_row.capability='autonomous_sourcing_judgement' and brain_row.role_id=$1::uuid`,
      [cycle.roleId, result, cycle.cycleId, batch, snapshot],
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set judgement_prompt_version_id=(select id from app.ai_prompt_versions
            where capability='autonomous_sourcing_judgement' and version_number=1)
        where id=$1::uuid and judgement_prompt_version_id is null`,
      [cycle.cycleId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_review_decisions(role_id,result_id,person_id,cycle_id,decision,quick_picks,judge_verdict,decided_by_member_id,judgement_id)
       select $1::uuid,$2::uuid,$3::uuid,$4::uuid,'rejected',array['wrong_level'],'strong',$5::uuid,judgement_row.id
       from app.autonomous_sourcing_judgements as judgement_row where judgement_row.result_id=$2::uuid`,
      [cycle.roleId, result, person, cycle.cycleId, world.first.member],
    );
  }
  await owner.query("commit");
}

async function statusOf(owner: Client, targetId: string) {
  const state = await as<{ status: string; reason: string | null }>(
    owner,
    "provena_migrator",
    "select status, status_reason as reason from app.autonomous_sourcing_target_companies where id=$1::uuid",
    [targetId],
  );
  return state.rows[0];
}

const personaClaimSql =
  "select outcome from private.claim_autonomous_sourcing_persona_stage($1::uuid)";

/**
 * A pin and the persona plan both take the Role's open cycle first, so one of them
 * decides before the other reads the company. The plan holds the cycle: the pin waits,
 * then finds the company dropped and a stale lock version, and answers state_conflict,
 * leaving the company dropped. The pin holds the cycle: the plan waits, then finds the
 * company pinned and does not drop it, so it is planned.
 */
async function pinDuringPlanning(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const planned = await createCycle(owner, world, "pin-plan-drop", "plan");
  const dropped = planned.targets[0]!;
  await seedRejections(owner, world, planned, dropped);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const claimed = await first.query<{ outcome: string }>(personaClaimSql, [
    planned.cycleId,
  ]);
  assert.equal(claimed.rows[0]?.outcome, "claimed");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query(
    pinSql,
    editArguments(world.second, planned, dropped, 0),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "state_conflict");
  assert.deepEqual(await statusOf(owner, dropped), {
    reason: "low_approval",
    status: "dropped",
  });
  assert.deepEqual(await targetState(owner, dropped), {
    lock: 1,
    pinned: false,
    removed: false,
  });
  const dropAudit = await as<{ rows: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as rows from app.audit_events where action='autonomous_sourcing.target_dropped' and resource_id=$1::uuid",
    [dropped],
  );
  assert.equal(dropAudit.rows[0]?.rows, 1);

  const pinnedFirst = await createCycle(owner, world, "pin-plan-keep", "plan");
  const kept = pinnedFirst.targets[0]!;
  await seedRejections(owner, world, pinnedFirst, kept);
  const claimPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const pinned = await first.query(
    pinSql,
    editArguments(world.first, pinnedFirst, kept, 0),
  );
  assert.equal(pinned.rows[0]?.outcome, "pinned");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const planning = second.query<{ outcome: string }>(personaClaimSql, [
    pinnedFirst.cycleId,
  ]);
  try {
    await blocked(owner, claimPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await planning.catch(() => undefined);
    throw error;
  }
  const claim = await planning;
  await second.query("commit");
  assert.equal(claim.rows[0]?.outcome, "claimed");
  assert.deepEqual(await statusOf(owner, kept), {
    reason: null,
    status: "queued",
  });
  assert.deepEqual(await targetState(owner, kept), {
    lock: 1,
    pinned: true,
    removed: false,
  });
  const keptPlanned = await as<{ planned: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as planned from app.autonomous_sourcing_cycle_personas where cycle_id=$1::uuid and target_company_id=$2::uuid and status='ready' and persona_reused",
    [pinnedFirst.cycleId, kept],
  );
  assert.equal(keptPlanned.rows[0]?.planned, 1);
  const keptAudit = await as<{ rows: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as rows from app.audit_events where action='autonomous_sourcing.target_dropped' and resource_id=$1::uuid",
    [kept],
  );
  assert.equal(keptAudit.rows[0]?.rows, 0);
}

/**
 * The worker marks the company's search dispatched and holds it open; the Member's
 * exclusion waits behind the cycle, then leaves the search as it was, because a
 * dispatched search has been paid for.
 */
async function excludeAfterDispatch(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "exclude-after-dispatch");
  const stage = await claimStage(owner, cycle);
  const target = cycle.targets[0]!;
  const search = stage.searches.get(target);
  assert.ok(search);
  const firstPid = await backendPid(first);

  await second.query("begin");
  await second.query("set local role provena_worker");
  const dispatched = await second.query(markSql, [
    cycle.cycleId,
    stage.claimToken,
    search,
  ]);
  assert.equal(dispatched.rows[0]?.outcome, "dispatched");

  await first.query("begin");
  await first.query("set local role provena_web");
  const waiting = first.query(
    addExclusionSql,
    addArguments(world.first, cycle, "Synthetic One"),
  );
  try {
    await blocked(owner, firstPid);
    await second.query("commit");
  } catch (error) {
    await second.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const excluded = await waiting;
  await first.query("commit");
  assert.deepEqual(
    [excluded.rows[0]?.outcome, excluded.rows[0]?.cancelled],
    ["excluded", 0],
  );
  assert.deepEqual(await searchState(owner, search), {
    reason: null,
    status: "dispatched",
  });
}

/**
 * The Member's exclusion holds the cycle and settles the planned search; the
 * worker's dispatch waits behind it, then finds the search settled.
 */
async function excludeFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "exclude-first");
  const stage = await claimStage(owner, cycle);
  const target = cycle.targets[0]!;
  const search = stage.searches.get(target);
  assert.ok(search);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const excluded = await first.query(
    addExclusionSql,
    addArguments(world.first, cycle, "Synthetic One"),
  );
  assert.deepEqual(
    [excluded.rows[0]?.outcome, excluded.rows[0]?.cancelled],
    ["excluded", 1],
  );

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(markSql, [
    cycle.cycleId,
    stage.claimToken,
    search,
  ]);
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const marked = await waiting;
  await second.query("commit");
  assert.equal(marked.rows[0]?.outcome, "already_settled");
  assert.deepEqual(await searchState(owner, search), {
    reason: "company_excluded",
    status: "not_sent",
  });
}

/** The exclusion holds the cycle; the search stage waits, then plans no search for it. */
async function excludeBeforePlanning(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "exclude-planning");
  const target = cycle.targets[0]!;
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const excluded = await first.query(
    addExclusionSql,
    addArguments(world.first, cycle, "Synthetic One"),
  );
  assert.deepEqual(
    [excluded.rows[0]?.outcome, excluded.rows[0]?.cancelled],
    ["excluded", 0],
  );

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{
    outcome: string;
    pending_json: readonly { targetCompanyId: string }[];
  }>(
    "select outcome, pending_json from private.claim_autonomous_sourcing_search_stage($1::uuid)",
    [cycle.cycleId],
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const claimed = await waiting;
  await second.query("commit");
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  assert.deepEqual(
    claimed.rows[0]?.pending_json.map((entry) => entry.targetCompanyId),
    [cycle.targets[1]],
  );
  const planned = await as<{ planned: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as planned from app.autonomous_sourcing_searches where target_company_id=$1::uuid",
    [target],
  );
  assert.equal(planned.rows[0]?.planned, 0);
}

/**
 * The exclusion holds the cycle while the worker is about to begin the company's
 * lookup, which is the first thing paid for: the lookup waits, then is refused, and
 * no lookup row is written.
 */
async function excludeBeforeLookup(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "exclude-lookup", "lookups");
  const target = cycle.targets[0]!;
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const excluded = await first.query(
    addExclusionSql,
    addArguments(world.first, cycle, "Synthetic One"),
  );
  assert.equal(excluded.rows[0]?.outcome, "excluded");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string; lookup_id: string | null }>(
    beginLookupSql,
    [cycle.cycleId, cycle.claimToken, target],
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const begun = await waiting;
  await second.query("commit");
  assert.equal(begun.rows[0]?.outcome, "not_found");
  assert.equal(begun.rows[0]?.lookup_id, null);
  const lookups = await as<{ lookups: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as lookups from app.autonomous_sourcing_company_lookups where target_company_id=$1::uuid",
    [target],
  );
  assert.equal(lookups.rows[0]?.lookups, 0);

  // A company no exclusion covers is still admitted for its lookup.
  const other = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    beginLookupSql,
    [cycle.cycleId, cycle.claimToken, cycle.targets[1]],
  );
  assert.equal(other.rows[0]?.outcome, "admitted");
}

/**
 * Two Members exclude the same name from the same page: the second waits behind the
 * first, then is told the name is already excluded, and one exclusion exists.
 */
async function twoExclusions(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "two-exclusions");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const excluded = await first.query(
    addExclusionSql,
    addArguments(world.first, cycle, "Partner Holdings"),
  );
  assert.equal(excluded.rows[0]?.outcome, "excluded");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query(
    addExclusionSql,
    addArguments(world.second, cycle, "partner holdings"),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const repeated = await waiting;
  await second.query("commit");
  assert.equal(repeated.rows[0]?.outcome, "already_excluded");
  assert.equal(repeated.rows[0]?.exclusion_id, excluded.rows[0]?.exclusion_id);
  const rows = await as<{ rows: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as rows from app.autonomous_sourcing_exclusions where role_id=$1::uuid and lifted_at is null",
    [cycle.roleId],
  );
  assert.equal(rows.rows[0]?.rows, 1);
}

const addCompanySql =
  "select outcome, target_company_id, job_run_id, existing_target_company_id from private.add_autonomous_sourcing_target_company($1::uuid,$2::uuid,$3::uuid,$4::text,null,$5::uuid,$6::uuid)";
const claimConfirmationSql =
  "select outcome, claim_token from private.claim_autonomous_sourcing_target_confirmation($1::uuid)";
const beginConfirmationSql =
  "select outcome, lookup_id from private.begin_autonomous_sourcing_target_confirmation($1::uuid,$2::uuid,null)";

/** A Member adds a company through the door and the worker claims its check. */
async function addCompany(
  owner: Client,
  person: Person,
  cycle: Readonly<{ roleId: string }>,
  name: string,
) {
  const added = await as<{
    outcome: string;
    target_company_id: string;
    job_run_id: string;
  }>(owner, "provena_web", addCompanySql, addArguments(person, cycle, name));
  assert.equal(added.rows[0]?.outcome, "requested");
  const claimed = await as<{ outcome: string; claim_token: string }>(
    owner,
    "provena_worker",
    claimConfirmationSql,
    [added.rows[0]?.job_run_id],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  return {
    claimToken: claimed.rows[0]!.claim_token,
    jobRunId: added.rows[0]!.job_run_id,
    targetId: added.rows[0]!.target_company_id,
  };
}

/**
 * Two Members add the same name from the same page. The Role lock serializes them:
 * the second waits behind the first, then is told the company is already listed and
 * names the first's company, and one Member company exists.
 */
async function twoAdds(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "two-adds");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const added = await first.query(
    addCompanySql,
    addArguments(world.first, cycle, "Partner Analytics"),
  );
  assert.equal(added.rows[0]?.outcome, "requested");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query(
    addCompanySql,
    addArguments(world.second, cycle, "partner analytics"),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const repeated = await waiting;
  await second.query("commit");
  assert.equal(repeated.rows[0]?.outcome, "already_listed");
  assert.equal(
    repeated.rows[0]?.existing_target_company_id,
    added.rows[0]?.target_company_id,
  );
  const rows = await as<{ rows: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as rows from app.autonomous_sourcing_target_companies where role_id=$1::uuid and source_group='member'",
    [cycle.roleId],
  );
  assert.equal(rows.rows[0]?.rows, 1);
}

/**
 * A Member removes the company while the worker is about to begin its check's
 * lookup, the first thing paid for: the begin waits behind the removal, then is
 * refused, and no lookup row is written.
 */
async function removeBeforeConfirmation(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(
    owner,
    world,
    "remove-confirmation",
    "lookups",
  );
  const company = await addCompany(
    owner,
    world.first,
    cycle,
    "Removed Analytics",
  );
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const removed = await first.query(
    removeSql,
    editArguments(world.first, cycle, company.targetId, 0),
  );
  assert.equal(removed.rows[0]?.outcome, "removed");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string; lookup_id: string | null }>(
    beginConfirmationSql,
    [company.jobRunId, company.claimToken],
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const begun = await waiting;
  await second.query("commit");
  assert.equal(begun.rows[0]?.outcome, "target_removed");
  assert.equal(begun.rows[0]?.lookup_id, null);
  const lookups = await as<{ lookups: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as lookups from app.autonomous_sourcing_company_lookups where target_company_id=$1::uuid",
    [company.targetId],
  );
  assert.equal(lookups.rows[0]?.lookups, 0);
}

/**
 * The begin door holds the job run while it writes the lookup that fences the paid
 * call; a second claim of the same job waits behind it, then finds the lease live
 * and is told it is busy, so one job never has two workers.
 */
async function claimDuringBegin(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const cycle = await createCycle(owner, world, "claim-begin", "lookups");
  const company = await addCompany(
    owner,
    world.first,
    cycle,
    "Fenced Analytics",
  );
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const begun = await first.query(beginConfirmationSql, [
    company.jobRunId,
    company.claimToken,
  ]);
  assert.equal(begun.rows[0]?.outcome, "admitted");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string; claim_token: string | null }>(
    claimConfirmationSql,
    [company.jobRunId],
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const claimed = await waiting;
  await second.query("commit");
  assert.equal(claimed.rows[0]?.outcome, "busy");
  assert.equal(claimed.rows[0]?.claim_token, null);
  const lookups = await as<{ lookups: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as lookups from app.autonomous_sourcing_company_lookups where target_company_id=$1::uuid",
    [company.targetId],
  );
  assert.equal(lookups.rows[0]?.lookups, 1);
}

type BuildRole = Readonly<{ roleId: string; version: string }>;

/**
 * A Role with an approved Role Brain naming one company, and the engine switched
 * on, written directly. No build, cycle or list exists for it yet.
 */
async function createBuildRole(
  owner: Client,
  world: World,
  label: string,
  enabled = true,
): Promise<BuildRole> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,$3,'active','UTC',pg_catalog.now(),$4::uuid)`,
    [roleId, world.company, `Target list build ${label}`, world.first.member],
  );
  await owner.query(
    "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
    [brain, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,'{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb)`,
    [version, brain, `build-${label}`, world.first.member],
  );
  await owner.query(
    `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
     values($1::uuid,'target-1','target_company','Synthetic One',0,'human_authored',$2::uuid)`,
    [version, world.first.member],
  );
  await owner.query(
    "update app.role_brains set current_version_id=$1::uuid,latest_approved_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  if (enabled) {
    await owner.query(
      `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
       values($1::uuid,true,$2::uuid,pg_catalog.now())`,
      [roleId, world.first.member],
    );
  }
  await owner.query("commit");
  return { roleId, version };
}

const requestBuildSql =
  "select outcome, build_id from private.request_autonomous_sourcing_target_list_build($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)";
const setSwitchSql =
  "select outcome from private.set_autonomous_sourcing($1::uuid,$2::uuid,$3::uuid,$4::boolean,$5::bigint,$6::uuid,$7::uuid)";
const claimBuildSql =
  "select outcome, claim_token from private.claim_autonomous_sourcing_target_list_build($1::uuid)";
const completeBuildSql =
  "select outcome, cycle_start_outcome from private.complete_autonomous_sourcing_target_list_build($1::uuid,$2::uuid)";
const deadLetterBuildSql =
  "select outcome from private.dead_letter_autonomous_sourcing_target_list_build($1::uuid)";
const recordLookupSql =
  "select outcome from private.record_autonomous_sourcing_target_lookup($1::uuid,'resolved','exa-lane-resolved','Lane Company',null,7000,false,null)";

function buildArguments(person: Person, roleId: string) {
  return [person.member, person.auth, roleId, randomUUID(), randomUUID()];
}

/**
 * A running build the way production leaves one after its research: asked for
 * through the door, claimed, and moved to confirming with a settled AI run that
 * answered. The prompt row is never touched, so the local database keeps the
 * state it was seeded in. The claim is still held.
 */
async function createConfirmingBuild(
  owner: Client,
  world: World,
  role: BuildRole,
  label: string,
) {
  const requested = await as<{ outcome: string; build_id: string }>(
    owner,
    "provena_web",
    requestBuildSql,
    buildArguments(world.first, role.roleId),
  );
  assert.equal(requested.rows[0]?.outcome, "requested");
  const buildId = requested.rows[0]?.build_id;
  assert.ok(buildId);
  const claimed = await as<{ outcome: string; claim_token: string }>(
    owner,
    "provena_worker",
    claimBuildSql,
    [buildId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const aiRunId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json,started_at,completed_at)
     values($1::uuid,'autonomous_sourcing_target_companies','a8000000-0000-4000-8000-000000000001','openai','gpt-6-sol','succeeded',$2,'{}'::jsonb,pg_catalog.now(),pg_catalog.now())`,
    [aiRunId, `lane-${label}-${buildId}`],
  );
  await owner.query(
    `update app.autonomous_sourcing_target_list_builds
        set status='confirming', ai_run_id=$2::uuid,
            prompt_version_id='a8000000-0000-4000-8000-000000000001'
      where id=$1::uuid`,
    [buildId, aiRunId],
  );
  await owner.query("commit");
  return { aiRunId, buildId, claimToken: claimed.rows[0]!.claim_token };
}

/**
 * Two Members press Refresh for one Role at the same moment. The first holds the
 * Role while it writes its build; the second waits behind it, then is told that
 * build is running, and the Role has one build, one job run and one event.
 */
async function twoRefreshes(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const role = await createBuildRole(owner, world, "two-refreshes");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const requested = await first.query(
    requestBuildSql,
    buildArguments(world.first, role.roleId),
  );
  assert.equal(requested.rows[0]?.outcome, "requested");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query(
    requestBuildSql,
    buildArguments(world.second, role.roleId),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const running = await waiting;
  await second.query("commit");
  assert.equal(running.rows[0]?.outcome, "running");
  assert.equal(running.rows[0]?.build_id, requested.rows[0]?.build_id);
  const written = await as<{ builds: number; events: number }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds where role_id=$1::uuid)::integer as builds,
            (select pg_catalog.count(*) from app.outbox_events where event_type='provena/autonomous-sourcing-target-list.build.requested.v1' and payload_json ->> 'roleId'=$1::text)::integer as events`,
    [role.roleId],
  );
  assert.deepEqual(written.rows[0], { builds: 1, events: 1 });
}

/**
 * A Member switches the engine on while the Role's running build is about to end.
 * The switch holds the Role and tells the running build to open the first cycle;
 * the build's completion waits behind it, then reads that and opens exactly one
 * cycle.
 */
async function switchOnBeforeCompletion(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const role = await createBuildRole(owner, world, "switch-completion");
  const build = await createConfirmingBuild(owner, world, role, "switch");
  const off = await as<{ outcome: string }>(
    owner,
    "provena_web",
    setSwitchSql,
    [
      world.first.member,
      world.first.auth,
      role.roleId,
      false,
      0,
      randomUUID(),
      randomUUID(),
    ],
  );
  assert.equal(off.rows[0]?.outcome, "disabled");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const on = await first.query(setSwitchSql, [
    world.first.member,
    world.first.auth,
    role.roleId,
    true,
    1,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(on.rows[0]?.outcome, "enabled");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(completeBuildSql, [
    build.buildId,
    build.claimToken,
  ]);
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const completed = await waiting;
  await second.query("commit");
  assert.equal(completed.rows[0]?.outcome, "completed");
  assert.equal(completed.rows[0]?.cycle_start_outcome, "opened");
  const cycles = await as<{ cycles: number; trigger: string }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as cycles, pg_catalog.min(trigger) as trigger from app.autonomous_sourcing_cycles where role_id=$1::uuid",
    [role.roleId],
  );
  assert.deepEqual(cycles.rows[0], { cycles: 1, trigger: "switch_on" });
}

/**
 * A Member removes a company a build is about to merge a confirmed proposal into.
 * The merge waits behind the removal, then leaves the company removed: it adds no
 * source, writes no flag, and drops the proposal as target_removed.
 */
async function removeBeforeMerge(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const role = await createBuildRole(owner, world, "remove-merge");
  const build = await createConfirmingBuild(owner, world, role, "merge");
  const targetId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,provider_company_id,name,source_group,status)
     values($1::uuid,$2::uuid,'exa','exa-lane-holder','Lane Holder','recommended','queued')`,
    [targetId, role.roleId],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_target_proposals(role_id,build_id,kind,ordinal,name,reason,confirmation_status,provider_company_id,canonical_name)
     values($1::uuid,$2::uuid,'recommended',1,'Lane Holder','Holds the id.','confirmed','exa-lane-holder','Lane Holder')`,
    [role.roleId, build.buildId],
  );
  await owner.query("commit");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const removed = await first.query(removeSql, [
    world.first.member,
    world.first.auth,
    role.roleId,
    targetId,
    0,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(removed.rows[0]?.outcome, "removed");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(completeBuildSql, [
    build.buildId,
    build.claimToken,
  ]);
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const completed = await waiting;
  await second.query("commit");
  assert.equal(completed.rows[0]?.outcome, "completed");
  const state = await as<{
    lock: number;
    pinned: boolean;
    proposal: string;
    removed: boolean;
    sources: number;
  }>(
    owner,
    "provena_migrator",
    `select target_row.lock_version::integer as lock, target_row.pinned, target_row.excluded as removed,
            (select proposal_row.drop_code from app.autonomous_sourcing_target_proposals as proposal_row where proposal_row.build_id=$2::uuid) as proposal,
            (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources as source_row where source_row.target_company_id=target_row.id)::integer as sources
       from app.autonomous_sourcing_target_companies as target_row where target_row.id=$1::uuid`,
    [targetId, build.buildId],
  );
  assert.deepEqual(state.rows[0], {
    lock: 1,
    pinned: false,
    proposal: "target_removed",
    removed: true,
    sources: 0,
  });
}

/**
 * A build's retries are exhausted while a worker is about to record the answer of
 * a lookup that crashed with it. The dead-letter holds the build and settles the
 * dispatching lookup as interrupted; the record waits behind it, then finds the
 * lookup settled and changes nothing, so one of them settled it and the proposal
 * has a single lookup row.
 */
async function deadLetterBeforeRecord(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const role = await createBuildRole(owner, world, "dead-letter-record");
  const build = await createConfirmingBuild(owner, world, role, "record");
  const proposalId = randomUUID();
  const lookupId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.autonomous_sourcing_target_proposals(id,role_id,build_id,kind,ordinal,name,reason,confirmation_status)
     values($1::uuid,$2::uuid,$3::uuid,'recommended',1,'Lane Company','Pending.','pending')`,
    [proposalId, role.roleId, build.buildId],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_company_lookups(id,role_id,proposal_id,query_text,status)
     values($1::uuid,$2::uuid,$3::uuid,'Lane Company','dispatching')`,
    [lookupId, role.roleId, proposalId],
  );
  await owner.query(
    "update app.job_runs set lease_expires_at=pg_catalog.transaction_timestamp() - interval '1 second' where id=(select job_run_id from app.autonomous_sourcing_target_list_builds where id=$1::uuid)",
    [build.buildId],
  );
  await owner.query("commit");
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const deadLettered = await first.query(deadLetterBuildSql, [build.buildId]);
  assert.equal(deadLettered.rows[0]?.outcome, "dead_lettered");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(recordLookupSql, [lookupId]);
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const recorded = await waiting;
  await second.query("commit");
  assert.equal(recorded.rows[0]?.outcome, "unchanged");
  const state = await as<{
    build: string;
    lookup: string;
    lookups: number;
    proposal: string;
  }>(
    owner,
    "provena_migrator",
    `select (select build_row.status || ':' || build_row.error_code from app.autonomous_sourcing_target_list_builds as build_row where build_row.id=$1::uuid) as build,
            (select lookup_row.status from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.id=$2::uuid) as lookup,
            (select pg_catalog.count(*) from app.autonomous_sourcing_company_lookups as lookup_row where lookup_row.proposal_id=$3::uuid)::integer as lookups,
            (select proposal_row.confirmation_status || ':' || proposal_row.drop_code from app.autonomous_sourcing_target_proposals as proposal_row where proposal_row.id=$3::uuid) as proposal`,
    [build.buildId, lookupId, proposalId],
  );
  assert.deepEqual(state.rows[0], {
    build: "failed:workflow_retries_exhausted",
    lookup: "interrupted",
    lookups: 1,
    proposal: "uncertain:lookup_interrupted",
  });
}

const recordConfirmedSql =
  "select outcome from private.record_autonomous_sourcing_target_lookup($1::uuid,'resolved',$2::text,$3::text,null,7000,false,null)";
const settleConfirmationSql =
  "select outcome from private.settle_autonomous_sourcing_target_confirmation($1::uuid,$2::uuid,$3::uuid,'resolved',$4::text,$5::text,null,7000,false,null,'confirmed',false)";
const reserveSql =
  "select outcome, reserved_micro_usd::integer as reserved, remaining_micro_usd::integer as remaining, was_replayed as replayed from private.reserve_market_refresh_spend($1::text,'exa_company_lookup',null)";
const settleSpendSql =
  "select outcome from private.settle_market_refresh_spend($1::uuid,'settled',$2::bigint,true)";
const marketToday =
  "pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))";

function marketId(label: string) {
  return `exa-lane-${label}-${randomUUID().slice(0, 8)}`;
}

/** A company of a Role waiting for its Exa lookup, with the lookup in flight. */
async function pendingLookup(
  owner: Client,
  world: World,
  roleId: string,
  name: string,
) {
  const targetId = randomUUID();
  const lookupId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,name,source_group,added_by_member_id)
     values($1::uuid,$2::uuid,'exa',$3,'member',$4::uuid)`,
    [targetId, roleId, name, world.first.member],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_company_lookups(id,role_id,target_company_id,query_text)
     values($1::uuid,$2::uuid,$3::uuid,'Lane market probe')`,
    [lookupId, roleId, targetId],
  );
  await owner.query("commit");
  return { lookupId, targetId };
}

async function marketRow(owner: Client, exa: string) {
  const state = await as<{
    lock: number;
    name: string;
    quiet: string | null;
    reason: string;
    rows: number;
    status: string;
  }>(
    owner,
    "provena_migrator",
    `select tracking_status as status, quiet_since::text as quiet, entry_reason as reason,
            lock_version::integer as lock, name,
            (select pg_catalog.count(*) from app.market_companies where exa_company_id=$1)::integer as rows
       from app.market_companies where exa_company_id=$1`,
    [exa],
  );
  return state.rows[0];
}

async function targetStatus(owner: Client, targetId: string) {
  const state = await as<{ status: string }>(
    owner,
    "provena_migrator",
    "select status from app.autonomous_sourcing_target_companies where id=$1::uuid",
    [targetId],
  );
  return state.rows[0]?.status;
}

/**
 * A record door for one Role holds its transaction open after it tracked a company, and
 * another Role's Member confirmation of the same company settles behind it. The second
 * waits for the first's insert of the market row, not for any lock of its own Role, then
 * finds the row and writes nothing: one row, the first Role's name, and both doors
 * answer.
 */
async function twoRolesConfirmOneCompany(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const exa = marketId("shared");
  const firstRole = await createBuildRole(owner, world, "market-shared-a");
  const secondRole = await createBuildRole(owner, world, "market-shared-b");
  const lookup = await pendingLookup(
    owner,
    world,
    firstRole.roleId,
    "Lane Shared",
  );
  const added = await addCompany(
    owner,
    world.first,
    secondRole,
    "Lane Shared B",
  );
  const begun = await as<{ outcome: string; lookup_id: string }>(
    owner,
    "provena_worker",
    beginConfirmationSql,
    [added.jobRunId, added.claimToken],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const recorded = await first.query(recordConfirmedSql, [
    lookup.lookupId,
    exa,
    "Lane Shared",
  ]);
  assert.equal(recorded.rows[0]?.outcome, "recorded");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(settleConfirmationSql, [
    added.jobRunId,
    added.claimToken,
    begun.rows[0]?.lookup_id,
    exa,
    "Lane Shared B",
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const settled = await waiting;
  await second.query("commit");
  assert.equal(settled.rows[0]?.outcome, "settled");
  assert.deepEqual(await marketRow(owner, exa), {
    lock: 0,
    name: "Lane Shared",
    quiet: null,
    reason: "role_target",
    rows: 1,
    status: "tracked",
  });
  assert.equal(await targetStatus(owner, lookup.targetId), "queued");
  assert.equal(await targetStatus(owner, added.targetId), "queued");
}

/**
 * Two builds for different Roles merge the same two companies, listed in opposite
 * order. The first holds its transaction open after its merge tracked both companies;
 * the second waits for the first of them in ascending Exa id order, never for the
 * second, so the two cannot wait on each other. Both commit, with no deadlock, and each
 * company has one row.
 */
async function oppositeOrderMerges(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const low = marketId("a");
  const high = marketId("b");
  assert.ok(low < high, "the ids sort in the order the merges list them");
  const builds = [] as {
    buildId: string;
    claimToken: string;
    roleId: string;
  }[];
  for (const [label, companies] of [
    ["first", [low, high]],
    ["second", [high, low]],
  ] as const) {
    const role = await createBuildRole(owner, world, `market-merge-${label}`);
    const build = await createConfirmingBuild(
      owner,
      world,
      role,
      `market-${label}`,
    );
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    for (const [index, exa] of companies.entries()) {
      await owner.query(
        `insert into app.autonomous_sourcing_target_proposals(role_id,build_id,kind,ordinal,name,reason,confirmation_status,provider_company_id,canonical_name)
         values($1::uuid,$2::uuid,'recommended',$3::integer,$4,'Lane merge.','confirmed',$5,$4)`,
        [
          role.roleId,
          build.buildId,
          index + 1,
          `Lane ${label} ${index + 1}`,
          exa,
        ],
      );
    }
    await owner.query("commit");
    builds.push({ ...build, roleId: role.roleId });
  }
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const completed = await first.query(completeBuildSql, [
    builds[0]!.buildId,
    builds[0]!.claimToken,
  ]);
  assert.equal(completed.rows[0]?.outcome, "completed");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(completeBuildSql, [
    builds[1]!.buildId,
    builds[1]!.claimToken,
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const other = await waiting;
  await second.query("commit");
  assert.equal(other.rows[0]?.outcome, "completed");
  assert.deepEqual(await marketRow(owner, low), {
    lock: 0,
    name: "Lane first 1",
    quiet: null,
    reason: "role_target",
    rows: 1,
    status: "tracked",
  });
  assert.deepEqual(await marketRow(owner, high), {
    lock: 0,
    name: "Lane first 2",
    quiet: null,
    reason: "role_target",
    rows: 1,
    status: "tracked",
  });
  const merged = await as<{ outcomes: string }>(
    owner,
    "provena_migrator",
    `select pg_catalog.string_agg(proposal_row.merge_outcome, ',' order by proposal_row.build_id, proposal_row.ordinal) as outcomes
       from app.autonomous_sourcing_target_proposals as proposal_row
      where proposal_row.build_id = any($1::uuid[])`,
    [builds.map((build) => build.buildId)],
  );
  assert.equal(merged.rows[0]?.outcomes?.split(",").length, 4);
  assert.deepEqual(
    new Set(merged.rows[0]?.outcomes?.split(",")),
    new Set(["added"]),
  );
}

/** A dormant company in the market table, as a pass left it. */
async function dormantCompany(owner: Client, exa: string, quiet: string) {
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(exa_company_id,name,entry_reason,tracking_status,quiet_since)
     values($1,'Lane Dormant','role_target','dormant',$2::date)`,
    [exa, quiet],
  );
}

/**
 * Two Roles confirm a dormant company at once. The first revives it and holds the row;
 * the second waits for the row lock, then finds it tracked and writes nothing, so
 * exactly one write brought it back: its lock version moved once.
 */
async function reviveByTwoRoles(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const exa = marketId("revive");
  await dormantCompany(owner, exa, "2020-01-01");
  const firstRole = await createBuildRole(owner, world, "market-revive-a");
  const secondRole = await createBuildRole(owner, world, "market-revive-b");
  const firstLookup = await pendingLookup(
    owner,
    world,
    firstRole.roleId,
    "Lane Revive A",
  );
  const secondLookup = await pendingLookup(
    owner,
    world,
    secondRole.roleId,
    "Lane Revive B",
  );
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const recorded = await first.query(recordConfirmedSql, [
    firstLookup.lookupId,
    exa,
    "Lane Revive A",
  ]);
  assert.equal(recorded.rows[0]?.outcome, "recorded");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(recordConfirmedSql, [
    secondLookup.lookupId,
    exa,
    "Lane Revive B",
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const other = await waiting;
  await second.query("commit");
  assert.equal(other.rows[0]?.outcome, "recorded");
  assert.deepEqual(await marketRow(owner, exa), {
    lock: 1,
    name: "Lane Dormant",
    quiet: null,
    reason: "role_target",
    rows: 1,
    status: "tracked",
  });
}

/**
 * The dormancy pass makes a company dormant and holds every market row while a Role's
 * confirmation of the same company arrives. The confirmation waits for the row, and when
 * the pass commits it finds the company dormant and brings it back: tracked, with no
 * quiet day, after one write by each.
 */
async function passAgainstConfirmation(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const exa = marketId("pass");
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(exa_company_id,name,entry_reason,tracking_status,quiet_since)
     values($1,'Lane Quiet','role_target','tracked','2020-01-01'::date)`,
    [exa],
  );
  const role = await createBuildRole(owner, world, "market-pass");
  const lookup = await pendingLookup(owner, world, role.roleId, "Lane Pass");
  const day = new Date(
    Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 20_000) * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_migrator");
  const settled = await first.query<{ outcome: string }>(
    "select outcome from private.settle_market_company_tracking($1::date)",
    [day],
  );
  assert.equal(settled.rows[0]?.outcome, "settled");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(recordConfirmedSql, [
    lookup.lookupId,
    exa,
    "Lane Pass",
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const recorded = await waiting;
  await second.query("commit");
  assert.equal(recorded.rows[0]?.outcome, "recorded");
  assert.deepEqual(await marketRow(owner, exa), {
    lock: 2,
    name: "Lane Quiet",
    quiet: null,
    reason: "role_target",
    rows: 1,
    status: "tracked",
  });
}

/** Today's run row, written directly with a cap of 10,000 and nothing held. */
async function seedToday(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `delete from app.market_refresh_spend_reservations
      where run_id in (select id from app.market_refresh_runs where run_date=${marketToday})`,
  );
  await owner.query(
    `delete from app.market_refresh_runs where run_date=${marketToday}`,
  );
  await owner.query(
    `insert into app.market_refresh_runs(run_date,policy_version_id,daily_cap_micro_usd)
     values(${marketToday},'a5000000-0000-4000-8000-000000000001',10000)`,
  );
  await owner.query("commit");
}

async function todayState(owner: Client) {
  const state = await as<{
    admitted: number;
    cost: number;
    lock: number;
    reservations: number;
    reserved: number;
    settled: number;
  }>(
    owner,
    "provena_migrator",
    `select run_row.reserved_micro_usd::integer as reserved, run_row.cost_micro_usd::integer as cost,
            run_row.admitted_count as admitted, run_row.settled_count as settled,
            run_row.lock_version::integer as lock,
            (select pg_catalog.count(*) from app.market_refresh_spend_reservations
              where run_id=run_row.id)::integer as reservations
       from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
  );
  return state.rows[0];
}

async function clearToday(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `delete from app.market_refresh_spend_reservations
      where run_id in (select id from app.market_refresh_runs where run_date=${marketToday})`,
  );
  await owner.query(
    `delete from app.market_refresh_runs where run_date=${marketToday}`,
  );
  await owner.query("commit");
}

/**
 * Two reservations whose prices pass the day's cap together. The first is admitted and
 * holds the run row; the second waits for it, then sees the first's reservation and
 * answers cap_reached with the room that is left, and writes nothing: one reservation,
 * holding the first's price.
 */
async function twoReservationsAtTheCap(
  owner: Client,
  first: Client,
  second: Client,
) {
  await seedToday(owner);
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const admitted = await first.query(reserveSql, ["lane-cap-one"]);
  assert.deepEqual(admitted.rows[0], {
    outcome: "admitted",
    remaining: 3000,
    replayed: false,
    reserved: 7000,
  });

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(reserveSql, ["lane-cap-two"]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.deepEqual(refused.rows[0], {
    outcome: "cap_reached",
    remaining: 3000,
    replayed: false,
    reserved: null,
  });
  assert.deepEqual(await todayState(owner), {
    admitted: 1,
    cost: 0,
    lock: 1,
    reservations: 1,
    reserved: 7000,
    settled: 0,
  });
  await clearToday(owner);
}

/**
 * A reservation and a settle of the same day, in both orders. A settle that holds the
 * run row frees 4,000 of a 7,000 hold, so the reservation that waits behind it is admitted
 * at exactly the cap; a reservation that holds the row writes nothing at the cap, and the
 * settle that waits behind it still settles. The run row is the one lock they share, taken
 * first by both.
 */
async function reserveAgainstSettle(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const settleFirst of [true, false]) {
    await seedToday(owner);
    const held = await as<{ reservation_id: string; outcome: string }>(
      owner,
      "provena_worker",
      "select outcome, reservation_id from private.reserve_market_refresh_spend('lane-hold-' || $1::text,'exa_company_lookup',null)",
      [String(settleFirst)],
    );
    assert.equal(held.rows[0]?.outcome, "admitted");
    const reservationId = held.rows[0]!.reservation_id;
    const holder = settleFirst ? first : second;
    const waiter = settleFirst ? second : first;
    const holderPid = await backendPid(holder);
    const waiterPid = await backendPid(waiter);

    await holder.query("begin");
    await holder.query("set local role provena_worker");
    const holding = settleFirst
      ? await holder.query(settleSpendSql, [reservationId, 3000])
      : await holder.query(reserveSql, [`lane-wait-${String(settleFirst)}`]);
    assert.equal(
      holding.rows[0]?.outcome,
      settleFirst ? "settled" : "cap_reached",
    );

    await waiter.query("begin");
    await waiter.query("set local role provena_worker");
    const waiting = settleFirst
      ? waiter.query(reserveSql, [`lane-wait-${String(settleFirst)}`])
      : waiter.query(settleSpendSql, [reservationId, 3000]);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await holder.query("commit");
    } catch (error) {
      await holder.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await waiter.query("commit");
    if (settleFirst) {
      assert.deepEqual(answered.rows[0], {
        outcome: "admitted",
        remaining: 0,
        replayed: false,
        reserved: 7000,
      });
      assert.deepEqual(await todayState(owner), {
        admitted: 2,
        cost: 3000,
        lock: 3,
        reservations: 2,
        reserved: 7000,
        settled: 1,
      });
    } else {
      assert.equal(answered.rows[0]?.outcome, "settled");
      assert.deepEqual(await todayState(owner), {
        admitted: 1,
        cost: 3000,
        lock: 2,
        reservations: 1,
        reserved: 0,
        settled: 1,
      });
    }
    await clearToday(owner);
  }
}

// ---------------------------------------------------------------------------
// The headcount backfill: the operator door, the admission of a paid fetch and the
// doors that share its run row, market rows and request
// ---------------------------------------------------------------------------

const prepareBackfillSql =
  "select outcome, company_count, request_id, job_id, outbox_event_id, replayed from private.prepare_market_headcount_backfill($1::uuid,$2::uuid,$3::integer,$4::integer,$5::uuid,$6::uuid,true)";
const claimBackfillSql =
  "select outcome, claim_token, batch_company_ids from private.claim_market_headcount_backfill($1::uuid,$2::uuid,null)";
const identifyBackfillSql =
  "select outcome from private.record_market_company_identity($1::uuid,$2::uuid,$3::uuid,'resolved','77001',array['Software'],0.9,null)";
const admitBackfillSql =
  "select outcome, fetch_id from private.admit_market_backfill_fetch($1::uuid,$2::uuid,$3::uuid,'company_enrich')";
const reserveNewsSql =
  "select outcome, reserved_micro_usd::integer as reserved from private.reserve_market_refresh_spend($1::text,'news_research',null)";
const settleTodaySql = `select outcome from private.settle_market_company_tracking(${marketToday})`;

/**
 * Every backfill row of an earlier scenario or run, and today's run row, gone, and every
 * pending tracked company parked, so that a request covers only the companies a scenario
 * writes. The audit rows stay: they are immutable.
 */
async function backfillReset(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query("delete from app.market_headcount_backfill_fetches");
  await owner.query(
    `delete from app.market_refresh_spend_reservations
      where run_id in (select id from app.market_refresh_runs where run_date=${marketToday})`,
  );
  await owner.query(
    `delete from app.market_refresh_runs where run_date=${marketToday}`,
  );
  await owner.query(
    "delete from app.job_runs where job_type='backfill-market-headcount-v1'",
  );
  await owner.query(
    "delete from app.outbox_events where event_type='provena/market-headcount.backfill.requested.v1'",
  );
  await owner.query("delete from app.market_headcount_backfill_requests");
  await owner.query(
    "delete from app.idempotency_records where scope='market_headcount.backfill.request'",
  );
  await owner.query(
    "delete from app.market_companies where exa_company_id like 'exa-lane-bf-%'",
  );
  await owner.query(
    `update app.market_companies set tracking_status='dormant', quiet_since=date '2020-01-01'
      where backfill_status='pending' and tracking_status='tracked'`,
  );
  await owner.query(
    "insert into app.crust_token_rate_gate(singleton,next_allowed_at) values(true,'-infinity') on conflict (singleton) do update set next_allowed_at='-infinity', cooldown_until=null",
  );
  await owner.query("commit");
}

/** A pending tracked company tracked long before any request. */
async function backfillCompany(owner: Client, label: string) {
  const id = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(id,exa_company_id,name,entry_reason,created_at,updated_at)
     values($1::uuid,$2,$3,'role_target','2020-01-01','2020-01-01')`,
    [
      id,
      `exa-lane-bf-${label}-${randomUUID().slice(0, 8)}`,
      `Lane Backfill ${label}`,
    ],
  );
  return id;
}

/** A request the operator confirmed for the pending companies, committed. */
async function backfillRequest(
  owner: Client,
  world: World,
  count: number,
  ceiling = 10,
) {
  const confirmed = await as<{
    job_id: string;
    outbox_event_id: string;
    outcome: string;
    request_id: string;
  }>(owner, "provena_release_operator", prepareBackfillSql, [
    world.first.member,
    world.first.auth,
    count,
    ceiling,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(confirmed.rows[0]?.outcome, "created");
  return {
    jobId: confirmed.rows[0]!.job_id,
    outboxId: confirmed.rows[0]!.outbox_event_id,
    requestId: confirmed.rows[0]!.request_id,
  };
}

async function backfillClaim(owner: Client, jobId: string, outboxId: string) {
  const claimed = await as<{ claim_token: string; outcome: string }>(
    owner,
    "provena_worker",
    claimBackfillSql,
    [jobId, outboxId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  return claimed.rows[0]!.claim_token;
}

/** One company, a request for it, a claim, and the company identified: ready for a paid fetch. */
async function backfillRunning(owner: Client, world: World, label: string) {
  await backfillReset(owner);
  const companyId = await backfillCompany(owner, label);
  const request = await backfillRequest(owner, world, 1);
  const token = await backfillClaim(owner, request.jobId, request.outboxId);
  const identified = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    identifyBackfillSql,
    [request.jobId, token, companyId],
  );
  assert.equal(identified.rows[0]?.outcome, "resolved");
  return { ...request, companyId, token };
}

async function backfillCounts(owner: Client) {
  const counts = await as<{
    audit: number;
    fetches: number;
    idempotency: number;
    jobs: number;
    outbox: number;
    requests: number;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.market_headcount_backfill_requests)::integer as requests,
            (select pg_catalog.count(*) from app.market_headcount_backfill_fetches)::integer as fetches,
            (select pg_catalog.count(*) from app.job_runs where job_type='backfill-market-headcount-v1')::integer as jobs,
            (select pg_catalog.count(*) from app.outbox_events where event_type='provena/market-headcount.backfill.requested.v1')::integer as outbox,
            (select pg_catalog.count(*) from app.audit_events as audit_row
              where audit_row.action='market_headcount.backfill_requested'
                and audit_row.resource_id in (select id from app.market_headcount_backfill_requests))::integer as audit,
            (select pg_catalog.count(*) from app.idempotency_records
              where scope='market_headcount.backfill.request')::integer as idempotency`,
  );
  return counts.rows[0];
}

/** What the backfill and the day hold, as exact numbers. */
async function backfillLedger(owner: Client) {
  const state = await as<{
    admitted: number;
    committed: number;
    fetches: number;
    reservations: number;
    reserved: number;
    status: string;
  }>(
    owner,
    "provena_migrator",
    `select run_row.admitted_count as admitted, run_row.reserved_micro_usd::integer as reserved,
            (select pg_catalog.count(*) from app.market_refresh_spend_reservations
              where run_id=run_row.id)::integer as reservations,
            (select pg_catalog.count(*) from app.market_headcount_backfill_fetches)::integer as fetches,
            coalesce((select request_row.committed_credits_milli::integer
              from app.market_headcount_backfill_requests as request_row limit 1), 0) as committed,
            coalesce((select fetch_row.status from app.market_headcount_backfill_fetches as fetch_row
              limit 1), 'none') as status
       from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
  );
  return state.rows[0];
}

/**
 * Two confirmations with one key. The first writes the request and holds the key's record
 * open; the second waits for that insert, not for any lock of its own, finds the record
 * completed and answers replayed with the same request, job and event. One request, one job
 * run, one event, one audit row and one record.
 */
async function twoConfirmsWithOneKey(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await backfillReset(owner);
  await backfillCompany(owner, "one-key");
  const key = randomUUID();
  const correlation = randomUUID();
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);
  const values = [
    world.first.member,
    world.first.auth,
    1,
    10,
    key,
    correlation,
  ];

  await first.query("begin");
  await first.query("set local role provena_release_operator");
  const created = await first.query(prepareBackfillSql, values);
  assert.equal(created.rows[0]?.outcome, "created");
  assert.equal(created.rows[0]?.replayed, false);

  await second.query("begin");
  await second.query("set local role provena_release_operator");
  const waiting = second.query(prepareBackfillSql, values);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const replayed = await waiting;
  await second.query("commit");
  assert.deepEqual(replayed.rows[0], {
    company_count: 1,
    job_id: created.rows[0]?.job_id,
    outbox_event_id: created.rows[0]?.outbox_event_id,
    outcome: "replayed",
    replayed: true,
    request_id: created.rows[0]?.request_id,
  });
  assert.deepEqual(await backfillCounts(owner), {
    audit: 1,
    fetches: 0,
    idempotency: 1,
    jobs: 1,
    outbox: 1,
    requests: 1,
  });
}

/**
 * Two keys while no request is active. The first writes its request and holds the one-active
 * index entry open; the second passes the check for an active request, which cannot see the
 * uncommitted row, and waits at the index. When the first commits the second's insert fails
 * on the index and the door answers active_request_exists, recorded on its own key: one
 * request, one job run, one event and one audit row, and two records, one completed and one
 * failed.
 */
async function twoKeysWhileOneRequestIsActive(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await backfillReset(owner);
  await backfillCompany(owner, "two-keys");
  const secondKey = randomUUID();
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_release_operator");
  const created = await first.query(prepareBackfillSql, [
    world.first.member,
    world.first.auth,
    1,
    10,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(created.rows[0]?.outcome, "created");

  await second.query("begin");
  await second.query("set local role provena_release_operator");
  const waiting = second.query(prepareBackfillSql, [
    world.second.member,
    world.second.auth,
    1,
    10,
    secondKey,
    randomUUID(),
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.deepEqual(refused.rows[0], {
    company_count: 1,
    job_id: null,
    outbox_event_id: null,
    outcome: "active_request_exists",
    replayed: false,
    request_id: null,
  });
  assert.deepEqual(await backfillCounts(owner), {
    audit: 1,
    fetches: 0,
    idempotency: 2,
    jobs: 1,
    outbox: 1,
    requests: 1,
  });
  const record = await as<{ outcome: string; status: string }>(
    owner,
    "provena_migrator",
    `select status, response_json ->> 'outcome' as outcome
       from app.idempotency_records
      where scope='market_headcount.backfill.request' and idempotency_key=$1`,
    [secondKey],
  );
  assert.deepEqual(record.rows[0], {
    outcome: "active_request_exists",
    status: "failed",
  });
}

/**
 * Two admissions of one company from one claim. The first writes the fetch and the
 * reservation and holds the request; the second waits for the request row, then finds the
 * fetch and answers already_dispatched without a reservation: one fetch, one reservation
 * of 600,000 and 2 credits committed.
 */
async function twoAdmissionsFromOneClaim(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const run = await backfillRunning(owner, world, "one-claim");
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);
  const values = [run.jobId, run.token, run.companyId];

  await first.query("begin");
  await first.query("set local role provena_worker");
  const admitted = await first.query(admitBackfillSql, values);
  assert.equal(admitted.rows[0]?.outcome, "admitted");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(admitBackfillSql, values);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.deepEqual(refused.rows[0], {
    fetch_id: null,
    outcome: "already_dispatched",
  });
  assert.deepEqual(await backfillLedger(owner), {
    admitted: 1,
    committed: 2000,
    fetches: 1,
    reservations: 1,
    reserved: 600000,
    status: "dispatching",
  });
}

/**
 * Two admissions of one company, one from a claim that lapsed and one from the claim that
 * replaced it. The fresh claim writes the fetch and holds the request; the stale claim
 * waits for the request row, then is told it is stale: one fetch, one reservation.
 */
async function staleClaimAgainstFreshClaim(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const run = await backfillRunning(owner, world, "stale-claim");
  await as(
    owner,
    "provena_migrator",
    "update app.job_runs set lease_expires_at=pg_catalog.transaction_timestamp() - interval '1 second' where id=$1::uuid",
    [run.jobId],
  );
  const freshToken = await backfillClaim(owner, run.jobId, run.outboxId);
  assert.notEqual(freshToken, run.token);
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const admitted = await first.query(admitBackfillSql, [
    run.jobId,
    freshToken,
    run.companyId,
  ]);
  assert.equal(admitted.rows[0]?.outcome, "admitted");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(admitBackfillSql, [
    run.jobId,
    run.token,
    run.companyId,
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.deepEqual(refused.rows[0], { fetch_id: null, outcome: "stale" });
  assert.deepEqual(await backfillLedger(owner), {
    admitted: 1,
    committed: 2000,
    fetches: 1,
    reservations: 1,
    reserved: 600000,
    status: "dispatching",
  });
}

/**
 * An admission and the dormancy pass for today, in both orders. The admission takes the
 * day's run row before the market company and the pass takes it before every market row,
 * so whoever reaches the run row first makes the other wait there, and neither holds
 * what the other needs: no deadlock, both commit. Pass first, the admission waits for the
 * run row the pass created; admission first, the pass waits for the run row the admission
 * created.
 */
async function admissionAgainstTheDormancyPass(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const passFirst of [true, false]) {
    const run = await backfillRunning(
      owner,
      world,
      `pass-${String(passFirst)}`,
    );
    const holder = first;
    const waiter = second;
    const holderPid = await backendPid(holder);
    const waiterPid = await backendPid(waiter);

    await holder.query("begin");
    await holder.query(
      `set local role ${passFirst ? "provena_migrator" : "provena_worker"}`,
    );
    const holding = passFirst
      ? await holder.query(settleTodaySql)
      : await holder.query(admitBackfillSql, [
          run.jobId,
          run.token,
          run.companyId,
        ]);
    assert.equal(holding.rows[0]?.outcome, passFirst ? "settled" : "admitted");

    await waiter.query("begin");
    await waiter.query(
      `set local role ${passFirst ? "provena_worker" : "provena_migrator"}`,
    );
    const waiting = passFirst
      ? waiter.query(admitBackfillSql, [run.jobId, run.token, run.companyId])
      : waiter.query(settleTodaySql);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await holder.query("commit");
    } catch (error) {
      await holder.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await waiter.query("commit");
    assert.equal(answered.rows[0]?.outcome, passFirst ? "admitted" : "settled");
    assert.deepEqual(await backfillLedger(owner), {
      admitted: 1,
      committed: 2000,
      fetches: 1,
      reservations: 1,
      reserved: 600000,
      status: "dispatching",
    });
    const company = await as<{
      lock: number;
      quiet: boolean;
      status: string;
      swept: boolean;
    }>(
      owner,
      "provena_migrator",
      `select tracking_status as status, lock_version::integer as lock,
              quiet_since=${marketToday} as quiet,
              (select tracking_settled_at is not null from app.market_refresh_runs
                where run_date=${marketToday}) as swept
         from app.market_companies where id=$1::uuid`,
      [run.companyId],
    );
    assert.deepEqual(company.rows[0], {
      lock: 2,
      quiet: true,
      status: "tracked",
      swept: true,
    });
  }
}

/** Today's run row with $49 spent of a $50 cap, so one more call fits and no two do. */
async function seedCapEdge(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.market_refresh_runs(run_date,policy_version_id,daily_cap_micro_usd,cost_micro_usd)
     values(${marketToday},'a5000000-0000-4000-8000-000000000001',50000000,49000000)`,
  );
  await owner.query("commit");
}

/**
 * An admission and a reservation of another purpose, at the edge of the day's cap, in both
 * orders. Whoever reaches the run row first is admitted and holds it, the other waits for
 * it, sees the first's reservation and answers cap_reached with nothing written: one
 * reservation of the holder's own price, and the day short of the cap.
 */
async function admissionAgainstAnotherPurposeAtTheCap(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const newsFirst of [true, false]) {
    const run = await backfillRunning(
      owner,
      world,
      `edge-${String(newsFirst)}`,
    );
    await seedCapEdge(owner);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const admit = [run.jobId, run.token, run.companyId];
    const news = [`lane-edge-news-${String(newsFirst)}`];

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = newsFirst
      ? await first.query(reserveNewsSql, news)
      : await first.query(admitBackfillSql, admit);
    assert.equal(holding.rows[0]?.outcome, "admitted");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = newsFirst
      ? second.query(admitBackfillSql, admit)
      : second.query(reserveNewsSql, news);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, "cap_reached");
    const day = await as<{
      cost: number;
      reservations: number;
      reserved: number;
    }>(
      owner,
      "provena_migrator",
      `select run_row.cost_micro_usd::integer as cost, run_row.reserved_micro_usd::integer as reserved,
              (select pg_catalog.count(*) from app.market_refresh_spend_reservations
                where run_id=run_row.id)::integer as reservations
         from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
    );
    assert.deepEqual(day.rows[0], {
      cost: 49000000,
      reservations: 1,
      reserved: newsFirst ? 500000 : 600000,
    });
    const backfill = await backfillCounts(owner);
    assert.equal(backfill?.fetches, newsFirst ? 0 : 1);
    const committed = await as<{ committed: number }>(
      owner,
      "provena_migrator",
      "select committed_credits_milli::integer as committed from app.market_headcount_backfill_requests",
    );
    assert.equal(committed.rows[0]?.committed, newsFirst ? 0 : 2000);
  }
  await backfillReset(owner);
}

async function main() {
  if (
    !parseAutonomousSourcingTargetListConcurrencyArguments(
      process.argv.slice(2),
    )
  )
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    // A run that failed in a snapshot scenario leaves snapshots that hold today's
    // reservations, and one that failed in a backfill scenario leaves fetches that do.
    await snapshotCleanup(owner);
    await backfillReset(owner);
    const world = await createWorld(owner);
    await twoMembers(owner, first, second, world);
    await dispatchFirst(owner, first, second, world);
    await removeFirst(owner, first, second, world);
    await planningRace(owner, first, second, world);
    await pinDuringPlanning(owner, first, second, world);
    await excludeAfterDispatch(owner, first, second, world);
    await excludeFirst(owner, first, second, world);
    await excludeBeforePlanning(owner, first, second, world);
    await excludeBeforeLookup(owner, first, second, world);
    await twoExclusions(owner, first, second, world);
    await twoAdds(owner, first, second, world);
    await removeBeforeConfirmation(owner, first, second, world);
    await claimDuringBegin(owner, first, second, world);
    await twoRefreshes(owner, first, second, world);
    await switchOnBeforeCompletion(owner, first, second, world);
    await removeBeforeMerge(owner, first, second, world);
    await deadLetterBeforeRecord(owner, first, second, world);
    await twoRolesConfirmOneCompany(owner, first, second, world);
    await oppositeOrderMerges(owner, first, second, world);
    await reviveByTwoRoles(owner, first, second, world);
    await passAgainstConfirmation(owner, first, second, world);
    await twoReservationsAtTheCap(owner, first, second);
    await reserveAgainstSettle(owner, first, second);
    await twoConfirmsWithOneKey(owner, first, second, world);
    await twoKeysWhileOneRequestIsActive(owner, first, second, world);
    await twoAdmissionsFromOneClaim(owner, first, second, world);
    await staleClaimAgainstFreshClaim(owner, first, second, world);
    await admissionAgainstTheDormancyPass(owner, first, second, world);
    await admissionAgainstAnotherPurposeAtTheCap(owner, first, second, world);
    await twoDailyDoorsAtOnce(owner, first, second);
    await twoBeginsAtTheCap(owner, first, second);
    await lateCompleteAgainstTheInterruptingClaim(owner, first, second);
    await dailyDoorAgainstARecord(owner, first, second);
    await beginAgainstTheDormancyPass(owner, first, second);
    await beginAgainstABackfillAdmissionAtTheCapEdge(
      owner,
      first,
      second,
      world,
    );
    await twoAppliesFromOneRead(owner, first, second);
    await applyAgainstTheDormancyPass(owner, first, second);
    await applyAgainstARecordedAnswer(owner, first, second);
    await twoNewsEnqueues(owner, first, second);
    await twoAnswersWithOneEvent(owner, first, second);
    await newsAnswerAgainstAnApply(owner, first, second);
    await newsConfirmationAgainstARoleConfirmation(owner, first, second, world);
    await newsAnswerAgainstTheDormancyPass(owner, first, second);
    await claimAgainstABuildMerge(owner, first, second, world);
    await claimAgainstAMergeInOppositeOrder(owner, first, second, world);
    await claimAgainstAMarketDoor(owner, first, second, world);
    await applyMarkerAgainstADispatch(owner, first, second, world);
    await claimAgainstARemoval(owner, first, second, world);
    await twoClaimsSelectOneCompany(owner, first, second, world);
    await memberSetAgainstAnApply(owner, first, second, world);
    await memberSetAgainstTheDormancyPass(owner, first, second, world);
    await memberSetAgainstARecordedAnswer(owner, first, second, world);
    await memberSetAgainstANewsListing(owner, first, second, world);
    await twoMemberSetsWithOneLockVersion(owner, first, second, world);
    await twoPolicySets(owner, first, second, world);
    await policySetAgainstTheActorRow(owner, first, second, world);
    await cycleOpenAgainstAPolicySet(owner, first, second, world);
    await stageRowIsTheLastLock(owner, first, second, world);
    await twoRecordsTrackOneCompany(owner, first, second, world);
    await memberRecordAgainstRoleRecord(owner, first, second, world);
    await twoPeersAtTheDailyLimit(owner, first, second, world);
    await twoCompaniesClaimOneDomain(owner, first, second);
    await passAgainstMemberTracking(owner, first, second, world);
    await peerConflictAgainstThePass(owner, first, second);
    await manualRequestAgainstScheduledOpen(owner, first, second, world);
    await twoManualRequests(owner, first, second, world);
    await manualQueueAgainstDailyQueue(owner, first, second, world);
    await expiryAgainstSettle(owner, first, second, world);
    console.log("Autonomous sourcing target list concurrency passed.");
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

// ---------------------------------------------------------------------------
// The daily Exa snapshots: the daily door and the doors of one company's lookup, which
// share the run row, the market rows and the job run with the doors above. They follow
// main() because they are the newest scenarios and nothing above names them.
// ---------------------------------------------------------------------------

const enqueueSnapshotsSql =
  "select outcome, queued_count, cap_deferred_count, has_more from private.enqueue_market_data_refresh(250, $1::uuid)";
const claimSnapshotSql =
  "select outcome, claim_token from private.claim_market_company_refresh($1::uuid)";
const beginSnapshotSql =
  "select outcome, snapshot_id from private.begin_market_company_refresh($1::uuid,$2::uuid)";
const completeMissSql =
  "select outcome from private.complete_market_company_refresh($1::uuid,$2::uuid,$3::uuid,'observed',false,null,null,null,null,$4::bigint,true,null,false)";

/**
 * Every snapshot row of an earlier scenario or run, the backfill fetches that share today's
 * reservations, the reservations, the jobs and events the daily door queued, today's run row,
 * the signals and change rows of the companies a scenario wrote, and those companies, gone. The scenarios never write a headcount point, which
 * is immutable, so nothing refuses this.
 */
async function snapshotCleanup(owner: Client) {
  await refreshRunCleanup(owner);
  await marketGroupCleanup(owner);
  await newsCleanup(owner);
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query("delete from app.market_company_snapshots");
  await owner.query("delete from app.market_headcount_backfill_fetches");
  await owner.query(
    `delete from app.market_refresh_spend_reservations
      where run_id in (select id from app.market_refresh_runs where run_date=${marketToday})`,
  );
  await owner.query(
    `delete from app.market_refresh_runs where run_date=${marketToday}`,
  );
  await owner.query(
    "delete from app.job_runs where job_type='refresh-market-company-v1'",
  );
  await owner.query(
    "delete from app.outbox_events where event_type='provena/market-company.refresh.requested.v1'",
  );
  // A stamp names a signal, so it is cleared before the signals go.
  await owner.query(
    `update app.market_companies set queue_first_signal_at=null, queue_first_signal_id=null
      where exa_company_id like 'exa-lane-sn-%'`,
  );
  // The change log is append-only, so its guard is lifted for this one transaction, as the
  // owner may: a company cannot be deleted while a signal or a change row names it.
  await owner.query(
    "alter table app.market_signal_changes disable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signal_changes where market_company_id in
       (select id from app.market_companies where exa_company_id like 'exa-lane-sn-%')`,
  );
  await owner.query(
    "alter table app.market_signal_changes enable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signals where market_company_id in
       (select id from app.market_companies where exa_company_id like 'exa-lane-sn-%')`,
  );
  await owner.query(
    "delete from app.market_companies where exa_company_id like 'exa-lane-sn-%'",
  );
  await owner.query("commit");
}

async function snapshotCompany(owner: Client, label: string) {
  const id = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(id,exa_company_id,name,entry_reason)
     values($1::uuid,$2,$3,'role_target')`,
    [
      id,
      `exa-lane-sn-${label}-${randomUUID().slice(0, 8)}`,
      `Lane Snapshot ${label}`,
    ],
  );
  return id;
}

/** A pending job for a company and today, written directly with its event. */
async function snapshotJob(owner: Client, companyId: string) {
  const jobId = randomUUID();
  const outboxId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
     values($1::uuid,'market_company',$2::uuid,'provena/market-company.refresh.requested.v1','{}'::jsonb,1,$3,$4::uuid)`,
    [outboxId, companyId, `lane-sn:${outboxId}`, randomUUID()],
  );
  await owner.query(
    `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,workflow_outbox_event_id,refresh_bucket)
     values($1::uuid,'refresh-market-company-v1','bulk','market_company',$2::uuid,'pending',1,$3,'{}'::jsonb,$4::uuid,$5::uuid,${marketToday})`,
    [jobId, companyId, `lane-sn:${jobId}`, randomUUID(), outboxId],
  );
  await owner.query("commit");
  return jobId;
}

async function snapshotClaim(owner: Client, jobId: string) {
  const claimed = await as<{ claim_token: string; outcome: string }>(
    owner,
    "provena_worker",
    claimSnapshotSql,
    [jobId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  return claimed.rows[0]!.claim_token;
}

/** A tracked company, a job for it and a live claim, ready for begin. */
async function snapshotReady(owner: Client, label: string) {
  const companyId = await snapshotCompany(owner, label);
  const jobId = await snapshotJob(owner, companyId);
  const token = await snapshotClaim(owner, jobId);
  return { companyId, jobId, token };
}

/** A begun lookup: the snapshot is dispatching and its 7,000 is held. */
async function snapshotDispatching(owner: Client, label: string) {
  const ready = await snapshotReady(owner, label);
  const begun = await as<{ outcome: string; snapshot_id: string }>(
    owner,
    "provena_worker",
    beginSnapshotSql,
    [ready.jobId, ready.token],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  return { ...ready, snapshotId: begun.rows[0]!.snapshot_id };
}

/** Today's run row with the given cap and cost, written before the lookups under test. */
async function seedSnapshotDay(owner: Client, cap: number, cost = 0) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.market_refresh_runs(run_date,policy_version_id,daily_cap_micro_usd,cost_micro_usd)
     values(${marketToday},'a5000000-0000-4000-8000-000000000001',$1::bigint,$2::bigint)`,
    [cap, cost],
  );
  await owner.query("commit");
}

/** What the day and the snapshots hold, as exact numbers. */
async function snapshotLedger(owner: Client) {
  const state = await as<{
    admitted: number;
    cost: number;
    deferred: number;
    reservations: number;
    reserved: number;
    settled: number;
    snapshots: string;
  }>(
    owner,
    "provena_migrator",
    `select run_row.admitted_count as admitted, run_row.cost_micro_usd::integer as cost,
            run_row.snapshots_cap_deferred as deferred,
            (select pg_catalog.count(*) from app.market_refresh_spend_reservations
              where run_id=run_row.id)::integer as reservations,
            run_row.reserved_micro_usd::integer as reserved, run_row.settled_count as settled,
            coalesce((select pg_catalog.string_agg(snapshot_row.status, ',' order by snapshot_row.status)
              from app.market_company_snapshots as snapshot_row), 'none') as snapshots
       from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
  );
  return state.rows[0];
}

async function jobState(owner: Client, jobId: string) {
  const state = await as<{
    claimed: boolean;
    error: string | null;
    status: string;
  }>(
    owner,
    "provena_migrator",
    `select status::text as status, error_code as error, claim_token is not null as claimed
       from app.job_runs where id=$1::uuid`,
    [jobId],
  );
  return state.rows[0];
}

async function lapseLease(owner: Client, jobId: string) {
  await as(
    owner,
    "provena_migrator",
    `update app.job_runs set lease_expires_at=pg_catalog.transaction_timestamp() - interval '1 second'
      where id=$1::uuid`,
    [jobId],
  );
}

/**
 * Two daily doors at once. The first queues the whole day and holds the run row; the second
 * waits for it, finds the day stamped and answers already_enqueued, queuing nothing. One job
 * and one event for every company the first queued, and the run row counts them once.
 */
async function twoDailyDoorsAtOnce(
  owner: Client,
  first: Client,
  second: Client,
) {
  await snapshotCleanup(owner);
  const mine = [
    await snapshotCompany(owner, "daily-one"),
    await snapshotCompany(owner, "daily-two"),
    await snapshotCompany(owner, "daily-three"),
  ];
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const queued = await first.query<{
    has_more: boolean;
    outcome: string;
    queued_count: number;
  }>(enqueueSnapshotsSql, [randomUUID()]);
  assert.equal(queued.rows[0]?.outcome, "queued");
  assert.equal(queued.rows[0]?.has_more, false);
  const queuedCount = queued.rows[0]!.queued_count;
  assert.ok(queuedCount >= 3);

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(enqueueSnapshotsSql, [randomUUID()]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answered = await waiting;
  await second.query("commit");
  assert.deepEqual(answered.rows[0], {
    cap_deferred_count: 0,
    has_more: false,
    outcome: "already_enqueued",
    queued_count: 0,
  });

  const day = await as<{
    events: number;
    jobs: number;
    mine: number;
    queued: number;
    stamped: boolean;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.job_runs
              where job_type='refresh-market-company-v1' and refresh_bucket=${marketToday})::integer as jobs,
            (select pg_catalog.count(*) from app.outbox_events
              where event_type='provena/market-company.refresh.requested.v1')::integer as events,
            (select pg_catalog.count(*) from app.job_runs
              where job_type='refresh-market-company-v1' and subject_id = any($1::uuid[]))::integer as mine,
            run_row.snapshots_queued as queued,
            run_row.snapshot_enqueued_at is not null as stamped
       from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
    [mine],
  );
  assert.deepEqual(day.rows[0], {
    events: queuedCount,
    jobs: queuedCount,
    mine: 3,
    queued: queuedCount,
    stamped: true,
  });
  await snapshotCleanup(owner);
}

/**
 * Two lookups whose prices pass the day's cap together. The first is admitted and holds the
 * run row; the second waits for it, sees the first's reservation and answers cap_reached with
 * nothing written but its own job's end and one deferred company: one reservation, one
 * dispatching snapshot.
 */
async function twoBeginsAtTheCap(owner: Client, first: Client, second: Client) {
  await snapshotCleanup(owner);
  await seedSnapshotDay(owner, 13_999);
  const one = await snapshotReady(owner, "cap-one");
  const two = await snapshotReady(owner, "cap-two");
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const admitted = await first.query<{ outcome: string }>(beginSnapshotSql, [
    one.jobId,
    one.token,
  ]);
  assert.equal(admitted.rows[0]?.outcome, "admitted");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string; snapshot_id: string | null }>(
    beginSnapshotSql,
    [two.jobId, two.token],
  );
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.deepEqual(refused.rows[0], {
    outcome: "cap_reached",
    snapshot_id: null,
  });
  assert.deepEqual(await snapshotLedger(owner), {
    admitted: 1,
    cost: 0,
    deferred: 1,
    reservations: 1,
    reserved: 7000,
    settled: 0,
    snapshots: "dispatching",
  });
  assert.deepEqual(await jobState(owner, one.jobId), {
    claimed: true,
    error: null,
    status: "processing",
  });
  assert.deepEqual(await jobState(owner, two.jobId), {
    claimed: false,
    error: "cap_reached",
    status: "failed",
  });
  await snapshotCleanup(owner);
}

/**
 * An answer that arrives after its lease lapsed, and the claim that follows the lapse, in
 * both orders. Whoever takes the job row first wins and the other sees what it left: a late
 * answer first is recorded and the claim then finds nothing in flight and claims the job, and
 * an interrupting claim first settles the lookup at the reserve and the late answer is
 * unchanged. Either way the reservation is settled exactly once.
 */
async function lateCompleteAgainstTheInterruptingClaim(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const completeFirst of [true, false]) {
    await snapshotCleanup(owner);
    const held = await snapshotDispatching(
      owner,
      `late-${String(completeFirst)}`,
    );
    await lapseLease(owner, held.jobId);
    const complete = [held.jobId, held.token, held.snapshotId, 6500];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = completeFirst
      ? await first.query(completeMissSql, complete)
      : await first.query(claimSnapshotSql, [held.jobId]);
    assert.equal(
      holding.rows[0]?.outcome,
      completeFirst ? "stale" : "interrupted",
    );

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = completeFirst
      ? second.query(claimSnapshotSql, [held.jobId])
      : second.query(completeMissSql, complete);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(
      answered.rows[0]?.outcome,
      completeFirst ? "claimed" : "unchanged",
    );
    assert.deepEqual(
      await snapshotLedger(owner),
      completeFirst
        ? {
            admitted: 1,
            cost: 6500,
            deferred: 0,
            reservations: 1,
            reserved: 0,
            settled: 1,
            snapshots: "observed",
          }
        : {
            admitted: 1,
            cost: 7000,
            deferred: 0,
            reservations: 1,
            reserved: 0,
            settled: 1,
            snapshots: "uncertain",
          },
    );
    assert.deepEqual(
      await jobState(owner, held.jobId),
      completeFirst
        ? { claimed: true, error: null, status: "processing" }
        : { claimed: false, error: "lookup_interrupted", status: "failed" },
    );
  }
  await snapshotCleanup(owner);
}

/**
 * The daily door's dormancy pass and the answer of a lookup for a company the pass sweeps,
 * in both orders. Both take the run row first and the market row last, so whoever holds the
 * run row finishes and the other follows: no deadlock, the company's misses counted once, and
 * the day settled once.
 */
async function dailyDoorAgainstARecord(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const doorFirst of [true, false]) {
    await snapshotCleanup(owner);
    const held = await snapshotDispatching(owner, `door-${String(doorFirst)}`);
    const complete = [held.jobId, held.token, held.snapshotId, 7000];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = doorFirst
      ? await first.query(enqueueSnapshotsSql, [randomUUID()])
      : await first.query(completeMissSql, complete);
    assert.equal(holding.rows[0]?.outcome, doorFirst ? "queued" : "recorded");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = doorFirst
      ? second.query(completeMissSql, complete)
      : second.query(enqueueSnapshotsSql, [randomUUID()]);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, doorFirst ? "recorded" : "queued");
    const company = await as<{
      misses: number;
      settled: boolean;
      status: string;
    }>(
      owner,
      "provena_migrator",
      `select consecutive_misses as misses, tracking_status as status,
              (select tracking_settled_at is not null from app.market_refresh_runs
                where run_date=${marketToday}) as settled
         from app.market_companies where id=$1::uuid`,
      [held.companyId],
    );
    assert.deepEqual(company.rows[0], {
      misses: 1,
      settled: true,
      status: "tracked",
    });
    assert.deepEqual(await jobState(owner, held.jobId), {
      claimed: false,
      error: null,
      status: "succeeded",
    });
    const ledger = await snapshotLedger(owner);
    assert.equal(ledger?.settled, 1);
    assert.equal(ledger?.reserved, 0);
    assert.equal(ledger?.snapshots, "observed");
  }
  await snapshotCleanup(owner);
}

/**
 * A lookup's begin and the dormancy pass, in both orders. Whoever reaches the run row first
 * holds it, the other waits for it and then goes on: the lookup is admitted once, holding its
 * 7,000, and the company ends tracked with the day swept once.
 */
async function beginAgainstTheDormancyPass(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const passFirst of [true, false]) {
    await snapshotCleanup(owner);
    const ready = await snapshotReady(owner, `pass-${String(passFirst)}`);
    const begin = [ready.jobId, ready.token];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query(
      `set local role ${passFirst ? "provena_migrator" : "provena_worker"}`,
    );
    const holding = passFirst
      ? await first.query(settleTodaySql)
      : await first.query(beginSnapshotSql, begin);
    assert.equal(holding.rows[0]?.outcome, passFirst ? "settled" : "admitted");

    await second.query("begin");
    await second.query(
      `set local role ${passFirst ? "provena_worker" : "provena_migrator"}`,
    );
    const waiting = passFirst
      ? second.query(beginSnapshotSql, begin)
      : second.query(settleTodaySql);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, passFirst ? "admitted" : "settled");
    assert.deepEqual(await snapshotLedger(owner), {
      admitted: 1,
      cost: 0,
      deferred: 0,
      reservations: 1,
      reserved: 7000,
      settled: 0,
      snapshots: "dispatching",
    });
    const company = await as<{
      quiet: boolean;
      status: string;
      swept: boolean;
    }>(
      owner,
      "provena_migrator",
      `select tracking_status as status, quiet_since=${marketToday} as quiet,
              (select tracking_settled_at is not null from app.market_refresh_runs
                where run_date=${marketToday}) as swept
         from app.market_companies where id=$1::uuid`,
      [ready.companyId],
    );
    assert.deepEqual(company.rows[0], {
      quiet: true,
      status: "tracked",
      swept: true,
    });
  }
  await snapshotCleanup(owner);
}

/**
 * A lookup's begin and a backfill admission at the edge of the day's cap, in both orders. The
 * edge leaves exactly the backfill's $0.60, so whoever reaches the run row first is admitted
 * and holds it, and the other waits, sees its reservation and answers cap_reached with
 * nothing written. The backfill takes the Crustdata gate before the run row and the lookup
 * takes no gate, so neither order can deadlock.
 */
async function beginAgainstABackfillAdmissionAtTheCapEdge(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const beginFirst of [true, false]) {
    await snapshotCleanup(owner);
    const run = await backfillRunning(
      owner,
      world,
      `snap-edge-${String(beginFirst)}`,
    );
    const ready = await snapshotReady(owner, `edge-${String(beginFirst)}`);
    await seedSnapshotDay(owner, 50_000_000, 49_400_000);
    const begin = [ready.jobId, ready.token];
    const admit = [run.jobId, run.token, run.companyId];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = beginFirst
      ? await first.query(beginSnapshotSql, begin)
      : await first.query(admitBackfillSql, admit);
    assert.equal(holding.rows[0]?.outcome, "admitted");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = beginFirst
      ? second.query(admitBackfillSql, admit)
      : second.query(beginSnapshotSql, begin);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, "cap_reached");
    assert.deepEqual(await snapshotLedger(owner), {
      admitted: 1,
      cost: 49_400_000,
      deferred: beginFirst ? 0 : 1,
      reservations: 1,
      reserved: beginFirst ? 7000 : 600_000,
      settled: 0,
      snapshots: beginFirst ? "dispatching" : "none",
    });
    assert.deepEqual(await jobState(owner, ready.jobId), {
      claimed: beginFirst,
      error: beginFirst ? null : "cap_reached",
      status: beginFirst ? "processing" : "failed",
    });
    assert.equal((await backfillCounts(owner))?.fetches, beginFirst ? 0 : 1);
  }
  await snapshotCleanup(owner);
  await backfillReset(owner);
}

// ---------------------------------------------------------------------------
// The market signals: the apply door locks one company's market row and then its signals, so it
// races the doors that take that row last (the dormancy pass, the record of an answer) and
// itself, and fences each of them on the fingerprint it was derived from.
// ---------------------------------------------------------------------------

const readSignalInputsSql =
  "select as_of::text as as_of, policy_version_id, rules_json, input_fingerprint from private.read_market_signal_inputs($1::uuid, null, null)";
const applySignalsSql =
  "select outcome, gained_count, lost_count, openness_score from private.apply_market_company_signals($1::uuid,$2::text,$3::date,$4::uuid,$5::jsonb,$6::text,$7::jsonb)";

type SignalInputs = Readonly<{
  asOf: string;
  fingerprint: string;
  policy: string;
  rules: unknown;
}>;

async function signalInputs(
  owner: Client,
  companyId: string,
): Promise<SignalInputs> {
  const read = await as<{
    as_of: string;
    input_fingerprint: string;
    policy_version_id: string;
    rules_json: unknown;
  }>(owner, "provena_worker", readSignalInputsSql, [companyId]);
  assert.equal(read.rows.length, 1);
  const row = read.rows[0]!;
  return {
    asOf: row.as_of,
    fingerprint: row.input_fingerprint,
    policy: row.policy_version_id,
    rules: row.rules_json,
  };
}

const derivationFunctions = [
  "sales",
  "engineering",
  "product",
  "marketing",
  "customer_success",
  "operations",
  "finance",
  "people",
  "design",
  "legal",
  "research",
  "consulting",
] as const;

/**
 * A derivation that finds headcount shrinking true, high, and nothing else: the seventeen slots of
 * schema 2, the five company-wide rules and function shrinking for each of twelve functions.
 */
function shrinkingDerivation(asOf: string) {
  const unknown = (kind: string, functionKey: string | null = null) => ({
    dedupeKey: null,
    evidence: null,
    functionKey,
    kind,
    live: false,
    occurredOn: null,
    state: "unknown",
    strength: null,
  });
  return {
    liveSignalIds: [],
    rules: [
      unknown("stalled_funding"),
      {
        dedupeKey: `headcount_shrinking:${asOf}`,
        evidence: { declineBp: 2000 },
        functionKey: null,
        kind: "headcount_shrinking",
        live: true,
        occurredOn: asOf,
        state: "true",
        strength: "high",
      },
      unknown("vesting_cohort"),
      unknown("recent_raise"),
      unknown("hiring_slowdown"),
      ...derivationFunctions.map((functionKey) =>
        unknown("function_shrinking", functionKey),
      ),
    ],
    schemaVersion: 2,
    score: 30,
  };
}

function applyArguments(
  companyId: string,
  inputs: SignalInputs,
  derivation: object = shrinkingDerivation(inputs.asOf),
) {
  return [
    companyId,
    inputs.fingerprint,
    inputs.asOf,
    inputs.policy,
    JSON.stringify(inputs.rules),
    "market-signal-rules-v1",
    JSON.stringify(derivation),
  ];
}

/** What a company's signals hold, as exact values. */
async function signalState(owner: Client, companyId: string) {
  const state = await as<{
    changes: string;
    live: number;
    lock: number;
    misses: number;
    quiet: boolean;
    score: number | null;
    scored: string | null;
    signals: number;
  }>(
    owner,
    "provena_migrator",
    `select company_row.openness_score as score, company_row.openness_scored_on::text as scored,
            company_row.lock_version::integer as lock, company_row.consecutive_misses as misses,
            company_row.quiet_since is not null as quiet,
            (select pg_catalog.count(*) from app.market_signals
              where market_company_id=company_row.id)::integer as signals,
            (select pg_catalog.count(*) from app.market_signals
              where market_company_id=company_row.id and is_live)::integer as live,
            coalesce((select pg_catalog.string_agg(change_row.change || '/' || change_row.reason,
                ',' order by change_row.ctid)
              from app.market_signal_changes as change_row
              where change_row.market_company_id=company_row.id), 'none') as changes
       from app.market_companies as company_row where company_row.id=$1::uuid`,
    [companyId],
  );
  return state.rows[0];
}

/**
 * Two applies of one evaluation, both derived from one read. The first writes the signal and
 * holds the company's market row; the second waits for that row, finds the company changed
 * since its read and answers stale, writing nothing. One signal, one gain, one score.
 */
async function twoAppliesFromOneRead(
  owner: Client,
  first: Client,
  second: Client,
) {
  await snapshotCleanup(owner);
  const companyId = await snapshotCompany(owner, "sig-two");
  const inputs = await signalInputs(owner, companyId);
  const holderPid = await backendPid(first);
  const waiterPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const holding = await first.query(
    applySignalsSql,
    applyArguments(companyId, inputs),
  );
  assert.deepEqual(holding.rows[0], {
    gained_count: 1,
    lost_count: 0,
    openness_score: 30,
    outcome: "applied",
  });

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(
    applySignalsSql,
    applyArguments(companyId, inputs),
  );
  try {
    await blockedBy(owner, waiterPid, holderPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answered = await waiting;
  await second.query("commit");
  assert.deepEqual(answered.rows[0], {
    gained_count: 0,
    lost_count: 0,
    openness_score: null,
    outcome: "stale",
  });
  assert.deepEqual(await signalState(owner, companyId), {
    changes: "gained/rule_true",
    live: 1,
    lock: 1,
    misses: 0,
    quiet: false,
    score: 30,
    scored: inputs.asOf,
    signals: 1,
  });
  await snapshotCleanup(owner);
}

/**
 * An apply and the dormancy pass over the same company, in both orders, with no deadlock: the
 * pass takes the run row and then every market row in ascending order, the apply takes one
 * market row and no run row. Pass first, the apply waits for the company's row and answers stale
 * because the pass moved the company's quiet day, and the apply read again lands. Apply first,
 * the pass waits for the row at its place in the sweep and then sees the score, so a live signal
 * keeps the company from being quieted.
 */
async function applyAgainstTheDormancyPass(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const passFirst of [true, false]) {
    await snapshotCleanup(owner);
    const companyId = await snapshotCompany(
      owner,
      `sig-pass-${String(passFirst)}`,
    );
    const inputs = await signalInputs(owner, companyId);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query(
      `set local role ${passFirst ? "provena_migrator" : "provena_worker"}`,
    );
    const holding = passFirst
      ? await first.query(settleTodaySql)
      : await first.query(applySignalsSql, applyArguments(companyId, inputs));
    assert.equal(holding.rows[0]?.outcome, passFirst ? "settled" : "applied");

    await second.query("begin");
    await second.query(
      `set local role ${passFirst ? "provena_worker" : "provena_migrator"}`,
    );
    const waiting = passFirst
      ? second.query(applySignalsSql, applyArguments(companyId, inputs))
      : second.query(settleTodaySql);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, passFirst ? "stale" : "settled");

    if (passFirst) {
      assert.deepEqual(await signalState(owner, companyId), {
        changes: "none",
        live: 0,
        lock: 1,
        misses: 0,
        quiet: true,
        score: null,
        scored: null,
        signals: 0,
      });
      const fresh = await signalInputs(owner, companyId);
      const landed = await as(
        owner,
        "provena_worker",
        applySignalsSql,
        applyArguments(companyId, fresh),
      );
      assert.equal(landed.rows[0]?.outcome, "applied");
    }
    assert.deepEqual(await signalState(owner, companyId), {
      changes: "gained/rule_true",
      live: 1,
      lock: passFirst ? 2 : 1,
      misses: 0,
      quiet: passFirst,
      score: 30,
      scored: inputs.asOf,
      signals: 1,
    });
  }
  await snapshotCleanup(owner);
}

/**
 * An apply and the record of an Exa answer for the same company, in both orders, with no
 * deadlock: the record takes the job run, the snapshot and the run row and then the company's
 * market row, the apply takes that row and nothing before it. Record first, the apply waits for
 * the company and answers stale, because the answer moved the company since its read, and the
 * apply read again lands. Apply first, the record waits for the company and then goes on.
 */
async function applyAgainstARecordedAnswer(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const recordFirst of [true, false]) {
    await snapshotCleanup(owner);
    const held = await snapshotDispatching(
      owner,
      `sig-rec-${String(recordFirst)}`,
    );
    const inputs = await signalInputs(owner, held.companyId);
    const complete = [held.jobId, held.token, held.snapshotId, 7000];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = recordFirst
      ? await first.query(completeMissSql, complete)
      : await first.query(
          applySignalsSql,
          applyArguments(held.companyId, inputs),
        );
    assert.equal(
      holding.rows[0]?.outcome,
      recordFirst ? "recorded" : "applied",
    );

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = recordFirst
      ? second.query(applySignalsSql, applyArguments(held.companyId, inputs))
      : second.query(completeMissSql, complete);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, recordFirst ? "stale" : "recorded");

    if (recordFirst) {
      assert.deepEqual(await signalState(owner, held.companyId), {
        changes: "none",
        live: 0,
        lock: 1,
        misses: 1,
        quiet: false,
        score: null,
        scored: null,
        signals: 0,
      });
      const fresh = await signalInputs(owner, held.companyId);
      const landed = await as(
        owner,
        "provena_worker",
        applySignalsSql,
        applyArguments(held.companyId, fresh),
      );
      assert.equal(landed.rows[0]?.outcome, "applied");
    }
    assert.deepEqual(await signalState(owner, held.companyId), {
      changes: "gained/rule_true",
      live: 1,
      lock: 2,
      misses: 1,
      quiet: false,
      score: 30,
      scored: inputs.asOf,
      signals: 1,
    });
    assert.deepEqual(await jobState(owner, held.jobId), {
      claimed: false,
      error: null,
      status: "succeeded",
    });
  }
  await snapshotCleanup(owner);
}

// ---------------------------------------------------------------------------
// The market news research: the daily door, the record door and the two doors of a candidate's
// lookup, which share the run row, the market rows and the signals with the doors above.
// ---------------------------------------------------------------------------

const newsPromptId = "aa000000-0000-4000-8000-000000000002";
const enqueueNewsSql =
  "select outcome, run_date::text as run_date, industry_tasks, company_tasks from private.enqueue_market_news_research($1::uuid)";
const claimNewsSql =
  "select outcome, claim_token from private.claim_market_news_research($1::uuid)";
const beginNewsSql =
  "select outcome, ai_run_id from private.begin_market_news_research($1::uuid,$2::uuid)";
const recordNewsSql =
  "select outcome, signals_inserted, duplicates, candidates_queued, listed_recorded from private.record_market_news_research($1::uuid,$2::uuid,'succeeded',$3::jsonb,$4::jsonb,'[]'::jsonb,$5::jsonb,$6::integer,null,1000,200,'reported',2,'resp_lane',120000,'calculated')";
const beginNewsLookupSql =
  "select outcome, candidate_id from private.begin_market_news_company_lookup($1::uuid,$2::uuid,$3::uuid,null)";
const settleNewsLookupSql =
  "select outcome, signal_outcome from private.settle_market_news_company_lookup($1::uuid,'resolved',$2::text,$3::text,null,7000,true,null)";

const noNewsDrops = JSON.stringify(
  Object.fromEntries(marketNewsTaskDropReasons.map((reason) => [reason, 0])),
);

/**
 * Every row a news scenario or an earlier run wrote, children before parents: the candidates
 * and tasks, the signals and change rows of the companies the scenarios named, those companies
 * and the reservations that point at them, the jobs, events and AI runs of the research, and
 * the prompt row (version 2, which the news signal kinds migration activated) back to active,
 * stamped as that migration left it.
 */
async function newsCleanup(owner: Client) {
  await refreshRunCleanup(owner);
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query("delete from app.market_news_company_candidates");
  await owner.query("delete from app.market_news_tasks");
  // A stamp names a signal, so it is cleared before the signals go.
  await owner.query(
    `update app.market_companies set queue_first_signal_at=null, queue_first_signal_id=null
      where exa_company_id like 'exa-lane-nw-%'`,
  );
  await owner.query(
    "alter table app.market_signal_changes disable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signal_changes where market_company_id in
       (select id from app.market_companies where exa_company_id like 'exa-lane-nw-%')`,
  );
  await owner.query(
    "alter table app.market_signal_changes enable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signals where market_company_id in
       (select id from app.market_companies where exa_company_id like 'exa-lane-nw-%')`,
  );
  await owner.query(
    `delete from app.market_refresh_spend_reservations where market_company_id in
       (select id from app.market_companies where exa_company_id like 'exa-lane-nw-%')`,
  );
  await owner.query(
    "delete from app.market_companies where exa_company_id like 'exa-lane-nw-%'",
  );
  await owner.query(
    "delete from app.market_refresh_spend_reservations where purpose='news_research'",
  );
  await owner.query(
    "delete from app.job_runs where job_type='research-market-news-v1'",
  );
  await owner.query(
    "delete from app.outbox_events where event_type='provena/market-news.research.requested.v1'",
  );
  await owner.query(
    "delete from app.ai_runs where capability='market_news_research'",
  );
  await owner.query(
    "alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable",
  );
  await owner.query(
    `update app.ai_prompt_versions set activated_at=
       (select applied_at from app.schema_revisions where revision='20261129125525')
     where id=$1::uuid`,
    [newsPromptId],
  );
  await owner.query(
    "alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable",
  );
  await owner.query("commit");
}

async function activateNewsPrompt(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable",
  );
  await owner.query(
    "update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp() where id=$1::uuid",
    [newsPromptId],
  );
  await owner.query(
    "alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable",
  );
  await owner.query("commit");
}

/** A day of the research window, as the grounding writes it. */
async function newsDay(owner: Client, daysAgo: number) {
  const day = await owner.query<{ day: string }>(
    `select pg_catalog.to_char(${marketToday} - $1::integer, 'YYYY-MM-DD') as day`,
    [daysAgo],
  );
  return day.rows[0]!.day;
}

/** A tracked company with the best score of the day, so the daily door always picks it. */
async function newsCompany(owner: Client, label: string, exa?: string) {
  const id = randomUUID();
  const exaId = exa ?? `exa-lane-nw-${label}-${randomUUID().slice(0, 8)}`;
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(id,exa_company_id,name,entry_reason,openness_score,openness_scored_on,
        openness_policy_version_id,openness_rule_version)
     values($1::uuid,$2,$3,'role_target',99,${marketToday},'a5000000-0000-4000-8000-000000000001','market-signal-rules-v1')`,
    [id, exaId, `Lane News ${label}`],
  );
  return { exaId, id };
}

/**
 * A task of today for a company, or for an industry when the company is null, written with its
 * job and event as the daily door leaves them, then claimed and begun, so its call is
 * reserved and its AI run is open.
 */
async function newsBegun(
  owner: Client,
  label: string,
  companyId: string | null,
) {
  const taskId = randomUUID();
  const jobId = randomUUID();
  const outboxId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const run = await owner.query<{ id: string }>(
    `select id from app.market_refresh_runs where run_date=${marketToday}`,
  );
  await owner.query(
    `insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
     values($1::uuid,'market_news_task',$2::uuid,'provena/market-news.research.requested.v1','{}'::jsonb,1,$3,$4::uuid)`,
    [outboxId, taskId, `lane-nw:${outboxId}`, randomUUID()],
  );
  await owner.query(
    `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,workflow_outbox_event_id,refresh_bucket)
     values($1::uuid,'research-market-news-v1','bulk','market_news_task',$2::uuid,'pending',1,$3,'{}'::jsonb,$4::uuid,$5::uuid,${marketToday})`,
    [jobId, taskId, `lane-nw:${jobId}`, randomUUID(), outboxId],
  );
  await owner.query(
    `insert into app.market_news_tasks(id,run_id,research_on,scope,subject_key,industry_label,market_company_id,selection_rank,job_run_id)
     values($1::uuid,$2::uuid,${marketToday},$3,$4,$5,$6::uuid,1,$7::uuid)`,
    [
      taskId,
      run.rows[0]!.id,
      companyId === null ? "industry" : "company",
      companyId === null ? `industry:lane-${label}` : `company:${companyId}`,
      companyId === null ? `Lane ${label}` : null,
      companyId,
      jobId,
    ],
  );
  await owner.query("commit");
  const claimed = await as<{ claim_token: string; outcome: string }>(
    owner,
    "provena_worker",
    claimNewsSql,
    [jobId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const token = claimed.rows[0]!.claim_token;
  const begun = await as<{ ai_run_id: string; outcome: string }>(
    owner,
    "provena_worker",
    beginNewsSql,
    [jobId, token],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  return { aiRunId: begun.rows[0]!.ai_run_id, jobId, taskId, token };
}

/** One kept event of a tracked company, as the grounding gives it. */
async function newsEvent(
  owner: Client,
  companyId: string,
  path: string,
  daysAgo = 3,
) {
  return {
    detail: "scale_major",
    functionKey: null,
    kind: "layoffs",
    leaderRole: null,
    marketCompanyId: companyId,
    occurredOn: await newsDay(owner, daysAgo),
    publisher: "news.example.test",
    sourceUrl: `https://news.example.test/${path}`,
    strength: "high",
  };
}

function recordNewsArguments(
  task: { aiRunId: string; taskId: string },
  events: readonly object[],
  candidates: readonly object[] = [],
) {
  return [
    task.taskId,
    task.aiRunId,
    JSON.stringify(events),
    JSON.stringify(candidates),
    noNewsDrops,
    events.length + candidates.length,
  ];
}

/** What the research wrote for the companies a scenario named, as exact values. */
async function newsState(owner: Client, companyIds: readonly string[]) {
  const state = await as<{
    candidates: string;
    news_signals: number;
    reservations: number;
    tasks: string;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.market_signals
              where market_company_id = any($1::uuid[]) and origin='news_research')::integer as news_signals,
            coalesce((select pg_catalog.string_agg(task_row.scope || '/' || task_row.status || '/' || task_row.signals_inserted || '/' || task_row.duplicates,
                ',' order by task_row.scope, task_row.status, task_row.signals_inserted, task_row.duplicates)
              from app.market_news_tasks as task_row), 'none') as tasks,
            coalesce((select pg_catalog.string_agg(candidate_row.status, ',' order by candidate_row.status)
              from app.market_news_company_candidates as candidate_row), 'none') as candidates,
            (select pg_catalog.count(*) from app.market_refresh_spend_reservations
              where purpose='news_research')::integer as reservations`,
    [companyIds],
  );
  return state.rows[0];
}

/**
 * Two daily doors at once. The first queues the whole day and holds the run row; the second
 * waits for it, finds the day stamped and answers already_enqueued, queuing nothing: one task,
 * one job and one event for each subject the first queued, and the run row counts them once.
 */
async function twoNewsEnqueues(owner: Client, first: Client, second: Client) {
  await snapshotCleanup(owner);
  await activateNewsPrompt(owner);
  const company = await newsCompany(owner, "enqueue");
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const queued = await first.query<{
    company_tasks: number;
    industry_tasks: number;
    outcome: string;
  }>(enqueueNewsSql, [randomUUID()]);
  assert.equal(queued.rows[0]?.outcome, "queued");
  const total = queued.rows[0]!.company_tasks + queued.rows[0]!.industry_tasks;
  assert.ok(queued.rows[0]!.company_tasks >= 1);

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(enqueueNewsSql, [randomUUID()]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answered = await waiting;
  await second.query("commit");
  assert.deepEqual(
    { ...answered.rows[0], run_date: undefined },
    {
      company_tasks: 0,
      industry_tasks: 0,
      outcome: "already_enqueued",
      run_date: undefined,
    },
  );

  const day = await as<{
    events: number;
    jobs: number;
    mine: number;
    outcome: string;
    queued: number;
    tasks: number;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.market_news_tasks)::integer as tasks,
            (select pg_catalog.count(*) from app.job_runs
              where job_type='research-market-news-v1' and refresh_bucket=${marketToday})::integer as jobs,
            (select pg_catalog.count(*) from app.outbox_events
              where event_type='provena/market-news.research.requested.v1')::integer as events,
            (select pg_catalog.count(*) from app.market_news_tasks where market_company_id=$1::uuid)::integer as mine,
            run_row.news_enqueue_outcome as outcome,
            run_row.news_industry_tasks + run_row.news_company_tasks as queued
       from app.market_refresh_runs as run_row where run_row.run_date=${marketToday}`,
    [company.id],
  );
  assert.deepEqual(day.rows[0], {
    events: total,
    jobs: total,
    mine: 1,
    outcome: "queued",
    queued: total,
    tasks: total,
  });
  await snapshotCleanup(owner);
}

/**
 * Two answers that keep the same event of one company, from two tasks. The first stores the
 * signal and holds the day's run row; the second waits for it and, when it commits, finds the
 * event stored within the dedupe days and keeps none: one signal, the first task's, and the
 * second task counts a duplicate, with no deadlock.
 */
async function twoAnswersWithOneEvent(
  owner: Client,
  first: Client,
  second: Client,
) {
  await snapshotCleanup(owner);
  await activateNewsPrompt(owner);
  await seedSnapshotDay(owner, 50_000_000);
  const company = await newsCompany(owner, "two-answers");
  const one = await newsBegun(owner, "two-a", company.id);
  const two = await newsBegun(owner, "two-b", null);
  const event = await newsEvent(owner, company.id, "same-story");
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const holding = await first.query(
    recordNewsSql,
    recordNewsArguments(one, [event]),
  );
  assert.deepEqual(holding.rows[0], {
    candidates_queued: 0,
    duplicates: 0,
    listed_recorded: 0,
    outcome: "recorded",
    signals_inserted: 1,
  });

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query(
    recordNewsSql,
    recordNewsArguments(two, [{ ...event, sourceUrl: event.sourceUrl }]),
  );
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answered = await waiting;
  await second.query("commit");
  assert.deepEqual(answered.rows[0], {
    candidates_queued: 0,
    duplicates: 1,
    listed_recorded: 0,
    outcome: "recorded",
    signals_inserted: 0,
  });
  assert.deepEqual(await newsState(owner, [company.id]), {
    candidates: "none",
    news_signals: 1,
    reservations: 2,
    tasks: "company/recorded/1/0,industry/recorded/0/1",
  });
  await snapshotCleanup(owner);
}

/**
 * An answer that keeps an event of a company and the signals apply of the same company, in
 * both orders, with no deadlock: the record takes the run row and then the company's market
 * row, the apply takes that row and nothing before it. Record first, the apply waits for the
 * company and answers stale, because the news moved the company since its read, and the apply
 * read again lands. Apply first, the record waits for the company and then stores its signal.
 */
async function newsAnswerAgainstAnApply(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const recordFirst of [true, false]) {
    await snapshotCleanup(owner);
    await activateNewsPrompt(owner);
    await seedSnapshotDay(owner, 50_000_000);
    const company = await newsCompany(owner, `apply-${String(recordFirst)}`);
    const task = await newsBegun(owner, "apply", company.id);
    const event = await newsEvent(owner, company.id, "apply-story");
    const inputs = await signalInputs(owner, company.id);
    const record = recordNewsArguments(task, [event]);
    const apply = applyArguments(company.id, inputs);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = recordFirst
      ? await first.query(recordNewsSql, record)
      : await first.query(applySignalsSql, apply);
    assert.equal(
      holding.rows[0]?.outcome,
      recordFirst ? "recorded" : "applied",
    );

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = recordFirst
      ? second.query(applySignalsSql, apply)
      : second.query(recordNewsSql, record);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, recordFirst ? "stale" : "recorded");

    if (recordFirst) {
      const fresh = await signalInputs(owner, company.id);
      const landed = await as(
        owner,
        "provena_worker",
        applySignalsSql,
        applyArguments(company.id, fresh),
      );
      assert.equal(landed.rows[0]?.outcome, "applied");
    }
    assert.equal((await newsState(owner, [company.id]))?.news_signals, 1);
    assert.deepEqual(await signalState(owner, company.id), {
      changes: "gained/rule_true",
      live: 1,
      lock: 1,
      misses: 0,
      quiet: false,
      score: 30,
      scored: inputs.asOf,
      signals: 2,
    });
  }
  await snapshotCleanup(owner);
}

/**
 * The lookup that confirms a company a news candidate named and a Role's confirmation of the
 * same Exa id, in both orders, with no deadlock. Whichever tracks the company holds its market
 * row's insert, and the other waits for that insert, not for any lock of its own, then finds
 * the row: one market row, the first one's name and reason, the event stored as one signal and
 * the Role's company queued.
 */
async function newsConfirmationAgainstARoleConfirmation(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const newsFirst of [true, false]) {
    await snapshotCleanup(owner);
    await activateNewsPrompt(owner);
    await seedSnapshotDay(owner, 50_000_000);
    const exa = `exa-lane-nw-shared-${String(newsFirst)}-${randomUUID().slice(0, 8)}`;
    const subject = await newsCompany(owner, "shared-subject");
    const task = await newsBegun(owner, "shared", null);
    const candidate = {
      detail: "scale_major",
      domain: null,
      kind: "layoffs",
      leaderRole: null,
      name: "Lane News Shared",
      occurredOn: await newsDay(owner, 3),
      publisher: "news.example.test",
      sourceUrl: "https://news.example.test/shared-story",
      strength: "high",
    };
    const recorded = await as(
      owner,
      "provena_worker",
      recordNewsSql,
      recordNewsArguments(task, [], [candidate]),
    );
    assert.equal(recorded.rows[0]?.candidates_queued, 1);
    const candidateId = (
      await as<{ id: string }>(
        owner,
        "provena_migrator",
        "select id from app.market_news_company_candidates where task_id=$1::uuid",
        [task.taskId],
      )
    ).rows[0]!.id;
    const begun = await as(owner, "provena_worker", beginNewsLookupSql, [
      task.jobId,
      task.token,
      candidateId,
    ]);
    assert.equal(begun.rows[0]?.outcome, "admitted");

    const role = await createBuildRole(
      owner,
      world,
      `market-news-${String(newsFirst)}`,
    );
    const lookup = await pendingLookup(
      owner,
      world,
      role.roleId,
      "Lane News Role",
    );
    const settleArguments = [candidateId, exa, "Lane News Shared"];
    const roleArguments = [lookup.lookupId, exa, "Lane News Role"];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = newsFirst
      ? await first.query(settleNewsLookupSql, settleArguments)
      : await first.query(recordConfirmedSql, roleArguments);
    assert.equal(holding.rows[0]?.outcome, "recorded");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = newsFirst
      ? second.query(recordConfirmedSql, roleArguments)
      : second.query(settleNewsLookupSql, settleArguments);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, "recorded");

    const row = await marketRow(owner, exa);
    assert.equal(row?.rows, 1);
    assert.equal(row?.status, "tracked");
    assert.equal(row?.name, newsFirst ? "Lane News Shared" : "Lane News Role");
    assert.equal(row?.reason, newsFirst ? "news_event" : "role_target");
    assert.equal(await targetStatus(owner, lookup.targetId), "queued");
    assert.deepEqual(await newsState(owner, [subject.id]), {
      candidates: "confirmed",
      news_signals: 0,
      reservations: 1,
      tasks: "industry/confirming/1/0",
    });
    const stored = await as<{ signals: number }>(
      owner,
      "provena_migrator",
      `select pg_catalog.count(*)::integer as signals from app.market_signals as signal_row
        join app.market_companies as company_row on company_row.id = signal_row.market_company_id
       where company_row.exa_company_id=$1 and signal_row.origin='news_research'`,
      [exa],
    );
    assert.equal(stored.rows[0]?.signals, 1);
  }
  await snapshotCleanup(owner);
}

/**
 * An answer that keeps an event of a company and the dormancy pass, in both orders, with no
 * deadlock: the pass takes its own day's run row and then every market row in ascending order,
 * the record takes today's run row and then the company's row. Pass first, the record waits
 * for the company's row and then stores its signal. Record first, the pass waits for the row
 * at its place in the sweep and then goes on.
 */
async function newsAnswerAgainstTheDormancyPass(
  owner: Client,
  first: Client,
  second: Client,
) {
  for (const passFirst of [true, false]) {
    await snapshotCleanup(owner);
    await activateNewsPrompt(owner);
    await seedSnapshotDay(owner, 50_000_000);
    const company = await newsCompany(owner, `pass-${String(passFirst)}`);
    const task = await newsBegun(owner, "pass", company.id);
    const event = await newsEvent(owner, company.id, "pass-story");
    const record = recordNewsArguments(task, [event]);
    const day = new Date(
      Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 20_000) * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query(
      `set local role ${passFirst ? "provena_migrator" : "provena_worker"}`,
    );
    const holding = passFirst
      ? await first.query(
          "select outcome from private.settle_market_company_tracking($1::date)",
          [day],
        )
      : await first.query(recordNewsSql, record);
    assert.equal(holding.rows[0]?.outcome, passFirst ? "settled" : "recorded");

    await second.query("begin");
    await second.query(
      `set local role ${passFirst ? "provena_worker" : "provena_migrator"}`,
    );
    const waiting = passFirst
      ? second.query(recordNewsSql, record)
      : second.query(
          "select outcome from private.settle_market_company_tracking($1::date)",
          [day],
        );
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, passFirst ? "recorded" : "settled");

    assert.equal((await newsState(owner, [company.id]))?.news_signals, 1);
    assert.deepEqual(await signalState(owner, company.id), {
      changes: "none",
      live: 0,
      lock: 0,
      misses: 0,
      quiet: false,
      score: 99,
      scored: await newsDay(owner, 0),
      signals: 1,
    });
  }
  await snapshotCleanup(owner);
}

// ---------------------------------------------------------------------------
// The market group of a Role's target list: the claim of a cycle adds fitting market companies,
// reading the market rows and signals without a lock, so it races the doors that write a target
// (a build merge, a Member's removal, another Role's claim) by the lock they share and the doors
// that write a market row (the signals apply, the snapshot record, the dormancy pass, the news
// record) not at all. The signals apply also arms the queue-first stamp, which a dispatch of the
// same target reads without a lock.
// ---------------------------------------------------------------------------

const claimCycleSql =
  "select outcome from private.claim_autonomous_sourcing_cycle($1::uuid)";
const requestCycleSql =
  "select outcome, cycle_id from private.request_autonomous_sourcing_cycle($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)";
const marketGroupPolicy = "a5000000-0000-4000-8000-000000000001";

/**
 * Every row a market group scenario wrote that a market company keeps alive: the stamp that
 * names a signal is cleared so the signals can go, then the change rows (append-only, so the
 * guard is lifted for this one transaction, as the owner may), the signals and the companies,
 * children before parents.
 */
async function marketGroupCleanup(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `update app.market_companies set queue_first_signal_at=null, queue_first_signal_id=null
      where exa_company_id like 'exa-lane-mg-%' or exa_company_id like 'exa-%-lane-mg-%'`,
  );
  await owner.query(
    "alter table app.market_signal_changes disable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signal_changes where market_company_id in
       (select id from app.market_companies
         where exa_company_id like 'exa-lane-mg-%' or exa_company_id like 'exa-%-lane-mg-%')`,
  );
  await owner.query(
    "alter table app.market_signal_changes enable trigger market_signal_changes_immutable",
  );
  await owner.query(
    `delete from app.market_signals where market_company_id in
       (select id from app.market_companies
         where exa_company_id like 'exa-lane-mg-%' or exa_company_id like 'exa-%-lane-mg-%')`,
  );
  await owner.query(
    `delete from app.market_companies
      where exa_company_id like 'exa-lane-mg-%' or exa_company_id like 'exa-%-lane-mg-%'`,
  );
  await owner.query("commit");
}

/**
 * A market company that fits any Role whose companies share its industry: tracked, 500 people
 * counted today, and scored 90 today.
 */
async function marketGroupCompany(
  owner: Client,
  exa: string,
  name: string,
  industry: string,
) {
  const id = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(id,exa_company_id,name,entry_reason,industries,latest_headcount,latest_snapshot_on,
        openness_score,openness_scored_on,openness_policy_version_id,openness_rule_version)
     values($1::uuid,$2,$3,'role_target',array[$4]::text[],500,${marketToday},90,${marketToday},$5::uuid,'market-signal-rules-v1')`,
    [id, exa, name, industry, marketGroupPolicy],
  );
  return id;
}

/** An existing market company made a candidate for the Roles of an industry. */
async function makeMarketCandidate(
  owner: Client,
  companyId: string,
  industry: string,
) {
  await as(
    owner,
    "provena_migrator",
    `update app.market_companies set industries=array[$2]::text[], latest_headcount=500,
        latest_snapshot_on=${marketToday}, openness_score=90, openness_scored_on=${marketToday},
        openness_policy_version_id=$3::uuid, openness_rule_version='market-signal-rules-v1'
      where id=$1::uuid`,
    [companyId, industry, marketGroupPolicy],
  );
}

type MarketGroupRole = Readonly<{
  cycleId: string;
  industry: string;
  roleId: string;
  version: string;
}>;

/**
 * A Role with an approved Role Brain, the engine on, one listed company a market company shares an
 * industry with, and a cycle a Member asked for that no worker has claimed yet.
 */
async function marketGroupRole(
  owner: Client,
  world: World,
  label: string,
  industry: string,
): Promise<MarketGroupRole> {
  const role = await createBuildRole(owner, world, `group-${label}`);
  const anchor = marketId(`mg-anchor-${label}`);
  await marketGroupCompany(owner, anchor, "Lane Anchor", industry);
  const targetId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,provider_company_id,name,source_group,status)
     values($1::uuid,$2::uuid,'exa',$3,'Lane Anchor','recommended','queued')`,
    [targetId, role.roleId, anchor],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_target_company_sources(role_id,target_company_id,source_group,reason,ordinal)
     values($1::uuid,$2::uuid,'recommended','Lane anchor.',1)`,
    [role.roleId, targetId],
  );
  await owner.query("commit");
  const requested = await as<{ outcome: string; cycle_id: string }>(
    owner,
    "provena_web",
    requestCycleSql,
    [
      world.first.member,
      world.first.auth,
      role.roleId,
      randomUUID(),
      randomUUID(),
    ],
  );
  assert.equal(requested.rows[0]?.outcome, "requested");
  return {
    cycleId: requested.rows[0]!.cycle_id,
    industry,
    roleId: role.roleId,
    version: role.version,
  };
}

function laneIndustry() {
  return `Lane Industry ${randomUUID().slice(0, 8)}`;
}

/** What a Role holds for one Exa id and what the claim wrote, as exact values. */
async function marketGroupState(owner: Client, roleId: string, exa: string) {
  const state = await as<{
    audits: number;
    cycle: string;
    groups: string;
    removed: boolean | null;
    source: string | null;
    targets: number;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies
              where role_id=$1::uuid and provider_company_id=$2)::integer as targets,
            (select target_row.source_group from app.autonomous_sourcing_target_companies as target_row
              where target_row.role_id=$1::uuid and target_row.provider_company_id=$2) as source,
            (select target_row.excluded from app.autonomous_sourcing_target_companies as target_row
              where target_row.role_id=$1::uuid and target_row.provider_company_id=$2) as removed,
            coalesce((select pg_catalog.string_agg(source_row.source_group, ',' order by source_row.source_group)
              from app.autonomous_sourcing_target_company_sources as source_row
              join app.autonomous_sourcing_target_companies as target_row
                on target_row.id=source_row.target_company_id
              where target_row.role_id=$1::uuid and target_row.provider_company_id=$2), 'none') as groups,
            (select pg_catalog.count(*) from app.audit_events
              where action='autonomous_sourcing.market_targets_added' and resource_id=$1::uuid)::integer as audits,
            (select cycle_row.status from app.autonomous_sourcing_cycles as cycle_row
              where cycle_row.role_id=$1::uuid order by cycle_row.cycle_number desc limit 1) as cycle`,
    [roleId, exa],
  );
  return state.rows[0];
}

/**
 * One statement as the given role in an open transaction, with the SQLSTATE of a failure kept
 * instead of thrown, so a deadlock (40P01) or a unique violation (23505) shows in the
 * assertion that names the outcome.
 */
async function attempt(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  try {
    const result = await connection.query<{ outcome: string }>(sql, [
      ...values,
    ]);
    return { code: undefined, outcome: result.rows[0]?.outcome };
  } catch (error) {
    await connection.query("rollback");
    return {
      code: (error as { code?: string }).code ?? "unknown",
      outcome: undefined,
    };
  }
}

/**
 * The claim that opens a cycle adds a company, and a target list build merges a recommendation of
 * the same Exa id into the same Role, in both orders. They meet at the Role's unique index on the
 * Exa id: the second waits for the first's insert, then does nothing, so one target holds the id
 * and neither door raises a unique violation or a deadlock. Claim first, the merge adds its
 * recommendation to the market company; merge first, the claim skips the company and writes no
 * audit row.
 */
async function claimAgainstABuildMerge(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const claimFirst of [true, false]) {
    await marketGroupCleanup(owner);
    const role = await marketGroupRole(
      owner,
      world,
      `merge-${String(claimFirst)}`,
      laneIndustry(),
    );
    const exa = marketId("mg-merge");
    await marketGroupCompany(owner, exa, "Lane Merge Candidate", role.industry);
    const build = await createConfirmingBuild(
      owner,
      world,
      role,
      `mg-merge-${String(claimFirst)}`,
    );
    await as(
      owner,
      "provena_migrator",
      `insert into app.autonomous_sourcing_target_proposals(role_id,build_id,kind,ordinal,name,reason,confirmation_status,provider_company_id,canonical_name)
       values($1::uuid,$2::uuid,'recommended',1,'Lane Merge Candidate','Recommended.','confirmed',$3,'Lane Merge Candidate')`,
      [role.roleId, build.buildId, exa],
    );
    const claimArguments = [role.cycleId];
    const mergeArguments = [build.buildId, build.claimToken];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = await first.query(
      claimFirst ? claimCycleSql : completeBuildSql,
      claimFirst ? claimArguments : mergeArguments,
    );
    assert.equal(
      holding.rows[0]?.outcome,
      claimFirst ? "claimed" : "completed",
    );

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = second.query(
      claimFirst ? completeBuildSql : claimCycleSql,
      claimFirst ? mergeArguments : claimArguments,
    );
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(
      answered.rows[0]?.outcome,
      claimFirst ? "completed" : "claimed",
    );

    assert.deepEqual(await marketGroupState(owner, role.roleId, exa), {
      audits: claimFirst ? 1 : 0,
      cycle: "planning",
      groups: claimFirst ? "market,recommended" : "recommended",
      removed: false,
      source: claimFirst ? "market" : "recommended",
      targets: 1,
    });
    const proposal = await as<{ merge: string }>(
      owner,
      "provena_migrator",
      "select merge_outcome as merge from app.autonomous_sourcing_target_proposals where build_id=$1::uuid",
      [build.buildId],
    );
    assert.equal(proposal.rows[0]?.merge, claimFirst ? "merged" : "added");
  }
  await marketGroupCleanup(owner);
}

/** The backend pids a session waits for, in no order. */
async function blockers(owner: Client, pid: number) {
  const state = await owner.query<{ pids: number[] }>(
    "select pg_blocking_pids($1::integer) as pids",
    [pid],
  );
  return state.rows[0]?.pids ?? [];
}

/**
 * The claim that opens a cycle and a build's merge list the same companies in opposite order: the
 * claim adds a, b, c by score and Exa id, the merge recommends c, b, a. Both insert into the
 * Role's unique index on the Exa id, so without a lock they share first, each would hold the
 * entry the other needs next and Postgres would end one with a deadlock (40P01). A third session
 * holds an uncommitted target for b, which stops whichever door goes first between its first and
 * second insert, so the interleaving is made by the database and not by a sleep. Both doors hold
 * the Role row for no key update, so the second waits for the first's whole transaction, not for one
 * index entry: the first waits only for the third session, the second waits for the first, and when
 * the third session gives b up the first finishes, the second runs on what it left, and neither raises.
 * Claim first, the market group holds a, b and c and the merge adds its recommendation to each;
 * merge first, the claim finds all three listed and adds none.
 */
async function claimAgainstAMergeInOppositeOrder(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const gate = client("gate");
  await gate.connect();
  try {
    for (const claimFirst of [true, false]) {
      await marketGroupCleanup(owner);
      const role = await marketGroupRole(
        owner,
        world,
        `opposite-${String(claimFirst)}`,
        laneIndustry(),
      );
      // The labels differ before the random part, so a sorts before b and b before c in byte order.
      const a = marketId("mg-opposite-a");
      const b = marketId("mg-opposite-b");
      const c = marketId("mg-opposite-c");
      for (const [exa, name] of [
        [a, "Lane Opposite A"],
        [b, "Lane Opposite B"],
        [c, "Lane Opposite C"],
      ] as const) {
        await marketGroupCompany(owner, exa, name, role.industry);
      }
      const build = await createConfirmingBuild(
        owner,
        world,
        role,
        `mg-opposite-${String(claimFirst)}`,
      );
      for (const [ordinal, exa, name] of [
        [1, c, "Lane Opposite C"],
        [2, b, "Lane Opposite B"],
        [3, a, "Lane Opposite A"],
      ] as const) {
        await as(
          owner,
          "provena_migrator",
          `insert into app.autonomous_sourcing_target_proposals(role_id,build_id,kind,ordinal,name,reason,confirmation_status,provider_company_id,canonical_name)
           values($1::uuid,$2::uuid,'recommended',$3::integer,$4,'Recommended.','confirmed',$5,$4)`,
          [role.roleId, build.buildId, ordinal, name, exa],
        );
      }
      const claim = (connection: Client) =>
        attempt(connection, "provena_worker", claimCycleSql, [role.cycleId]);
      const merge = (connection: Client) =>
        attempt(connection, "provena_worker", completeBuildSql, [
          build.buildId,
          build.claimToken,
        ]);
      const holderPid = await backendPid(first);
      const waiterPid = await backendPid(second);
      const gatePid = await backendPid(gate);

      await gate.query("begin");
      await gate.query("set local role provena_migrator");
      await gate.query(
        `insert into app.autonomous_sourcing_target_companies(role_id,provider,provider_company_id,name,source_group,status)
         values($1::uuid,'exa',$2,'Lane Opposite B','market','queued')`,
        [role.roleId, b],
      );

      const holding = (claimFirst ? claim : merge)(first);
      let waits: { holderOnGate: boolean; waiterOnHolder: boolean };
      let held: Awaited<typeof holding>;
      let waited: Awaited<typeof holding>;
      try {
        await blocked(owner, holderPid);
        const waiting = (claimFirst ? merge : claim)(second);
        await blocked(owner, waiterPid);
        waits = {
          holderOnGate: (await blockers(owner, holderPid)).includes(gatePid),
          waiterOnHolder: (await blockers(owner, waiterPid)).includes(
            holderPid,
          ),
        };
        await gate.query("rollback");
        held = await holding;
        if (held.code === undefined) await first.query("commit");
        waited = await waiting;
        if (waited.code === undefined) await second.query("commit");
      } finally {
        await gate.query("rollback").catch(() => undefined);
      }
      assert.deepEqual(
        {
          claim: claimFirst ? held.code : waited.code,
          merge: claimFirst ? waited.code : held.code,
        },
        { claim: undefined, merge: undefined },
        "neither door is ended by a deadlock (40P01) or a unique violation (23505)",
      );
      assert.deepEqual(waits, { holderOnGate: true, waiterOnHolder: true });
      assert.deepEqual(
        [held.outcome, waited.outcome],
        claimFirst ? ["claimed", "completed"] : ["completed", "claimed"],
      );

      for (const exa of [a, b, c]) {
        assert.deepEqual(await marketGroupState(owner, role.roleId, exa), {
          audits: claimFirst ? 1 : 0,
          cycle: "planning",
          groups: claimFirst ? "market,recommended" : "recommended",
          removed: false,
          source: claimFirst ? "market" : "recommended",
          targets: 1,
        });
      }
      const merged = await as<{ outcome: string; exa: string }>(
        owner,
        "provena_migrator",
        `select merge_outcome as outcome, provider_company_id as exa
           from app.autonomous_sourcing_target_proposals
          where build_id=$1::uuid order by ordinal`,
        [build.buildId],
      );
      assert.deepEqual(
        merged.rows,
        [c, b, a].map((exa) => ({
          exa,
          outcome: claimFirst ? "merged" : "added",
        })),
      );
      const audit = await as<{ added: number }>(
        owner,
        "provena_migrator",
        `select (after_json->>'addedCount')::integer as added from app.audit_events
          where action='autonomous_sourcing.market_targets_added' and resource_id=$1::uuid`,
        [role.roleId],
      );
      assert.deepEqual(audit.rows, claimFirst ? [{ added: 3 }] : []);
    }
    await marketGroupCleanup(owner);
  } finally {
    await gate.query("rollback").catch(() => undefined);
    await gate.end().catch(() => undefined);
  }
}

type MarketDoor = "apply" | "complete" | "news" | "pass";

/**
 * A door that writes the market row of a company, and the company made a candidate for the
 * Role's industry. The door is the signals apply, the record of an Exa snapshot (the completion
 * of the daily lookup), the dormancy pass or the record of a news answer.
 */
async function marketDoorPlan(
  owner: Client,
  door: MarketDoor,
  industry: string,
) {
  if (door === "apply") {
    const exa = marketId("mg-apply");
    const companyId = await marketGroupCompany(
      owner,
      exa,
      "Lane Apply",
      industry,
    );
    const inputs = await signalInputs(owner, companyId);
    return {
      companyId,
      exa,
      expected: "applied",
      run: (connection: Client) =>
        attempt(
          connection,
          "provena_worker",
          applySignalsSql,
          applyArguments(companyId, inputs),
        ),
    };
  }
  if (door === "complete") {
    const held = await snapshotDispatching(owner, "mg-complete");
    await makeMarketCandidate(owner, held.companyId, industry);
    const row = await as<{ exa: string }>(
      owner,
      "provena_migrator",
      "select exa_company_id as exa from app.market_companies where id=$1::uuid",
      [held.companyId],
    );
    return {
      companyId: held.companyId,
      exa: row.rows[0]!.exa,
      expected: "recorded",
      run: (connection: Client) =>
        attempt(connection, "provena_worker", completeMissSql, [
          held.jobId,
          held.token,
          held.snapshotId,
          7000,
        ]),
    };
  }
  if (door === "news") {
    const company = await newsCompany(owner, "mg");
    await makeMarketCandidate(owner, company.id, industry);
    const task = await newsBegun(owner, "mg", company.id);
    const event = await newsEvent(owner, company.id, "mg-story");
    return {
      companyId: company.id,
      exa: company.exaId,
      expected: "recorded",
      run: (connection: Client) =>
        attempt(
          connection,
          "provena_worker",
          recordNewsSql,
          recordNewsArguments(task, [event]),
        ),
    };
  }
  const exa = marketId("mg-pass");
  const companyId = await marketGroupCompany(owner, exa, "Lane Pass", industry);
  return {
    companyId,
    exa,
    expected: "settled",
    run: (connection: Client) =>
      attempt(connection, "provena_migrator", settleTodaySql, []),
  };
}

/**
 * The claim adds a market company while another door writes that company's market row, in both
 * orders and for each such door: the signals apply, the completion of an Exa snapshot, the
 * dormancy pass and the record of a news answer. The claim reads the market row without a lock, so
 * neither waits for the other: the second door answers while the first still holds its
 * transaction, nothing is blocked, and no deadlock (40P01) or unique violation is raised. The
 * Role holds the company as a market target, and the door wrote what it always writes.
 */
async function claimAgainstAMarketDoor(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const door of ["apply", "complete", "pass", "news"] as const) {
    for (const doorFirst of [true, false]) {
      await snapshotCleanup(owner);
      await seedSnapshotDay(owner, 50_000_000);
      if (door === "news") await activateNewsPrompt(owner);
      const role = await marketGroupRole(
        owner,
        world,
        `${door}-${String(doorFirst)}`,
        laneIndustry(),
      );
      const plan = await marketDoorPlan(owner, door, role.industry);
      const before = await marketRow(owner, plan.exa);
      const doorConnection = doorFirst ? first : second;
      const claimConnection = doorFirst ? second : first;
      const doorPid = await backendPid(doorConnection);
      const claimPid = await backendPid(claimConnection);

      const doorResult = await plan.run(doorConnection);
      assert.deepEqual(doorResult, { code: undefined, outcome: plan.expected });
      const claimResult = await attempt(
        claimConnection,
        "provena_worker",
        claimCycleSql,
        [role.cycleId],
      );
      assert.deepEqual(claimResult, { code: undefined, outcome: "claimed" });
      // Both transactions are still open and neither waits for the other.
      const waits = await owner.query<{ pid: number; blockers: number }>(
        "select pid, cardinality(pg_blocking_pids(pid))::integer as blockers from pg_stat_activity where pid = any($1::integer[]) order by pid",
        [[doorPid, claimPid]],
      );
      assert.deepEqual(
        waits.rows.map((row) => row.blockers),
        [0, 0],
      );
      await first.query("commit");
      await second.query("commit");

      assert.deepEqual(await marketGroupState(owner, role.roleId, plan.exa), {
        audits: 1,
        cycle: "planning",
        groups: "market",
        removed: false,
        source: "market",
        targets: 1,
      });
      const after = await marketRow(owner, plan.exa);
      assert.equal(after?.rows, 1);
      if (door === "apply") {
        // Only the apply wrote the company: the claim took no market row lock and wrote none.
        assert.equal((after?.lock ?? 0) - (before?.lock ?? 0), 1);
        const stamp = await as<{ armed: boolean }>(
          owner,
          "provena_migrator",
          "select queue_first_signal_at is not null and queue_first_signal_id is not null as armed from app.market_companies where id=$1::uuid",
          [plan.companyId],
        );
        assert.equal(stamp.rows[0]?.armed, true);
      }
    }
  }
  await snapshotCleanup(owner);
}

/**
 * The signals apply that arms the queue-first stamp, and the dispatch of a search of the same
 * target, in both orders. The apply writes only the company's market row and the dispatch reads
 * that row without a lock, so neither waits for the other. The dispatch sees what was committed
 * when it began, so its snapshot is empty in both orders; the stamp is armed after the Role's
 * latest dispatch only when the apply began later than the dispatch. A dispatch that began
 * before the signal leaves the stamp armed.
 */
async function applyMarkerAgainstADispatch(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const applyFirst of [true, false]) {
    await snapshotCleanup(owner);
    const cycle = await createCycle(
      owner,
      world,
      `lane-mg-marker-${String(applyFirst)}`,
    );
    const stage = await claimStage(owner, cycle);
    const target = cycle.targets[0]!;
    const search = stage.searches.get(target);
    assert.ok(search);
    const provider = await as<{ provider: string }>(
      owner,
      "provena_migrator",
      "select provider_company_id as provider from app.autonomous_sourcing_target_companies where id=$1::uuid",
      [target],
    );
    const companyId = await marketGroupCompany(
      owner,
      provider.rows[0]!.provider,
      "Lane Marker",
      "Lane Industry Marker",
    );
    const inputs = await signalInputs(owner, companyId);
    const holdingConnection = applyFirst ? first : second;
    const otherConnection = applyFirst ? second : first;
    const applyStatement = [
      applySignalsSql,
      applyArguments(companyId, inputs),
    ] as const;
    const dispatchStatement = [
      markSql,
      [cycle.cycleId, stage.claimToken, search],
    ] as const;
    const [heldSql, heldValues] = applyFirst
      ? applyStatement
      : dispatchStatement;
    const [otherSql, otherValues] = applyFirst
      ? dispatchStatement
      : applyStatement;
    const holdingPid = await backendPid(holdingConnection);
    const otherPid = await backendPid(otherConnection);

    const holding = await attempt(
      holdingConnection,
      "provena_worker",
      heldSql,
      heldValues,
    );
    assert.deepEqual(holding, {
      code: undefined,
      outcome: applyFirst ? "applied" : "dispatched",
    });
    // The second door runs on the other connection while the first still holds its transaction.
    const answered = await attempt(
      otherConnection,
      "provena_worker",
      otherSql,
      otherValues,
    );
    assert.deepEqual(answered, {
      code: undefined,
      outcome: applyFirst ? "dispatched" : "applied",
    });
    const waits = await owner.query<{ blockers: number }>(
      "select cardinality(pg_blocking_pids(pid))::integer as blockers from pg_stat_activity where pid = any($1::integer[]) order by pid",
      [[holdingPid, otherPid]],
    );
    assert.deepEqual(
      waits.rows.map((row) => row.blockers),
      [0, 0],
    );
    await first.query("commit");
    await second.query("commit");

    const state = await as<{
      armed_after_dispatch: boolean;
      kinds: string | null;
      status: string;
    }>(
      owner,
      "provena_migrator",
      `select search_row.status, search_row.market_signal_kinds::text as kinds,
              (company_row.queue_first_signal_at > search_row.dispatched_at) as armed_after_dispatch
         from app.autonomous_sourcing_searches as search_row
         cross join app.market_companies as company_row
        where search_row.id=$1::uuid and company_row.id=$2::uuid`,
      [search, companyId],
    );
    assert.deepEqual(state.rows[0], {
      armed_after_dispatch: !applyFirst,
      kinds: "{}",
      status: "dispatched",
    });
  }
  await snapshotCleanup(owner);
}

/**
 * The claim replayed after its lease lapsed, and a Member removing the company the first claim
 * added, in both orders. The removal takes the open cycle first, as every door that edits the
 * list does, and the claim locks the same cycle, so they serialize on it: the one that comes
 * second waits for the first. The company ends removed, listed once, with the one audit row of
 * the first claim, and the replay adds none.
 */
async function claimAgainstARemoval(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const claimFirst of [true, false]) {
    await marketGroupCleanup(owner);
    const role = await marketGroupRole(
      owner,
      world,
      `remove-${String(claimFirst)}`,
      laneIndustry(),
    );
    const exa = marketId("mg-remove");
    await marketGroupCompany(owner, exa, "Lane Removed", role.industry);
    const added = await as<{ outcome: string }>(
      owner,
      "provena_worker",
      claimCycleSql,
      [role.cycleId],
    );
    assert.equal(added.rows[0]?.outcome, "claimed");
    const listed = await marketGroupState(owner, role.roleId, exa);
    assert.deepEqual(listed, {
      audits: 1,
      cycle: "planning",
      groups: "market",
      removed: false,
      source: "market",
      targets: 1,
    });
    const target = await as<{ id: string }>(
      owner,
      "provena_migrator",
      "select id from app.autonomous_sourcing_target_companies where role_id=$1::uuid and provider_company_id=$2",
      [role.roleId, exa],
    );
    await as(
      owner,
      "provena_migrator",
      `update app.job_runs set lease_expires_at=pg_catalog.transaction_timestamp() - interval '1 second'
        where id=(select job_run_id from app.autonomous_sourcing_cycles where id=$1::uuid)`,
      [role.cycleId],
    );
    const removeArguments = [
      world.first.member,
      world.first.auth,
      role.roleId,
      target.rows[0]!.id,
      0,
      randomUUID(),
      randomUUID(),
    ];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query(
      `set local role ${claimFirst ? "provena_worker" : "provena_web"}`,
    );
    const holding = await first.query(
      claimFirst ? claimCycleSql : removeSql,
      claimFirst ? [role.cycleId] : removeArguments,
    );
    assert.equal(holding.rows[0]?.outcome, claimFirst ? "claimed" : "removed");

    await second.query("begin");
    await second.query(
      `set local role ${claimFirst ? "provena_web" : "provena_worker"}`,
    );
    const waiting = second.query(
      claimFirst ? removeSql : claimCycleSql,
      claimFirst ? removeArguments : [role.cycleId],
    );
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, claimFirst ? "removed" : "claimed");

    assert.deepEqual(await marketGroupState(owner, role.roleId, exa), {
      audits: 1,
      cycle: "planning",
      groups: "market",
      removed: true,
      source: "market",
      targets: 1,
    });
  }
  await marketGroupCleanup(owner);
}

/**
 * Two Roles of one industry open a cycle at once and both are given the same market company.
 * The claims share only the market row, which neither locks, so the second answers while the first
 * still holds its transaction. Each Role ends with its own market target and one audit row, and
 * the market company was not written.
 */
async function twoClaimsSelectOneCompany(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await marketGroupCleanup(owner);
  const industry = laneIndustry();
  const firstRole = await marketGroupRole(owner, world, "twin-a", industry);
  const secondRole = await marketGroupRole(owner, world, "twin-b", industry);
  const exa = marketId("mg-twin");
  await marketGroupCompany(owner, exa, "Lane Twin", industry);
  const before = await marketRow(owner, exa);
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const holding = await first.query(claimCycleSql, [firstRole.cycleId]);
  assert.equal(holding.rows[0]?.outcome, "claimed");
  const answered = await attempt(second, "provena_worker", claimCycleSql, [
    secondRole.cycleId,
  ]);
  assert.deepEqual(answered, { code: undefined, outcome: "claimed" });
  const waits = await owner.query<{ blockers: number }>(
    "select cardinality(pg_blocking_pids(pid))::integer as blockers from pg_stat_activity where pid = any($1::integer[]) order by pid",
    [[firstPid, secondPid]],
  );
  assert.deepEqual(
    waits.rows.map((row) => row.blockers),
    [0, 0],
  );
  await first.query("commit");
  await second.query("commit");

  for (const role of [firstRole, secondRole]) {
    assert.deepEqual(await marketGroupState(owner, role.roleId, exa), {
      audits: 1,
      cycle: "planning",
      groups: "market",
      removed: false,
      source: "market",
      targets: 1,
    });
  }
  assert.deepEqual(await marketRow(owner, exa), before);
  await marketGroupCleanup(owner);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main().catch(() => {
    console.error("Autonomous sourcing target list concurrency failed.");
    process.exitCode = 1;
  });
}

// ---------------------------------------------------------------------------
// An operator's change to the autonomous sourcing settings. The set door takes the actor's Member row
// for share, then the policy's advisory lock (which no other door takes), then the unique keys of the
// change row and its version row. Against another set the second waits on the advisory lock and then
// compares the version it sees. Against a Member row update the pair waits on that one row in either
// order. Against a cycle that opens it waits for nobody and nobody for it, because the opener only
// reads the current version and a version is immutable, so the cycle pins exactly the version it read.
// They follow the invocation of main() because they are the newest scenarios and nothing above names
// them, and they precede the listing day scenarios, whose body ends at the end of the file.
// ---------------------------------------------------------------------------

const setPolicySql =
  "select outcome, version_number, policy_version_id::text as policy_version_id, changed_keys::text as changed_keys, problems, roles_over_monthly_cap from private.set_autonomous_sourcing_policy($1::uuid,$2::integer,$3::jsonb,$4::text)";

/**
 * Every change and operator version gone, leaving the one seeded version. The audit rows are
 * append-only and stay, and no row counts them without naming a change. The lane runs only on the
 * disposable local database, as the cleanups above it delete every snapshot there.
 */
async function policyCleanup(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  for (const trigger of [
    "autonomous_sourcing_policy_changes_immutable",
    "autonomous_sourcing_policy_changes_materialize",
  ]) {
    await owner.query(
      `alter table app.autonomous_sourcing_policy_changes disable trigger ${trigger}`,
    );
  }
  await owner.query(
    "alter table app.autonomous_sourcing_policy_versions disable trigger autonomous_sourcing_policy_versions_immutable",
  );
  await owner.query(
    "delete from app.autonomous_sourcing_policy_versions where origin='operator'",
  );
  await owner.query("delete from app.autonomous_sourcing_policy_changes");
  await owner.query(
    "alter table app.autonomous_sourcing_policy_versions enable trigger autonomous_sourcing_policy_versions_immutable",
  );
  for (const trigger of [
    "autonomous_sourcing_policy_changes_immutable",
    "autonomous_sourcing_policy_changes_materialize",
  ]) {
    await owner.query(
      `alter table app.autonomous_sourcing_policy_changes enable trigger ${trigger}`,
    );
  }
  await owner.query("commit");
}

async function policyState(owner: Client) {
  const state = await as<{
    audits: number;
    changes: number;
    current: string;
    reasons: string;
    versions: number;
  }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.count(*) from app.autonomous_sourcing_policy_changes)::integer as changes,
            (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions)::integer as versions,
            (select pg_catalog.count(*) from app.audit_events as audit_row
              join app.autonomous_sourcing_policy_changes as change_row on change_row.id = audit_row.resource_id
              where audit_row.action='autonomous_sourcing.policy_changed')::integer as audits,
            (select current_policy.version_number || ':' || current_policy.profiles_per_company
               from private.current_autonomous_sourcing_policy() as current_policy) as current,
            coalesce((select pg_catalog.string_agg(change_row.version_number || '=' || change_row.change_reason, ',' order by change_row.version_number)
               from app.autonomous_sourcing_policy_changes as change_row), '') as reasons`,
  );
  return state.rows[0];
}

async function waitsOnTheAdvisoryLock(owner: Client, pid: number) {
  const state = await owner.query<{
    wait_event: string | null;
    wait_event_type: string | null;
  }>(
    "select wait_event_type, wait_event from pg_stat_activity where pid = $1::integer",
    [pid],
  );
  assert.deepEqual(state.rows[0], {
    wait_event: "advisory",
    wait_event_type: "Lock",
  });
}

/**
 * Two sets with the same expected version, each in one transaction. The first holds the advisory lock
 * and its new rows; the second waits on that lock, proven by pg_blocking_pids and the lock's wait event,
 * and after the commit reads the version the first made: a set with other values is a version conflict
 * that writes nothing, a set with the same values is unchanged. The loser's values appear nowhere, and
 * the winner's version, audit row and reason are exact. The race is proven with the sessions in both
 * orders.
 */
async function twoPolicySets(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const [firstValue, secondValue, outcome] of [
    [20, 30, "version_conflict"],
    [30, 20, "version_conflict"],
    [20, 20, "unchanged"],
  ] as const) {
    await policyCleanup(owner);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_migrator");
    const held = await first.query(setPolicySql, [
      world.first.member,
      1,
      JSON.stringify({ profiles_per_company: firstValue }),
      "Lane first change.",
    ]);
    assert.equal(held.rows[0]?.outcome, "changed");
    assert.equal(held.rows[0]?.version_number, 2);

    await second.query("begin");
    await second.query("set local role provena_migrator");
    const waiting = second.query(setPolicySql, [
      world.second.member,
      1,
      JSON.stringify({ profiles_per_company: secondValue }),
      "Lane second change.",
    ]);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await waitsOnTheAdvisoryLock(owner, waiterPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    assert.deepEqual(answered.rows[0], {
      changed_keys: outcome === "unchanged" ? "{}" : null,
      outcome,
      policy_version_id: held.rows[0]?.policy_version_id,
      problems: null,
      roles_over_monthly_cap: outcome === "unchanged" ? 0 : null,
      version_number: 2,
    });
    assert.deepEqual(await policyState(owner), {
      audits: 1,
      changes: 1,
      current: `2:${firstValue}`,
      reasons: "2=Lane first change.",
      versions: 2,
    });
  }
  await policyCleanup(owner);
  assert.deepEqual(await policyState(owner), {
    audits: 0,
    changes: 0,
    current: "1:50",
    reasons: "",
    versions: 1,
  });
}

/**
 * A set against an update of the actor's Member row, in both orders. The set holds the row for share
 * and the update waits for it; or the update holds the row and the set waits at its first lock, before
 * it takes the advisory lock. Each wait is on that one row, the other session never waits for the
 * advisory lock the first takes after it, and the pair ends with the change made and the update applied.
 */
async function policySetAgainstTheActorRow(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const setFirst of [true, false]) {
    await policyCleanup(owner);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const update = `update app.members set display_name='Lane operator' where id=$1::uuid`;
    const set = [
      world.first.member,
      1,
      JSON.stringify({ profiles_per_company: 20 }),
      "Lane actor row change.",
    ];

    await first.query("begin");
    await first.query("set local role provena_migrator");
    const holding = setFirst
      ? await first.query(setPolicySql, set)
      : await first.query(update, [world.first.member]);
    if (setFirst) assert.equal(holding.rows[0]?.outcome, "changed");

    await second.query("begin");
    await second.query("set local role provena_migrator");
    const waiting = setFirst
      ? second.query(update, [world.first.member])
      : second.query(setPolicySql, set);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    if (!setFirst) assert.equal(answered.rows[0]?.outcome, "changed");
    assert.deepEqual(await policyState(owner), {
      audits: 1,
      changes: 1,
      current: "2:20",
      reasons: "2=Lane actor row change.",
      versions: 2,
    });
    const named = await as<{ display_name: string | null }>(
      owner,
      "provena_migrator",
      "select display_name from app.members where id=$1::uuid",
      [world.first.member],
    );
    assert.equal(named.rows[0]?.display_name, "Lane operator");
    await as(
      owner,
      "provena_migrator",
      "update app.members set display_name=null where id=$1::uuid",
      [world.first.member],
    );
  }
  await policyCleanup(owner);
}

/** A Role whose switch is on and whose approved Role Brain holds two target companies, with no cycle. */
async function policyRole(owner: Client, world: World, label: string) {
  const roleId = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,$3,'active','UTC',pg_catalog.now(),$4::uuid)`,
    [roleId, world.company, `Policy race ${label}`, world.first.member],
  );
  await owner.query(
    "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
    [brain, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,'{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb)`,
    [version, brain, `policy-${label}`, world.first.member],
  );
  await owner.query(
    `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
     values($1::uuid,'target-1','target_company','Synthetic One',0,'human_authored',$2::uuid)`,
    [version, world.first.member],
  );
  await owner.query(
    "update app.role_brains set current_version_id=$1::uuid,latest_approved_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
     values($1::uuid,true,$2::uuid,pg_catalog.now())`,
    [roleId, world.first.member],
  );
  await owner.query("commit");
  return roleId;
}

const pinnedVersionSql =
  "select policy_version_id::text as policy_version_id from app.autonomous_sourcing_cycles where id=$1::uuid";

/** A cycle opened by the Member's door, as the opener's transaction sees it before it ends. */
async function openCycle(
  connection: Client,
  world: World,
  roleId: string,
): Promise<string> {
  await connection.query("set local role provena_web");
  const requested = await connection.query<{
    cycle_id: string;
    outcome: string;
  }>(requestCycleSql, [
    world.first.member,
    world.first.auth,
    roleId,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(requested.rows[0]?.outcome, "requested");
  const cycleId = requested.rows[0]?.cycle_id;
  assert.ok(cycleId);
  return cycleId;
}

async function pinnedBy(connection: Client, cycleId: string): Promise<string> {
  await connection.query("set local role provena_migrator");
  const pinned = await connection.query<{ policy_version_id: string }>(
    pinnedVersionSql,
    [cycleId],
  );
  assert.ok(pinned.rows[0]);
  return pinned.rows[0].policy_version_id;
}

const seededPolicyVersion = "a5000000-0000-4000-8000-000000000001";

/**
 * A cycle that opens against a set, with nobody waiting for anybody: the opener only reads the current
 * version, which an uncommitted set does not show, and a version is immutable, so the set never waits
 * for the opener either. With the set uncommitted the cycle pins the version before it; with the
 * opener open, a set that commits meanwhile does not change the version the opener already read; and
 * a cycle opened after the set pins the new one. The last is rolled back, because a cycle that pins a
 * change cannot be cleaned away with the change, and the first two pin the seeded version.
 */
async function cycleOpenAgainstAPolicySet(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const setFirst of [true, false]) {
    await policyCleanup(owner);
    const roleId = await policyRole(owner, world, `open-${String(setFirst)}`);
    const firstPid = await backendPid(first);
    const secondPid = await backendPid(second);
    const set = [
      world.second.member,
      1,
      JSON.stringify({ profiles_per_company: 20 }),
      "Lane cycle race change.",
    ];

    await first.query("begin");
    await first.query("set local role provena_migrator");
    await second.query("begin");
    let cycleId: string;
    let changeId: string;
    if (setFirst) {
      const held = await first.query(setPolicySql, set);
      assert.equal(held.rows[0]?.outcome, "changed");
      changeId = held.rows[0]?.policy_version_id;
      cycleId = await openCycle(second, world, roleId);
    } else {
      cycleId = await openCycle(second, world, roleId);
      const held = await first.query(setPolicySql, set);
      assert.equal(held.rows[0]?.outcome, "changed");
      changeId = held.rows[0]?.policy_version_id;
    }
    const waits = await owner.query<{ blockers: number }>(
      "select cardinality(pg_blocking_pids(pid))::integer as blockers from pg_stat_activity where pid = any($1::integer[]) order by pid",
      [[firstPid, secondPid]],
    );
    assert.deepEqual(
      waits.rows.map((row) => row.blockers),
      [0, 0],
    );
    assert.equal(await pinnedBy(second, cycleId), seededPolicyVersion);
    await first.query("commit");
    await second.query("commit");

    assert.deepEqual(await policyState(owner), {
      audits: 1,
      changes: 1,
      current: "2:20",
      reasons: "2=Lane cycle race change.",
      versions: 2,
    });
    const after = await as<{ policy_version_id: string }>(
      owner,
      "provena_migrator",
      pinnedVersionSql,
      [cycleId],
    );
    assert.equal(after.rows[0]?.policy_version_id, seededPolicyVersion);

    const later = await policyRole(owner, world, `after-${String(setFirst)}`);
    await second.query("begin");
    try {
      const laterCycle = await openCycle(second, world, later);
      assert.equal(await pinnedBy(second, laterCycle), changeId);
    } finally {
      await second.query("rollback");
    }
  }
  await policyCleanup(owner);
  assert.deepEqual(await policyState(owner), {
    audits: 0,
    changes: 0,
    current: "1:50",
    reasons: "",
    versions: 1,
  });
}

// ---------------------------------------------------------------------------
// A Member's listing day of a market company. The door locks the company's market row and then its
// own idempotency row and nothing else, so against every door that writes that row the pair waits
// on that one row and cannot form a cycle. They follow the invocation of main() because they are the
// newest scenarios and nothing above names them.
// ---------------------------------------------------------------------------

const setListedOnSql =
  "select outcome, listed_on::text as listed_on, listed_on_origin, lock_version::text as lock_version, was_replayed from private.set_market_company_listed_on($1::uuid,$2::uuid,$3::uuid,$4::date,$5::bigint,$6::uuid,$7::uuid)";
const recordNewsListingSql =
  "select outcome, signals_inserted, duplicates, candidates_queued, listed_recorded from private.record_market_news_research($1::uuid,$2::uuid,'succeeded','[]'::jsonb,'[]'::jsonb,$3::jsonb,$4::jsonb,$5::integer,null,1000,200,'reported',2,'resp_lane',120000,'calculated')";

function setListedOnArguments(
  person: Person,
  companyId: string,
  day: string | null,
  lockVersion: number,
  key: string = randomUUID(),
) {
  return [
    person.member,
    person.auth,
    companyId,
    day,
    lockVersion,
    key,
    randomUUID(),
  ];
}

/** What a company's listing day holds, as exact values, with the rows the door wrote for it. */
async function listingState(owner: Client, companyId: string) {
  const state = await as<{
    after_keys: string | null;
    audits: number;
    listed_on: string | null;
    lock: string;
    malformed_audits: number;
    origin: string | null;
    page: boolean;
    records: number;
    run: boolean;
    set_by: string | null;
  }>(
    owner,
    "provena_migrator",
    `select company_row.listed_on::text as listed_on, company_row.listed_on_origin as origin,
            company_row.lock_version::text as lock,
            company_row.listed_on_source_url is not null as page,
            company_row.listed_on_ai_run_id is not null as run,
            company_row.listed_on_set_by_member_id::text as set_by,
            (select pg_catalog.count(*) from app.audit_events
              where resource_type='market_company' and resource_id=company_row.id)::integer as audits,
            (select pg_catalog.count(*) from app.audit_events as audit_row
              where audit_row.resource_type='market_company' and audit_row.resource_id=company_row.id
                and ((select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(audit_row.before_json)) <> 1
                  or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(audit_row.after_json)) <> 2))::integer as malformed_audits,
            (select pg_catalog.string_agg(distinct key, ',' order by key)
              from app.audit_events as audit_row,
                pg_catalog.jsonb_object_keys(audit_row.after_json) as key
              where audit_row.resource_type='market_company' and audit_row.resource_id=company_row.id) as after_keys,
            (select pg_catalog.count(*) from app.idempotency_records
              where resource_type='market_company' and resource_id=company_row.id)::integer as records
       from app.market_companies as company_row where company_row.id=$1::uuid`,
    [companyId],
  );
  return state.rows[0];
}

/** The records of the door's idempotency scope, gone. The audit rows are append-only and stay. */
async function listingRecordsCleanup(owner: Client) {
  await as(
    owner,
    "provena_migrator",
    "delete from app.idempotency_records where scope like 'market_company.listed_on:%'",
  );
}

/**
 * The listing door and a signals apply read before it, in both orders, with no deadlock. The door
 * holds the company's market row, so the apply waits for it: it then answers stale, because the
 * decision moved the company's lock version and its fingerprint, and the apply read again lands.
 * Apply first, the door waits for the row and answers conflict with what the apply left, because
 * the Member read the lock version before the apply, and the Member who reads again sets the day.
 */
async function memberSetAgainstAnApply(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const memberFirst of [true, false]) {
    await snapshotCleanup(owner);
    const companyId = await snapshotCompany(
      owner,
      `ls-apply-${String(memberFirst)}`,
    );
    const day = await newsDay(owner, 30);
    const inputs = await signalInputs(owner, companyId);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const set = setListedOnArguments(world.first, companyId, day, 0);
    const apply = applyArguments(companyId, inputs);

    await first.query("begin");
    await first.query(
      `set local role ${memberFirst ? "provena_web" : "provena_worker"}`,
    );
    const holding = memberFirst
      ? await first.query(setListedOnSql, set)
      : await first.query(applySignalsSql, apply);
    assert.equal(holding.rows[0]?.outcome, memberFirst ? "set" : "applied");

    await second.query("begin");
    await second.query(
      `set local role ${memberFirst ? "provena_worker" : "provena_web"}`,
    );
    const waiting = memberFirst
      ? second.query(applySignalsSql, apply)
      : second.query(setListedOnSql, set);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    if (memberFirst) {
      assert.equal(answered.rows[0]?.outcome, "stale");
      assert.deepEqual(await signalState(owner, companyId), {
        changes: "none",
        live: 0,
        lock: 1,
        misses: 0,
        quiet: false,
        score: null,
        scored: null,
        signals: 0,
      });
      const fresh = await signalInputs(owner, companyId);
      const landed = await as(
        owner,
        "provena_worker",
        applySignalsSql,
        applyArguments(companyId, fresh),
      );
      assert.equal(landed.rows[0]?.outcome, "applied");
    } else {
      assert.deepEqual(answered.rows[0], {
        listed_on: null,
        listed_on_origin: null,
        lock_version: "1",
        outcome: "conflict",
        was_replayed: false,
      });
      assert.deepEqual(await listingState(owner, companyId), {
        after_keys: null,
        audits: 0,
        listed_on: null,
        lock: "1",
        malformed_audits: 0,
        origin: null,
        page: false,
        records: 0,
        run: false,
        set_by: null,
      });
      const retried = await as(
        owner,
        "provena_web",
        setListedOnSql,
        setListedOnArguments(world.first, companyId, day, 1),
      );
      assert.equal(retried.rows[0]?.outcome, "set");
    }
    assert.deepEqual(await signalState(owner, companyId), {
      changes: "gained/rule_true",
      live: 1,
      lock: 2,
      misses: 0,
      quiet: false,
      score: 30,
      scored: inputs.asOf,
      signals: 1,
    });
    assert.deepEqual(await listingState(owner, companyId), {
      after_keys: "listedOn,marketCompanyId",
      audits: 1,
      listed_on: day,
      lock: "2",
      malformed_audits: 0,
      origin: "member",
      page: false,
      records: 1,
      run: false,
      set_by: world.first.member,
    });
  }
  await listingRecordsCleanup(owner);
  await snapshotCleanup(owner);
}

/**
 * The listing door and the tracking pass over the same company, in both orders, with no deadlock:
 * the pass takes the run row and then every market row in ascending Exa company id order, the door takes one
 * market row and no run row. The door first, the pass waits for the row at its place in the sweep
 * and then quiets the company, so the day and the quiet day are both stored; the pass first, the
 * door waits for the row and answers conflict, because the pass moved the company's lock version,
 * and the Member who reads again sets the day on a dormant company.
 */
async function memberSetAgainstTheDormancyPass(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const memberFirst of [true, false]) {
    await snapshotCleanup(owner);
    const companyId = await snapshotCompany(
      owner,
      `ls-pass-${String(memberFirst)}`,
    );
    const day = await newsDay(owner, 30);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const set = setListedOnArguments(world.first, companyId, day, 0);

    await first.query("begin");
    await first.query(
      `set local role ${memberFirst ? "provena_web" : "provena_migrator"}`,
    );
    const holding = memberFirst
      ? await first.query(setListedOnSql, set)
      : await first.query(settleTodaySql);
    assert.equal(holding.rows[0]?.outcome, memberFirst ? "set" : "settled");

    await second.query("begin");
    await second.query(
      `set local role ${memberFirst ? "provena_migrator" : "provena_web"}`,
    );
    const waiting = memberFirst
      ? second.query(settleTodaySql)
      : second.query(setListedOnSql, set);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    if (memberFirst) {
      assert.equal(answered.rows[0]?.outcome, "settled");
    } else {
      assert.deepEqual(answered.rows[0], {
        listed_on: null,
        listed_on_origin: null,
        lock_version: "1",
        outcome: "conflict",
        was_replayed: false,
      });
      assert.equal((await listingState(owner, companyId))?.audits, 0);
      const retried = await as(
        owner,
        "provena_web",
        setListedOnSql,
        setListedOnArguments(world.first, companyId, day, 1),
      );
      assert.equal(retried.rows[0]?.outcome, "set");
    }
    assert.deepEqual(await signalState(owner, companyId), {
      changes: "none",
      live: 0,
      lock: 2,
      misses: 0,
      quiet: true,
      score: null,
      scored: null,
      signals: 0,
    });
    assert.deepEqual(await listingState(owner, companyId), {
      after_keys: "listedOn,marketCompanyId",
      audits: 1,
      listed_on: day,
      lock: "2",
      malformed_audits: 0,
      origin: "member",
      page: false,
      records: 1,
      run: false,
      set_by: world.first.member,
    });
  }
  await listingRecordsCleanup(owner);
  await snapshotCleanup(owner);
}

/**
 * The listing door and the record of an Exa answer for the same company, in both orders, with no
 * deadlock: the record takes the job run, the snapshot and the run row and then the company's
 * market row, the door takes that row and nothing before it. The door first, the record waits for
 * the row and then goes on; the record first, the door waits for the row and answers conflict with
 * what the record left.
 */
async function memberSetAgainstARecordedAnswer(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const memberFirst of [true, false]) {
    await snapshotCleanup(owner);
    const held = await snapshotDispatching(
      owner,
      `ls-rec-${String(memberFirst)}`,
    );
    const day = await newsDay(owner, 30);
    const complete = [held.jobId, held.token, held.snapshotId, 7000];
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const set = setListedOnArguments(world.first, held.companyId, day, 0);

    await first.query("begin");
    await first.query(
      `set local role ${memberFirst ? "provena_web" : "provena_worker"}`,
    );
    const holding = memberFirst
      ? await first.query(setListedOnSql, set)
      : await first.query(completeMissSql, complete);
    assert.equal(holding.rows[0]?.outcome, memberFirst ? "set" : "recorded");

    await second.query("begin");
    await second.query(
      `set local role ${memberFirst ? "provena_worker" : "provena_web"}`,
    );
    const waiting = memberFirst
      ? second.query(completeMissSql, complete)
      : second.query(setListedOnSql, set);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    if (memberFirst) {
      assert.equal(answered.rows[0]?.outcome, "recorded");
    } else {
      assert.deepEqual(answered.rows[0], {
        listed_on: null,
        listed_on_origin: null,
        lock_version: "1",
        outcome: "conflict",
        was_replayed: false,
      });
      const retried = await as(
        owner,
        "provena_web",
        setListedOnSql,
        setListedOnArguments(world.first, held.companyId, day, 1),
      );
      assert.equal(retried.rows[0]?.outcome, "set");
    }
    assert.deepEqual(await signalState(owner, held.companyId), {
      changes: "none",
      live: 0,
      lock: 2,
      misses: 1,
      quiet: false,
      score: null,
      scored: null,
      signals: 0,
    });
    assert.deepEqual(await listingState(owner, held.companyId), {
      after_keys: "listedOn,marketCompanyId",
      audits: 1,
      listed_on: day,
      lock: "2",
      malformed_audits: 0,
      origin: "member",
      page: false,
      records: 1,
      run: false,
      set_by: world.first.member,
    });
    assert.deepEqual(await jobState(owner, held.jobId), {
      claimed: false,
      error: null,
      status: "succeeded",
    });
  }
  await listingRecordsCleanup(owner);
  await snapshotCleanup(owner);
}

/**
 * The listing door and the record of a news answer that lists the same company, in both orders,
 * with no deadlock: the record takes the job run, the reservation and the market rows in ascending
 * order, the door takes one market row. The record first, it writes the day with the news origin,
 * its page and its run, so the door waits and answers conflict with that day, and the Member who
 * reads again replaces it: the origin is the Member's and the page and run are gone. The door
 * first, the record waits for the row and then writes nothing, because a Member decided: the day,
 * the origin and the lock version are the Member's, and the listing counts as a repeat.
 */
async function memberSetAgainstANewsListing(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const recordFirst of [true, false]) {
    await snapshotCleanup(owner);
    await activateNewsPrompt(owner);
    await seedSnapshotDay(owner, 50_000_000);
    const company = await newsCompany(owner, `ls-news-${String(recordFirst)}`);
    const task = await newsBegun(owner, "ls-news", company.id);
    const newsListed = await newsDay(owner, 30);
    const memberDay = await newsDay(owner, 20);
    const listing = {
      marketCompanyId: company.id,
      occurredOn: newsListed,
      publisher: "news.example.test",
      sourceUrl: "https://news.example.test/lane-listing",
    };
    const record = [
      task.taskId,
      task.aiRunId,
      JSON.stringify([listing]),
      noNewsDrops,
      1,
    ];
    const set = setListedOnArguments(world.first, company.id, memberDay, 0);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query(
      `set local role ${recordFirst ? "provena_worker" : "provena_web"}`,
    );
    const holding = recordFirst
      ? await first.query(recordNewsListingSql, record)
      : await first.query(setListedOnSql, set);
    assert.equal(holding.rows[0]?.outcome, recordFirst ? "recorded" : "set");
    if (recordFirst) assert.equal(holding.rows[0]?.listed_recorded, 1);

    await second.query("begin");
    await second.query(
      `set local role ${recordFirst ? "provena_web" : "provena_worker"}`,
    );
    const waiting = recordFirst
      ? second.query(setListedOnSql, set)
      : second.query(recordNewsListingSql, record);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    if (recordFirst) {
      assert.deepEqual(answered.rows[0], {
        listed_on: newsListed,
        listed_on_origin: "news",
        lock_version: "1",
        outcome: "conflict",
        was_replayed: false,
      });
      assert.deepEqual(await listingState(owner, company.id), {
        after_keys: null,
        audits: 0,
        listed_on: newsListed,
        lock: "1",
        malformed_audits: 0,
        origin: "news",
        page: true,
        records: 0,
        run: true,
        set_by: null,
      });
      const retried = await as(
        owner,
        "provena_web",
        setListedOnSql,
        setListedOnArguments(world.first, company.id, memberDay, 1),
      );
      assert.equal(retried.rows[0]?.outcome, "set");
    } else {
      assert.deepEqual(answered.rows[0], {
        candidates_queued: 0,
        duplicates: 1,
        listed_recorded: 0,
        outcome: "recorded",
        signals_inserted: 0,
      });
    }
    assert.deepEqual(await listingState(owner, company.id), {
      after_keys: "listedOn,marketCompanyId",
      audits: 1,
      listed_on: memberDay,
      lock: recordFirst ? "2" : "1",
      malformed_audits: 0,
      origin: "member",
      page: false,
      records: 1,
      run: false,
      set_by: world.first.member,
    });
  }
  await listingRecordsCleanup(owner);
  await snapshotCleanup(owner);
}

/**
 * Two Members who read the same lock version, in one transaction each. The first sets a day and
 * holds the company's row; the second waits for it and, finding the lock version moved, answers
 * conflict with the first one's day and writes nothing: one audit row with exactly its keys and one
 * idempotency record. A second request with the first one's own key waits the same way and is
 * answered as a replay, which writes nothing either.
 */
async function twoMemberSetsWithOneLockVersion(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const replay of [false, true]) {
    await snapshotCleanup(owner);
    const companyId = await snapshotCompany(owner, `ls-two-${String(replay)}`);
    const firstDay = await newsDay(owner, 30);
    const secondDay = await newsDay(owner, 20);
    const key = randomUUID();
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);

    await first.query("begin");
    await first.query("set local role provena_web");
    const holding = await first.query(
      setListedOnSql,
      setListedOnArguments(world.first, companyId, firstDay, 0, key),
    );
    assert.equal(holding.rows[0]?.outcome, "set");

    await second.query("begin");
    await second.query("set local role provena_web");
    const waiting = replay
      ? second.query(
          setListedOnSql,
          setListedOnArguments(world.first, companyId, firstDay, 0, key),
        )
      : second.query(
          setListedOnSql,
          setListedOnArguments(world.second, companyId, secondDay, 0),
        );
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");

    assert.deepEqual(
      answered.rows[0],
      replay
        ? {
            listed_on: firstDay,
            listed_on_origin: "member",
            lock_version: "1",
            outcome: "set",
            was_replayed: true,
          }
        : {
            listed_on: firstDay,
            listed_on_origin: "member",
            lock_version: "1",
            outcome: "conflict",
            was_replayed: false,
          },
    );
    assert.deepEqual(await listingState(owner, companyId), {
      after_keys: "listedOn,marketCompanyId",
      audits: 1,
      listed_on: firstDay,
      lock: "1",
      malformed_audits: 0,
      origin: "member",
      page: false,
      records: 1,
      run: false,
      set_by: world.first.member,
    });
  }
  await listingRecordsCleanup(owner);
  await snapshotCleanup(owner);
}

// ---------------------------------------------------------------------------
// The company stage: a stage row is the last lock a door takes. The doors that write one take
// nothing before it that another door holds, and the rule that reads one takes no lock on it.
// ---------------------------------------------------------------------------

const recordFactsSql =
  "select outcome from private.record_autonomous_sourcing_stage_facts($1::text,$2::integer,null,'seed',null)";

async function stageProvider(owner: Client, targetId: string) {
  const found = await as<{ provider: string }>(
    owner,
    "provena_migrator",
    "select provider_company_id as provider from app.autonomous_sourcing_target_companies where id=$1::uuid",
    [targetId],
  );
  const provider = found.rows[0]?.provider;
  assert.ok(provider);
  return provider;
}

async function stageHeadcount(owner: Client, provider: string) {
  const row = await as<{ headcount: number }>(
    owner,
    "provena_migrator",
    "select headcount from app.autonomous_sourcing_company_stages where provider='exa' and provider_company_id=$1",
    [provider],
  );
  return row.rows[0]?.headcount;
}

/**
 * Three meetings of the stage row with the doors before it. A worker that has written a company's
 * facts and holds the stage row does not stop the persona claim from planning that company, because
 * the claim reads the row without a lock; and a Member's pin that holds the cycle and the target does
 * not stop the facts door, which takes only the stage row. Two readings of one company meet at the
 * row: the second waits for the first, then replaces it, so the newer reading is the one kept and
 * neither door raises a deadlock.
 */
async function stageRowIsTheLastLock(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const held = await createCycle(owner, world, "stage-lock-held", "plan");
  const heldProvider = await stageProvider(owner, held.targets[0]!);
  await first.query("begin");
  await first.query("set local role provena_worker");
  const written = await first.query<{ outcome: string }>(recordFactsSql, [
    heldProvider,
    11,
  ]);
  assert.equal(written.rows[0]?.outcome, "recorded");
  await second.query("begin");
  await second.query("set local role provena_worker");
  const claimed = await second.query<{ outcome: string }>(personaClaimSql, [
    held.cycleId,
  ]);
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const secondPid = await backendPid(second);
  const waits = await owner.query<{ blockers: number }>(
    "select cardinality(pg_blocking_pids($1::integer))::integer as blockers",
    [secondPid],
  );
  assert.equal(waits.rows[0]?.blockers, 0);
  await first.query("commit");
  await second.query("commit");
  assert.equal(await stageHeadcount(owner, heldProvider), 11);

  const pinned = await createCycle(owner, world, "stage-lock-pin", "plan");
  const pinnedProvider = await stageProvider(owner, pinned.targets[0]!);
  await first.query("begin");
  await first.query("set local role provena_web");
  const pin = await first.query<{ outcome: string }>(
    pinSql,
    editArguments(world.first, pinned, pinned.targets[0]!, 0),
  );
  assert.equal(pin.rows[0]?.outcome, "pinned");
  await second.query("begin");
  await second.query("set local role provena_worker");
  const recorded = await second.query<{ outcome: string }>(recordFactsSql, [
    pinnedProvider,
    12,
  ]);
  assert.equal(recorded.rows[0]?.outcome, "recorded");
  const pinWaits = await owner.query<{ blockers: number }>(
    "select cardinality(pg_blocking_pids($1::integer))::integer as blockers",
    [secondPid],
  );
  assert.equal(pinWaits.rows[0]?.blockers, 0);
  await first.query("commit");
  await second.query("commit");
  assert.equal(await stageHeadcount(owner, pinnedProvider), 12);
  assert.deepEqual(await targetState(owner, pinned.targets[0]!), {
    lock: 1,
    pinned: true,
    removed: false,
  });

  const twice = await createCycle(owner, world, "stage-lock-twice", "plan");
  const twiceProvider = await stageProvider(owner, twice.targets[0]!);
  const firstPid = await backendPid(first);
  await first.query("begin");
  await first.query("set local role provena_worker");
  const early = await first.query<{ outcome: string }>(recordFactsSql, [
    twiceProvider,
    13,
  ]);
  assert.equal(early.rows[0]?.outcome, "recorded");
  await second.query("begin");
  await second.query("set local role provena_worker");
  const later = second.query<{ outcome: string }>(recordFactsSql, [
    twiceProvider,
    14,
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await later.catch(() => undefined);
    throw error;
  }
  assert.equal((await later).rows[0]?.outcome, "recorded");
  await second.query("commit");
  assert.equal(await stageHeadcount(owner, twiceProvider), 14);
}

// ---------------------------------------------------------------------------
// Direct and peer company tracking: the doors of a request, its fenced lookup and the identifier
// trigger, which share the market rows, the dormancy pass and the talent intelligence ledger's day
// row with the doors above. They follow every earlier scenario because they are the newest and
// nothing above names them.
// ---------------------------------------------------------------------------

const requestTrackingSql =
  "select outcome, request_id from private.request_market_company_tracking($1::uuid,$2::uuid,$3::text,null,$4::uuid,$5::uuid)";
const claimTrackingSql =
  "select outcome, claim_token from private.claim_market_tracking_request($1::uuid)";
const beginTrackingSql =
  "select outcome from private.begin_market_tracking_lookup($1::uuid,$2::uuid,null)";
const recordTrackingSql =
  "select outcome, request_status from private.record_market_tracking_lookup($1::uuid,$2::uuid,'resolved',$3::text,$4::text,null,6500,true,null,false)";
const peerTrackingSql =
  "select outcome from private.request_market_company_peer_tracking($1::text,$2::text,null,null,$3::uuid)";
const trackCompanySql =
  "select outcome from private.track_market_company($1::text,$2::text,$3::text,'role_target')";

/**
 * Every request, job, event, reservation and company a tracking scenario wrote, gone. The requests go
 * first because they name their job and their reservation, and a company takes its identifiers and
 * conflicts with it.
 */
async function trackingCleanup(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query("delete from app.market_tracking_requests");
  await owner.query(
    "delete from app.job_runs where job_type='track-market-company-v1'",
  );
  await owner.query(
    "delete from app.outbox_events where event_type='provena/market-company.track.requested.v1'",
  );
  await owner.query(
    "delete from app.talent_intelligence_spend_reservations where purpose='company_lookup'",
  );
  await owner.query(
    "delete from app.market_companies where exa_company_id like 'exa-lane-tr-%'",
  );
  await owner.query("commit");
}

/** A Member's request for a company by name, claimed and begun, so only its record is left. */
async function trackingRequestBegun(
  owner: Client,
  person: Person,
  name: string,
) {
  const asked = await as<{ outcome: string; request_id: string }>(
    owner,
    "provena_web",
    requestTrackingSql,
    [person.member, person.auth, name, randomUUID(), randomUUID()],
  );
  assert.equal(asked.rows[0]?.outcome, "queued");
  const requestId = asked.rows[0]!.request_id;
  const job = await as<{ job_run_id: string }>(
    owner,
    "provena_migrator",
    "select job_run_id from app.market_tracking_requests where id=$1::uuid",
    [requestId],
  );
  const jobId = job.rows[0]!.job_run_id;
  const claimed = await as<{ claim_token: string; outcome: string }>(
    owner,
    "provena_worker",
    claimTrackingSql,
    [jobId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const claimToken = claimed.rows[0]!.claim_token;
  const begun = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    beginTrackingSql,
    [jobId, claimToken],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  return { claimToken, jobId, requestId };
}

/** A company's tracker and tracking state, by Exa id. */
async function trackingState(owner: Client, exa: string) {
  const state = await as<{
    quiet: string | null;
    reason: string;
    rows: number;
    status: string;
    tracker: string | null;
  }>(
    owner,
    "provena_migrator",
    `select tracking_status as status, quiet_since::text as quiet, entry_reason as reason,
            tracked_by_member_id::text as tracker,
            (select pg_catalog.count(*) from app.market_companies where exa_company_id=$1)::integer as rows
       from app.market_companies where exa_company_id=$1`,
    [exa],
  );
  return state.rows[0];
}

/** A quiet tracked company no Role points at, long past the dormancy days. */
async function quietCompany(owner: Client, exa: string, name: string) {
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(exa_company_id,name,entry_reason,tracking_status,quiet_since)
     values($1,$2,'role_target','tracked','2020-01-01'::date)`,
    [exa, name],
  );
}

/**
 * Two Members' requests for one company are begun, and both lookups come back with the same new Exa
 * id. The first record holds its transaction open after it settled its reservation and tracked the
 * company; the second record waits for the first, on the day row of the talent intelligence ledger
 * both settle under and then on the company's insert, and never for its own request. Both commit with
 * no deadlock: one market row with the first answer's name, both requests tracked with the same
 * company, and the first Member as its tracker.
 */
async function twoRecordsTrackOneCompany(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await trackingCleanup(owner);
  const exa = marketId("tr-two");
  const left = await trackingRequestBegun(
    owner,
    world.first,
    "Lane Tracking A",
  );
  const right = await trackingRequestBegun(
    owner,
    world.second,
    "Lane Tracking B",
  );
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const recorded = await first.query<{ outcome: string }>(recordTrackingSql, [
    left.jobId,
    left.claimToken,
    exa,
    "Lane Tracking First",
  ]);
  assert.equal(recorded.rows[0]?.outcome, "recorded");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string }>(recordTrackingSql, [
    right.jobId,
    right.claimToken,
    exa,
    "Lane Tracking Second",
  ]);
  try {
    await blockedBy(owner, secondPid, firstPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const settled = await waiting;
  await second.query("commit");
  assert.equal(settled.rows[0]?.outcome, "recorded");
  assert.deepEqual(await trackingState(owner, exa), {
    quiet: null,
    reason: "member",
    rows: 1,
    status: "tracked",
    tracker: world.first.member,
  });
  const answered = await as<{ companies: number; requests: number }>(
    owner,
    "provena_migrator",
    `select pg_catalog.count(distinct request_row.market_company_id)::integer as companies,
            pg_catalog.count(*) filter (where request_row.status='tracked' and request_row.result_code='confirmed')::integer as requests
       from app.market_tracking_requests as request_row
      where request_row.id = any($1::uuid[])`,
    [[left.requestId, right.requestId]],
  );
  assert.deepEqual(answered.rows[0], { companies: 1, requests: 2 });
  const name = await as<{ name: string }>(
    owner,
    "provena_migrator",
    "select name from app.market_companies where exa_company_id=$1",
    [exa],
  );
  assert.equal(name.rows[0]?.name, "Lane Tracking First");
  await trackingCleanup(owner);
}

/**
 * A Member's record against a Role's record of a company for the same Exa id, in both orders. Only the
 * market row is shared: the second door waits for the first's insert of it and then finds it, with no
 * deadlock. One row, whichever door inserted it keeps its entry reason and name, and the Member is
 * its tracker either way.
 */
async function memberRecordAgainstRoleRecord(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const memberFirst of [true, false]) {
    await trackingCleanup(owner);
    const exa = marketId(`tr-role-${String(memberFirst)}`);
    const role = await createBuildRole(
      owner,
      world,
      `market-tracking-${String(memberFirst)}`,
    );
    const lookup = await pendingLookup(
      owner,
      world,
      role.roleId,
      "Lane Tracking Role",
    );
    const begun = await trackingRequestBegun(
      owner,
      world.first,
      "Lane Tracking Member",
    );
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const memberRecord = [
      begun.jobId,
      begun.claimToken,
      exa,
      "Lane Tracking Member",
    ];
    const roleRecord = [lookup.lookupId, exa, "Lane Tracking Role"];

    await first.query("begin");
    await first.query("set local role provena_worker");
    const holding = await first.query<{ outcome: string }>(
      memberFirst ? recordTrackingSql : recordConfirmedSql,
      memberFirst ? memberRecord : roleRecord,
    );
    assert.equal(holding.rows[0]?.outcome, "recorded");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = second.query<{ outcome: string }>(
      memberFirst ? recordConfirmedSql : recordTrackingSql,
      memberFirst ? roleRecord : memberRecord,
    );
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(answered.rows[0]?.outcome, "recorded");
    assert.deepEqual(await trackingState(owner, exa), {
      quiet: null,
      reason: memberFirst ? "member" : "role_target",
      rows: 1,
      status: "tracked",
      tracker: world.first.member,
    });
    const name = await as<{ name: string }>(
      owner,
      "provena_migrator",
      "select name from app.market_companies where exa_company_id=$1",
      [exa],
    );
    assert.equal(
      name.rows[0]?.name,
      memberFirst ? "Lane Tracking Member" : "Lane Tracking Role",
    );
    assert.equal(await targetStatus(owner, lookup.targetId), "queued");
  }
  await trackingCleanup(owner);
}

/** The current policy version, and a save of the peer daily limit against it. */
async function setPeerLimit(owner: Client, world: World, limit: number) {
  const version = await as<{ version: number }>(
    owner,
    "provena_migrator",
    "select version_number as version from private.current_talent_intelligence_policy()",
  );
  const saved = await as<{ outcome: string }>(
    owner,
    "provena_web",
    `select outcome from private.save_talent_intelligence_policy($1::uuid,$2::uuid,$3::integer,
       pg_catalog.jsonb_build_object('peer_tracking_daily_limit',$4::integer),$5::text,$6::uuid)`,
    [
      world.first.member,
      world.first.auth,
      version.rows[0]!.version,
      limit,
      "lane: set the peer tracking limit",
      randomUUID(),
    ],
  );
  assert.equal(saved.rows[0]?.outcome, "changed");
}

/**
 * Two jobs ask for different new peers on a day whose limit is one. The first holds its transaction
 * open after it queued its peer; the second waits on the advisory lock of the UTC day's peer tracking,
 * not on a row, and counts the first when it gets in: it answers limit_reached and writes nothing. One
 * peer request is left.
 */
async function twoPeersAtTheDailyLimit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await trackingCleanup(owner);
  await setPeerLimit(owner, world, 1);
  const firstPid = await backendPid(first);
  const secondPid = await backendPid(second);
  try {
    await first.query("begin");
    await first.query("set local role provena_worker");
    const queued = await first.query<{ outcome: string }>(peerTrackingSql, [
      `lane-peer-a-${randomUUID()}`,
      "Lane Peer A",
      randomUUID(),
    ]);
    assert.equal(queued.rows[0]?.outcome, "queued");

    await second.query("begin");
    await second.query("set local role provena_worker");
    const waiting = second.query<{ outcome: string }>(peerTrackingSql, [
      `lane-peer-b-${randomUUID()}`,
      "Lane Peer B",
      randomUUID(),
    ]);
    try {
      await blockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const refused = await waiting;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "limit_reached");
    const left = await as<{ jobs: number; requests: number }>(
      owner,
      "provena_migrator",
      `select (select pg_catalog.count(*) from app.market_tracking_requests where entry_reason='peer')::integer as requests,
              (select pg_catalog.count(*) from app.job_runs where job_type='track-market-company-v1')::integer as jobs`,
    );
    assert.deepEqual(left.rows[0], { jobs: 1, requests: 1 });
  } finally {
    await setPeerLimit(owner, world, 25);
  }
  await trackingCleanup(owner);
}

/**
 * Two companies with different Exa ids carry the same domain and are tracked at once. The first
 * holds its transaction open after its insert attached the domain; the second does not wait for it,
 * because the attach takes a try-lock and skips a busy identifier: it answers at once with nobody
 * blocking it. Both commit. The domain belongs to the first company, the second holds only its Exa
 * id, and no conflict is recorded yet. The next dormancy pass records exactly one open conflict.
 */
async function twoCompaniesClaimOneDomain(
  owner: Client,
  first: Client,
  second: Client,
) {
  await trackingCleanup(owner);
  const low = marketId("tr-dom-a");
  const high = marketId("tr-dom-b");
  const domain = `lane-${randomUUID().slice(0, 8)}.example.test`;
  const secondPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_migrator");
  const tracked = await first.query<{ outcome: string }>(trackCompanySql, [
    low,
    "Lane Domain A",
    domain,
  ]);
  assert.equal(tracked.rows[0]?.outcome, "tracked");

  await second.query("begin");
  await second.query("set local role provena_migrator");
  const claimed = await second.query<{ outcome: string }>(trackCompanySql, [
    high,
    "Lane Domain B",
    domain,
  ]);
  assert.equal(claimed.rows[0]?.outcome, "tracked");
  const waits = await owner.query<{ blockers: number }>(
    "select cardinality(pg_blocking_pids($1::integer))::integer as blockers",
    [secondPid],
  );
  assert.equal(waits.rows[0]?.blockers, 0);
  await first.query("commit");
  await second.query("commit");

  const held = await as<{ holder: string | null; conflicts: number }>(
    owner,
    "provena_migrator",
    `select (select company_row.exa_company_id from app.market_company_identifiers as identifier_row
               join app.market_companies as company_row on company_row.id=identifier_row.market_company_id
              where identifier_row.kind='domain' and identifier_row.value=$1) as holder,
            (select pg_catalog.count(*) from app.market_company_identifier_conflicts
              where kind='domain' and value=$1)::integer as conflicts`,
    [domain],
  );
  assert.deepEqual(held.rows[0], { conflicts: 0, holder: low });
  const day = new Date(
    Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 20_000) * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const pass = await as<{ outcome: string }>(
    owner,
    "provena_migrator",
    "select outcome from private.settle_market_company_tracking($1::date)",
    [day],
  );
  assert.equal(pass.rows[0]?.outcome, "settled");
  const recorded = await as<{
    claimant: string;
    holder: string;
    source: string;
  }>(
    owner,
    "provena_migrator",
    `select holder_row.exa_company_id as holder, claimant_row.exa_company_id as claimant,
            conflict_row.source
       from app.market_company_identifier_conflicts as conflict_row
       join app.market_companies as holder_row on holder_row.id=conflict_row.holder_market_company_id
       join app.market_companies as claimant_row on claimant_row.id=conflict_row.claimant_market_company_id
      where conflict_row.kind='domain' and conflict_row.value=$1 and conflict_row.status='open'`,
    [domain],
  );
  assert.deepEqual(recorded.rows, [
    { claimant: high, holder: low, source: "repair" },
  ]);
  await trackingCleanup(owner);
}

/**
 * A Member's record that sets the company's tracker against the dormancy pass of a fresh day, in both
 * orders. The record first holds the company row and the pass waits for it, then finds the tracker and
 * keeps the company. The pass first holds every market row, and the record waits for the company's row,
 * then brings the company back from the dormancy the pass gave it. No deadlock, and the company ends
 * tracked, with no quiet day and the Member as its tracker, in both orders.
 */
async function passAgainstMemberTracking(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const recordFirst of [true, false]) {
    await trackingCleanup(owner);
    const exa = marketId(`tr-pass-${String(recordFirst)}`);
    await quietCompany(owner, exa, "Lane Tracking Quiet");
    const begun = await trackingRequestBegun(
      owner,
      world.first,
      "Lane Tracking Quiet",
    );
    const day = new Date(
      Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 20_000) * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const holderPid = await backendPid(first);
    const waiterPid = await backendPid(second);
    const record = [begun.jobId, begun.claimToken, exa, "Lane Tracking Quiet"];

    await first.query("begin");
    await first.query(
      `set local role ${recordFirst ? "provena_worker" : "provena_migrator"}`,
    );
    const holding = recordFirst
      ? await first.query<{ outcome: string }>(recordTrackingSql, record)
      : await first.query<{ outcome: string }>(
          "select outcome from private.settle_market_company_tracking($1::date)",
          [day],
        );
    assert.equal(
      holding.rows[0]?.outcome,
      recordFirst ? "recorded" : "settled",
    );

    await second.query("begin");
    await second.query(
      `set local role ${recordFirst ? "provena_migrator" : "provena_worker"}`,
    );
    const waiting = recordFirst
      ? second.query<{ outcome: string }>(
          "select outcome from private.settle_market_company_tracking($1::date)",
          [day],
        )
      : second.query<{ outcome: string }>(recordTrackingSql, record);
    try {
      await blockedBy(owner, waiterPid, holderPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting.catch(() => undefined);
      throw error;
    }
    const answered = await waiting;
    await second.query("commit");
    assert.equal(
      answered.rows[0]?.outcome,
      recordFirst ? "settled" : "recorded",
    );
    assert.deepEqual(await trackingState(owner, exa), {
      quiet: null,
      reason: "role_target",
      rows: 1,
      status: "tracked",
      tracker: world.first.member,
    });
  }
  await trackingCleanup(owner);
}

/**
 * A peer request that names two companies, while the dormancy pass of a fresh day holds every market
 * row. The conflict is written directly, not skipped as busy: the door waits for the pass, then ends
 * the request in conflict with exactly one open conflict row, the domain's holder against the
 * Crustdata id's company. Nothing is tracked and no identifier moves.
 */
async function peerConflictAgainstThePass(
  owner: Client,
  first: Client,
  second: Client,
) {
  await trackingCleanup(owner);
  const claimantExa = marketId("tr-pc-claimant");
  const holderExa = marketId("tr-pc-holder");
  const domain = `lane-${randomUUID().slice(0, 8)}.example.test`;
  const crust = String(7_000_000 + Math.floor(Math.random() * 1_000_000));
  await as(owner, "provena_migrator", trackCompanySql, [
    claimantExa,
    "Lane Claimant",
    null,
  ]);
  await as(owner, "provena_migrator", trackCompanySql, [
    holderExa,
    "Lane Holder",
    domain,
  ]);
  await as(
    owner,
    "provena_migrator",
    `update app.market_companies set crust_company_id=$2, crust_match_confidence=0.9
      where exa_company_id=$1`,
    [claimantExa, crust],
  );
  const day = new Date(
    Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 20_000) * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const holderPid = await backendPid(first);
  const waiterPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_migrator");
  const passed = await first.query<{ outcome: string }>(
    "select outcome from private.settle_market_company_tracking($1::date)",
    [day],
  );
  assert.equal(passed.rows[0]?.outcome, "settled");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string }>(
    "select outcome from private.request_market_company_peer_tracking($1::text,$2::text,$3::text,$4::text,$5::uuid)",
    [
      `lane-peer-conflict-${randomUUID()}`,
      "Lane Both",
      domain,
      crust,
      randomUUID(),
    ],
  );
  try {
    await blockedBy(owner, waiterPid, holderPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answered = await waiting;
  await second.query("commit");
  assert.equal(answered.rows[0]?.outcome, "conflict");
  const state = await as<{ conflicts: string; requests: number }>(
    owner,
    "provena_migrator",
    `select (select pg_catalog.string_agg(holder_row.exa_company_id || '>' || claimant_row.exa_company_id || ':' || conflict_row.source, ',')
              from app.market_company_identifier_conflicts as conflict_row
              join app.market_companies as holder_row on holder_row.id=conflict_row.holder_market_company_id
              join app.market_companies as claimant_row on claimant_row.id=conflict_row.claimant_market_company_id
             where conflict_row.kind='domain' and conflict_row.value=$1 and conflict_row.status='open') as conflicts,
            (select pg_catalog.count(*) from app.market_tracking_requests where status='conflict')::integer as requests`,
    [domain],
  );
  assert.deepEqual(state.rows[0], {
    conflicts: `${holderExa}>${claimantExa}:request`,
    requests: 1,
  });
  await trackingCleanup(owner);
}

// ---------------------------------------------------------------------------
// Market refresh runs: the request and open doors, which share one advisory lock, the queue doors,
// which share the day's run row with the daily door, and the lazy expiry against a settle. They follow
// the tracking scenarios because nothing above names them.
// ---------------------------------------------------------------------------

const requestRefreshSql =
  "select outcome, request_id, was_replayed from private.request_market_refresh($1::uuid,$2::uuid,$3::uuid,$4::uuid)";
const openRefreshSql =
  "select outcome, request_id, wait_until::text as wait_until from private.open_scheduled_market_refresh($1::uuid)";
const claimRefreshSql =
  "select outcome, trigger from private.claim_market_refresh_request($1::uuid)";
const queueRefreshSnapshotsSql =
  "select outcome, queued_count, cap_deferred_count, has_more from private.queue_market_refresh_snapshots($1::uuid,$2::integer)";
const settleRefreshSql =
  "select outcome, status from private.settle_market_refresh_request($1::uuid,$2::text)";

/**
 * Every run of an earlier scenario or run, its links, its job runs and its events. The links name the
 * snapshot jobs a manual run queued, and a job run a link names cannot be deleted, so this runs before
 * the cleanups that delete the jobs of the daily door.
 */
async function refreshRunCleanup(owner: Client) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query("delete from app.market_refresh_requests");
  await owner.query(
    "delete from app.job_runs where job_type='run-market-refresh-request-v1'",
  );
  await owner.query(
    "delete from app.outbox_events where event_type='provena/market-refresh.requested.v1'",
  );
  await owner.query("commit");
}

/** The runs, the day's jobs and spend, and the companies a refresh scenario wrote, gone. */
async function refreshCleanup(owner: Client) {
  await snapshotCleanup(owner);
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "delete from app.market_companies where exa_company_id like 'exa-lane-mr-%'",
  );
  await owner.query("commit");
}

/** A tracked company a Member tracks, which is in the scope of a manual run. */
async function refreshCompany(owner: Client, person: Person, label: string) {
  const exa = marketId(`mr-${label}`);
  await as(
    owner,
    "provena_migrator",
    `insert into app.market_companies(exa_company_id,name,entry_reason,tracked_by_member_id,tracked_by_member_at)
     values($1,$2,'member',$3::uuid,pg_catalog.now())`,
    [exa, `Lane Refresh ${label}`, person.member],
  );
  return exa;
}

/**
 * Today's scheduled run, opened, claimed and settled. A manual request is refused with
 * scheduled_run_pending from 03:37 UTC until the day has a scheduled run, and a lane runs at any hour,
 * so a scenario that needs its manual request to be admitted opens the day first. Nothing is active
 * afterwards.
 */
async function refreshDayOpened(owner: Client) {
  const opened = await as<{ outcome: string; request_id: string }>(
    owner,
    "provena_worker",
    openRefreshSql,
    [randomUUID()],
  );
  assert.equal(opened.rows[0]?.outcome, "opened");
  const job = await as<{ job_run_id: string }>(
    owner,
    "provena_migrator",
    "select job_run_id from app.market_refresh_requests where id=$1::uuid",
    [opened.rows[0]!.request_id],
  );
  const jobId = job.rows[0]!.job_run_id;
  const claimed = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    claimRefreshSql,
    [jobId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const settled = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    settleRefreshSql,
    [jobId, null],
  );
  assert.equal(settled.rows[0]?.outcome, "settled");
  assert.deepEqual(await refreshActive(owner), []);
}

/** Whether a manual request is, at this moment, refused until the day's scheduled run is opened. */
async function scheduledRunIsPending(owner: Client) {
  const pending = await as<{ pending: boolean }>(
    owner,
    "provena_migrator",
    "select private.market_refresh_scheduled_run_pending(pg_catalog.transaction_timestamp()) as pending",
  );
  return pending.rows[0]!.pending;
}

/** A Member's request for a manual run, committed, and its run's job. */
async function refreshRequested(owner: Client, person: Person) {
  const asked = await as<{ outcome: string; request_id: string }>(
    owner,
    "provena_web",
    requestRefreshSql,
    [person.member, person.auth, randomUUID(), randomUUID()],
  );
  assert.equal(asked.rows[0]?.outcome, "queued");
  const requestId = asked.rows[0]!.request_id;
  const job = await as<{ job_run_id: string }>(
    owner,
    "provena_migrator",
    "select job_run_id from app.market_refresh_requests where id=$1::uuid",
    [requestId],
  );
  return { jobId: job.rows[0]!.job_run_id, requestId };
}

/** A manual run that has been requested and claimed by its function. */
async function refreshClaimed(owner: Client, person: Person) {
  const requested = await refreshRequested(owner, person);
  const claimed = await as<{ outcome: string; trigger: string }>(
    owner,
    "provena_worker",
    claimRefreshSql,
    [requested.jobId],
  );
  assert.deepEqual(claimed.rows[0], { outcome: "claimed", trigger: "manual" });
  return requested;
}

/** How many runs are active, by trigger. */
async function refreshActive(owner: Client) {
  const active = await as<{ status: string; trigger: string }>(
    owner,
    "provena_migrator",
    `select trigger, status from app.market_refresh_requests
      where status in ('queued','running') order by requested_at`,
  );
  return active.rows;
}

/**
 * A scheduled open and a Member's request for a manual run, in both orders. They take one advisory
 * lock, so the second waits for the first and then sees its row, with no deadlock. The open held
 * first: the request is refused with already_running. The request held first: the open answers
 * manual_running with that run's deadline and writes no row. Either way exactly one run is active.
 */
async function manualRequestAgainstScheduledOpen(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const openFirst of [true, false]) {
    await refreshCleanup(owner);
    await refreshCompany(owner, world.first, `open-${String(openFirst)}`);
    const openerPid = await backendPid(first);
    const askerPid = await backendPid(second);
    const ask = [
      world.second.member,
      world.second.auth,
      randomUUID(),
      randomUUID(),
    ];

    await first.query("begin");
    await first.query("set local role provena_worker");
    await second.query("begin");
    await second.query("set local role provena_web");
    if (openFirst) {
      const opened = await first.query<{ outcome: string }>(openRefreshSql, [
        randomUUID(),
      ]);
      assert.equal(opened.rows[0]?.outcome, "opened");
      const waiting = second.query<{ outcome: string }>(requestRefreshSql, ask);
      try {
        await blockedBy(owner, askerPid, openerPid);
        await first.query("commit");
      } catch (error) {
        await first.query("rollback");
        await waiting.catch(() => undefined);
        await second.query("rollback").catch(() => undefined);
        throw error;
      }
      const refused = await waiting;
      await second.query("commit");
      assert.equal(refused.rows[0]?.outcome, "already_running");
      assert.deepEqual(await refreshActive(owner), [
        { status: "running", trigger: "scheduled" },
      ]);
    } else if (await scheduledRunIsPending(owner)) {
      // From 03:37 UTC the request is refused until the day has a scheduled run, so there is no manual
      // run for the open to find: the request holds the lock, writes nothing and the open then opens.
      const asked = await second.query<{ outcome: string }>(
        requestRefreshSql,
        ask,
      );
      assert.equal(asked.rows[0]?.outcome, "scheduled_run_pending");
      const waiting = first.query<{ outcome: string }>(openRefreshSql, [
        randomUUID(),
      ]);
      try {
        await blockedBy(owner, openerPid, askerPid);
        await second.query("commit");
      } catch (error) {
        await second.query("rollback");
        await waiting.catch(() => undefined);
        await first.query("rollback").catch(() => undefined);
        throw error;
      }
      const answered = await waiting;
      await first.query("commit");
      assert.equal(answered.rows[0]?.outcome, "opened");
      assert.deepEqual(await refreshActive(owner), [
        { status: "running", trigger: "scheduled" },
      ]);
    } else {
      const asked = await second.query<{ outcome: string }>(
        requestRefreshSql,
        ask,
      );
      assert.equal(asked.rows[0]?.outcome, "queued");
      const waiting = first.query<{
        outcome: string;
        wait_until: string | null;
      }>(openRefreshSql, [randomUUID()]);
      try {
        await blockedBy(owner, openerPid, askerPid);
        await second.query("commit");
      } catch (error) {
        await second.query("rollback");
        await waiting.catch(() => undefined);
        await first.query("rollback").catch(() => undefined);
        throw error;
      }
      const answered = await waiting;
      await first.query("commit");
      assert.equal(answered.rows[0]?.outcome, "manual_running");
      const same = await as<{ same: boolean }>(
        owner,
        "provena_migrator",
        "select deadline_at::text = $1 as same from app.market_refresh_requests where trigger='manual'",
        [answered.rows[0]?.wait_until],
      );
      assert.deepEqual(same.rows, [{ same: true }]);
      assert.deepEqual(await refreshActive(owner), [
        { status: "queued", trigger: "manual" },
      ]);
      const scheduled = await as<{ rows: number }>(
        owner,
        "provena_migrator",
        "select pg_catalog.count(*)::integer as rows from app.market_refresh_requests where trigger='scheduled'",
      );
      assert.deepEqual(scheduled.rows, [{ rows: 0 }]);
    }
  }
  await refreshCleanup(owner);
}

/**
 * Two Members ask for a manual run at once. The first holds its request open, so the second waits for
 * the advisory lock and then sees the active run: one is queued and the other is refused with
 * already_running, with no deadlock and one row.
 */
async function twoManualRequests(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await refreshCleanup(owner);
  await refreshCompany(owner, world.first, "two-requests");
  await refreshDayOpened(owner);
  const holderPid = await backendPid(first);
  const waiterPid = await backendPid(second);

  await first.query("begin");
  await first.query("set local role provena_web");
  const asked = await first.query<{ outcome: string }>(requestRefreshSql, [
    world.first.member,
    world.first.auth,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(asked.rows[0]?.outcome, "queued");

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query<{ outcome: string }>(requestRefreshSql, [
    world.second.member,
    world.second.auth,
    randomUUID(),
    randomUUID(),
  ]);
  try {
    await blockedBy(owner, waiterPid, holderPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    await second.query("rollback").catch(() => undefined);
    throw error;
  }
  const refused = await waiting;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "already_running");
  assert.deepEqual(await refreshActive(owner), [
    { status: "queued", trigger: "manual" },
  ]);
  const rows = await as<{ rows: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as rows from app.market_refresh_requests where trigger='manual'",
  );
  assert.deepEqual(rows.rows, [{ rows: 1 }]);
  await refreshCleanup(owner);
}

/** How many refresh jobs today each of the companies has, as one line. */
async function refreshJobsToday(owner: Client, exas: readonly string[]) {
  const jobs = await as<{ jobs: string }>(
    owner,
    "provena_migrator",
    `select pg_catalog.string_agg(coalesce(jobs.total,0)::text, ',' order by company_row.exa_company_id) as jobs
       from app.market_companies as company_row
       left join (
         select subject_id, pg_catalog.count(*) as total from app.job_runs
          where job_type='refresh-market-company-v1' and refresh_bucket=${marketToday}
          group by subject_id) as jobs on jobs.subject_id = company_row.id
      where company_row.exa_company_id = any($1::text[])`,
    [exas],
  );
  return jobs.rows[0]?.jobs;
}

/**
 * A manual run's snapshot queue against the daily door, on a day nobody has queued, in both orders.
 * Both lock the day's run row first of the rows they share (the daily door creates it, the queue
 * waits for it), so the second waits for the first and then sees its jobs, with no deadlock. The queue
 * held first: the daily door queues only what the run did not. The daily door held first: the queue
 * finds no company left, queues none and finishes. Either way every company in scope has exactly one
 * job today.
 */
async function manualQueueAgainstDailyQueue(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const queueFirst of [true, false]) {
    await refreshCleanup(owner);
    const exas = [
      await refreshCompany(owner, world.first, `queue-a-${String(queueFirst)}`),
      await refreshCompany(owner, world.first, `queue-b-${String(queueFirst)}`),
      await refreshCompany(owner, world.first, `queue-c-${String(queueFirst)}`),
    ];
    await refreshDayOpened(owner);
    const run = await refreshClaimed(owner, world.first);
    const queuePid = await backendPid(first);
    const dailyPid = await backendPid(second);
    const queue = [run.jobId, 250];
    const daily = [randomUUID()];
    const dailySql =
      "select outcome, queued_count from private.enqueue_market_data_refresh(250,$1::uuid)";

    await first.query("begin");
    await first.query("set local role provena_worker");
    await second.query("begin");
    await second.query("set local role provena_worker");
    let queued: { outcome: string; queued_count: number };
    let dailyQueued: { outcome: string; queued_count: number };
    if (queueFirst) {
      const held = await first.query<{ outcome: string; queued_count: number }>(
        queueRefreshSnapshotsSql,
        queue,
      );
      queued = held.rows[0]!;
      const waiting = second.query<{ outcome: string; queued_count: number }>(
        dailySql,
        daily,
      );
      try {
        await blockedBy(owner, dailyPid, queuePid);
        await first.query("commit");
      } catch (error) {
        await first.query("rollback");
        await waiting.catch(() => undefined);
        await second.query("rollback").catch(() => undefined);
        throw error;
      }
      dailyQueued = (await waiting).rows[0]!;
      await second.query("commit");
    } else {
      const held = await second.query<{
        outcome: string;
        queued_count: number;
      }>(dailySql, daily);
      dailyQueued = held.rows[0]!;
      const waiting = first.query<{ outcome: string; queued_count: number }>(
        queueRefreshSnapshotsSql,
        queue,
      );
      try {
        await blockedBy(owner, queuePid, dailyPid);
        await second.query("commit");
      } catch (error) {
        await second.query("rollback");
        await waiting.catch(() => undefined);
        await first.query("rollback").catch(() => undefined);
        throw error;
      }
      queued = (await waiting).rows[0]!;
      await first.query("commit");
    }
    assert.equal(queued.outcome, "queued");
    assert.equal(dailyQueued.outcome, "queued");
    assert.equal(await refreshJobsToday(owner, exas), "1,1,1");
    const links = await as<{ queued: number; links: number }>(
      owner,
      "provena_migrator",
      `select request_row.snapshots_queued as queued,
              (select pg_catalog.count(*)::integer from app.market_refresh_request_jobs where request_id=request_row.id) as links
         from app.market_refresh_requests as request_row where request_row.id=$1::uuid`,
      [run.requestId],
    );
    assert.equal(links.rows[0]?.queued, queued.queued_count);
    assert.equal(links.rows[0]?.links, queued.queued_count);
    if (!queueFirst) assert.equal(queued.queued_count, 0);
    if (queueFirst) assert.ok(queued.queued_count >= 3);
  }
  await refreshCleanup(owner);
}

/** A manual run claimed and then made overdue, so the next request or open closes it. */
async function overdueRefreshRun(owner: Client, person: Person) {
  const run = await refreshClaimed(owner, person);
  await as(
    owner,
    "provena_migrator",
    `update app.market_refresh_requests set
        requested_at = pg_catalog.transaction_timestamp() - interval '3 hours',
        started_at = pg_catalog.transaction_timestamp() - interval '2 hours',
        deadline_at = pg_catalog.transaction_timestamp() - interval '1 hour'
      where id = $1::uuid`,
    [run.requestId],
  );
  return run;
}

/**
 * A run past its deadline, settled by its function while another Member's request closes it, in both
 * orders. The request locks the job run and then the request, as the settle does, so neither can wait
 * for the other's second lock. The settle held first: the request waits for the job run, finds the run
 * ended and queues its own. The request held first: it closed the run as failed with deadline_passed,
 * and the settle waits for the job run and answers unchanged. Either way the run ends exactly once,
 * the request is queued, and one run is active.
 */
async function expiryAgainstSettle(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const settleFirst of [true, false]) {
    await refreshCleanup(owner);
    await refreshCompany(owner, world.first, `expiry-${String(settleFirst)}`);
    await refreshDayOpened(owner);
    const old = await overdueRefreshRun(owner, world.first);
    const settlerPid = await backendPid(first);
    const askerPid = await backendPid(second);
    const ask = [
      world.second.member,
      world.second.auth,
      randomUUID(),
      randomUUID(),
    ];

    await first.query("begin");
    await first.query("set local role provena_worker");
    await second.query("begin");
    await second.query("set local role provena_web");
    let settled: { outcome: string; status: string };
    let requested: { outcome: string };
    if (settleFirst) {
      const held = await first.query<{ outcome: string; status: string }>(
        settleRefreshSql,
        [old.jobId, null],
      );
      settled = held.rows[0]!;
      const waiting = second.query<{ outcome: string }>(requestRefreshSql, ask);
      try {
        await blockedBy(owner, askerPid, settlerPid);
        await first.query("commit");
      } catch (error) {
        await first.query("rollback");
        await waiting.catch(() => undefined);
        await second.query("rollback").catch(() => undefined);
        throw error;
      }
      requested = (await waiting).rows[0]!;
      await second.query("commit");
    } else {
      const held = await second.query<{ outcome: string }>(
        requestRefreshSql,
        ask,
      );
      requested = held.rows[0]!;
      const waiting = first.query<{ outcome: string; status: string }>(
        settleRefreshSql,
        [old.jobId, null],
      );
      try {
        await blockedBy(owner, settlerPid, askerPid);
        await second.query("commit");
      } catch (error) {
        await second.query("rollback");
        await waiting.catch(() => undefined);
        await first.query("rollback").catch(() => undefined);
        throw error;
      }
      settled = (await waiting).rows[0]!;
      await first.query("commit");
    }
    assert.equal(requested.outcome, "queued");
    const ended = await as<{ code: string | null; status: string }>(
      owner,
      "provena_migrator",
      "select status, result_code as code from app.market_refresh_requests where id=$1::uuid",
      [old.requestId],
    );
    if (settleFirst) {
      assert.deepEqual(settled, { outcome: "settled", status: "completed" });
      assert.deepEqual(ended.rows, [{ code: null, status: "completed" }]);
    } else {
      assert.deepEqual(settled, { outcome: "unchanged", status: "failed" });
      assert.deepEqual(ended.rows, [
        { code: "deadline_passed", status: "failed" },
      ]);
    }
    assert.deepEqual(await refreshActive(owner), [
      { status: "queued", trigger: "manual" },
    ]);
  }
  await refreshCleanup(owner);
}
