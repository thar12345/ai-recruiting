import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, the races of editing a target company and of the
 * Role exclusion list: two Members editing one company from the same page, a
 * removal and a worker marking the company's search dispatched in either order, a
 * removal and the search stage planning its searches, an exclusion against the same
 * worker doors and the lookup, and two Members excluding one name. It also proves
 * the races of a Member adding a company: two Members adding one name, a removal
 * against the check's begin door, and the check's begin door against a second claim of
 * the same job. Every block is proven with pg_blocking_pids, never with a sleep.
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
  stage: "personas" | "lookups" = "personas",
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
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid)`,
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

function addArguments(person: Person, cycle: Cycle, name: string) {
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
  cycle: Cycle,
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
    const world = await createWorld(owner);
    await twoMembers(owner, first, second, world);
    await dispatchFirst(owner, first, second, world);
    await removeFirst(owner, first, second, world);
    await planningRace(owner, first, second, world);
    await excludeAfterDispatch(owner, first, second, world);
    await excludeFirst(owner, first, second, world);
    await excludeBeforePlanning(owner, first, second, world);
    await excludeBeforeLookup(owner, first, second, world);
    await twoExclusions(owner, first, second, world);
    await twoAdds(owner, first, second, world);
    await removeBeforeConfirmation(owner, first, second, world);
    await claimDuringBegin(owner, first, second, world);
    console.log("Autonomous sourcing target list concurrency passed.");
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
    console.error("Autonomous sourcing target list concurrency failed.");
    process.exitCode = 1;
  });
}
