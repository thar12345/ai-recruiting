import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how a Member's change to a Role's personas meets a persona run that
 * completes. Both take the Company for share and the Role for no key update first, so one of them
 * waits for the other:
 * - a Member's edit that commits first makes the run's write of that persona answer member_held,
 *   and nothing of the run is written;
 * - a completion that commits first makes the Member's edit answer stale, and the run's version
 *   stands;
 * - two Members' edit and retirement of one persona: the second answers stale;
 * - at the policy maximum, a Member's add and a completion that adds one: whichever commits
 *   second answers persona_count, in both orders.
 * - a Member's edit of a persona below the approval bar and the upkeep of the round that would
 *   retire it: an edit that commits first gives the persona a new version with no decisions, so the
 *   upkeep keeps it; an upkeep that commits first retires it, and the edit answers persona_retired.
 * Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingRolePersonaEditConcurrencyArguments(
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
    application_name: `provena_persona_edit_${name}`,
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

/** Opens a transaction as a role and runs the statement in it; the caller commits or rolls back. */
async function holdAs<Row extends QueryResultRow = QueryResultRow>(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  return connection.query<Row>(sql, [...values]);
}

/**
 * Starts a statement in an open transaction and answers when it is blocked on a lock. The pending
 * answer travels in an object: returning the promise itself would make this function wait for it.
 */
async function startBlocked<Row extends QueryResultRow = QueryResultRow>(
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
type World = Readonly<{
  memberA: Member;
  memberB: Member;
  roleId: string;
  briefId: string;
  companies: readonly string[];
}>;

async function createMember(owner: Client): Promise<Member> {
  const auth = randomUUID();
  const id = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [id, auth, `persona-edit-${id}@example.test`],
  );
  await owner.query("commit");
  return { auth, id };
}

const bandJson =
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}';

/**
 * A Company with a Role in the role_personas mode, an approved Role Brain, one brief and three
 * offerable target companies, all through the owner: the doors under test take it from there.
 */
async function createWorld(owner: Client): Promise<World> {
  const memberA = await createMember(owner);
  const memberB = await createMember(owner);
  const company = randomUUID();
  const roleId = randomUUID();
  const companyBrain = randomUUID();
  const companyBrainVersion = randomUUID();
  const roleBrain = randomUUID();
  const roleBrainVersion = randomUUID();
  const briefId = randomUUID();
  const companies = [randomUUID(), randomUUID(), randomUUID()];
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic persona edit company',$2,'UTC',$3::uuid)",
      [company, `persona-edit-${company}`, memberA.id],
    );
    await owner.query(
      "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
      [companyBrain, company],
    );
    await owner.query(
      `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,'persona-edit-lane','{}'::jsonb,$3::uuid)`,
      [companyBrainVersion, companyBrain, memberA.id],
    );
    await owner.query(
      "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
      [companyBrainVersion, companyBrain],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values($1::uuid,$2::uuid,'Synthetic persona edit role','active','UTC',pg_catalog.now(),$3::uuid)`,
      [roleId, company, memberA.id],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [roleBrain, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values($1::uuid,$2::uuid,1,'human_edit',1,'persona-edit-lane','{}'::jsonb,$3::uuid,$4::jsonb)`,
      [roleBrainVersion, roleBrain, memberA.id, bandJson],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid",
      [roleBrainVersion, roleBrain],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at,persona_mode)
       values($1::uuid,true,$2::uuid,pg_catalog.now(),'per_company')`,
      [roleId, memberA.id],
    );
    await owner.query(
      "update app.autonomous_sourcing_settings set persona_mode='role_personas' where role_id=$1::uuid",
      [roleId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_briefs(id,role_id,source_kind,role_brain_version_id,
         company_brain_version_id,client_stage_lock_version,schema_version,brief_json,fingerprint)
       values($1::uuid,$2::uuid,'role_brain',$3::uuid,$4::uuid,1,1,$5::jsonb,$6)`,
      [
        briefId,
        roleId,
        roleBrainVersion,
        companyBrainVersion,
        JSON.stringify({
          antiPatterns: [],
          company: {
            growth: [],
            sellsTo: [],
            stage: {
              fundingTotalUsd: null,
              growthBasisPoints: null,
              headcount: 50,
              latestRound: null,
            },
            stageAndFunding: [],
            whatTheyDo: [],
          },
          locationRule: [],
          mustHaves: [
            {
              id: "m1",
              sourceKey: "must_have:1",
              text: "Five years of payments",
            },
          ],
          namedCompanies: [],
          niceToHaves: [],
          role: { companyId: company, id: roleId, title: "Synthetic role" },
          schemaVersion: 1,
          seniority: { band: JSON.parse(bandJson) as unknown, texts: [] },
          targetBackgrounds: [],
        }),
        `${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`,
      ],
    );
    for (const [index, targetId] of companies.entries()) {
      await owner.query(
        `insert into app.autonomous_sourcing_target_companies(id,role_id,name,source_group,status,excluded)
         values($1::uuid,$2::uuid,$3,'recommended','pending_lookup',false)`,
        [targetId, roleId, `Synthetic target ${String(index + 1)}`],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_target_company_sources(role_id,target_company_id,source_group,reason,ordinal)
         values($1::uuid,$2::uuid,'recommended','Synthetic reason',$3)`,
        [roleId, targetId, index + 1],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { briefId, companies, memberA, memberB, roleId };
}

function spec(world: World, title = "Payments Engineer", employer = 0) {
  return {
    currentEmployers: [world.companies[employer]],
    educationLevel: "none",
    employment: "current",
    experienceYears: { max: 8, min: 3 },
    locations: ["London"],
    minTenureMonths: 12,
    pastEmployers: [],
    schemaVersion: 2,
    titles: [title],
  };
}

type PersonaWrite = Readonly<{
  personaId: string | null;
  label: string;
  rationale: string;
  spec: ReturnType<typeof spec>;
}>;

function write(
  world: World,
  personaId: string | null,
  label: string,
  title = "Payments Engineer",
): PersonaWrite {
  return {
    label,
    personaId,
    rationale: "Engineers at payment companies.",
    spec: spec(world, title),
  };
}

const beginSql = `select outcome, run_id::text as "runId"
  from private.begin_autonomous_sourcing_persona_run(
    $1::uuid, $2::uuid, $3, null, $4::uuid, null, $5::uuid)`;
const completeSql = `select outcome, personas_written as "written", personas_kept as "kept",
    personas_retired as "retired"
  from private.complete_autonomous_sourcing_persona_run(
    $1::uuid, $2::uuid, $3::jsonb, $4::uuid[], '{}'::uuid[], $5::uuid)`;
const editSql = `select outcome, version_number as "versionNumber", lock_version::text as "lockVersion"
  from private.edit_autonomous_sourcing_role_persona(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int8, $6, $7, $8::jsonb, $9::uuid, $10::uuid)`;
const addSql = `select outcome, persona_id::text as "personaId", lock_version::text as "lockVersion"
  from private.add_autonomous_sourcing_role_persona(
    $1::uuid, $2::uuid, $3::uuid, $4, $5, $6::jsonb, $7::uuid, $8::uuid)`;
const retireSql = `select outcome, persona_status as "status", lock_version::text as "lockVersion"
  from private.retire_autonomous_sourcing_role_persona(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int8, $6, $7::uuid, $8::uuid)`;

type Outcome = Readonly<{ outcome: string }>;

async function openRun(owner: Client, world: World): Promise<string> {
  const result = await as<Outcome & { runId: string }>(
    owner,
    "provena_worker",
    beginSql,
    [world.roleId, randomUUID(), "feedback", world.briefId, randomUUID()],
  );
  assert.equal(result.rows[0]?.outcome, "opened");
  const runId = result.rows[0]?.runId;
  assert.ok(runId);
  return runId;
}

/** A succeeded AI run whose manifest names the run, for the completion door to require. */
async function aiRunFor(owner: Client, runId: string): Promise<string> {
  const aiRunId = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json,completed_at)
     values($1::uuid,'autonomous_sourcing_role_personas','a2000000-0000-4000-8000-000000000001','openai','fixture-model',
       'succeeded'::app.work_status,$2,$3::jsonb,pg_catalog.now())`,
    [
      aiRunId,
      `persona-edit-lane-${aiRunId}`,
      JSON.stringify({ personaRunId: runId }),
    ],
  );
  return aiRunId;
}

function completeValues(
  runId: string,
  aiRunId: string,
  writes: readonly PersonaWrite[],
  retired: readonly string[] = [],
) {
  return [runId, aiRunId, JSON.stringify(writes), retired, randomUUID()];
}

type Completed = Outcome & { written: number; kept: number; retired: number };

async function complete(
  connection: Client,
  runId: string,
  aiRunId: string,
  writes: readonly PersonaWrite[],
) {
  const result = await as<Completed>(
    connection,
    "provena_worker",
    completeSql,
    completeValues(runId, aiRunId, writes),
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

type Edited = Outcome & {
  versionNumber: number | null;
  lockVersion: string | null;
};

function editValues(
  world: World,
  member: Member,
  personaId: string,
  expectedLock: number,
  label: string,
  title: string,
) {
  return [
    member.id,
    member.auth,
    world.roleId,
    personaId,
    expectedLock,
    label,
    "Engineers at payment companies.",
    JSON.stringify(spec(world, title)),
    randomUUID(),
    randomUUID(),
  ];
}

function addValues(world: World, member: Member, label: string) {
  return [
    member.id,
    member.auth,
    world.roleId,
    label,
    "Engineers at payment companies.",
    JSON.stringify(spec(world, "Payments Engineer", 1)),
    randomUUID(),
    randomUUID(),
  ];
}

function retireValues(
  world: World,
  member: Member,
  personaId: string,
  expectedLock: number,
) {
  return [
    member.id,
    member.auth,
    world.roleId,
    personaId,
    expectedLock,
    "Not a fit for this search",
    randomUUID(),
    randomUUID(),
  ];
}

type PersonaRow = Readonly<{
  id: string;
  label: string;
  status: string;
  held: boolean;
  lock: string;
  versions: number;
}>;

async function personas(owner: Client, world: World) {
  const result = await as<PersonaRow>(
    owner,
    "provena_migrator",
    `select persona_row.id::text as id, version_row.label, persona_row.status,
       persona_row.held_by_member_id is not null as held, persona_row.lock_version::text as lock,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_role_persona_versions as count_row
        where count_row.persona_id = persona_row.id) as versions
     from app.autonomous_sourcing_role_personas as persona_row
     join app.autonomous_sourcing_role_persona_versions as version_row
       on version_row.id = persona_row.current_version_id
     where persona_row.role_id = $1::uuid
     order by persona_row.created_at, persona_row.id`,
    [world.roleId],
  );
  return result.rows;
}

async function actionCount(owner: Client, world: World): Promise<number> {
  const result = await as<{ n: string }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::text as n from app.autonomous_sourcing_role_persona_actions where role_id=$1::uuid",
    [world.roleId],
  );
  return Number(result.rows[0]?.n);
}

async function runStatus(owner: Client, runId: string): Promise<string> {
  const result = await as<{ status: string }>(
    owner,
    "provena_migrator",
    "select status from app.autonomous_sourcing_persona_runs where id=$1::uuid",
    [runId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].status;
}

function byLabel(rows: readonly PersonaRow[], label: string): PersonaRow {
  const row = rows.find((candidate) => candidate.label === label);
  assert.ok(row, `${label} exists`);
  return row;
}

/** The writer's first run: three personas, completed. */
async function seed(owner: Client, world: World) {
  const runId = await openRun(owner, world);
  const aiRunId = await aiRunFor(owner, runId);
  const done = await complete(owner, runId, aiRunId, [
    write(world, null, "Payments engineers"),
    write(world, null, "Cards engineers", "Cards Engineer"),
    write(world, null, "Lending engineers", "Lending Engineer"),
  ]);
  assert.equal(done.outcome, "completed");
}

async function editBeforeCompletion(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
  runId: string,
) {
  const before = await personas(owner, world);
  const target = byLabel(before, "Payments engineers");
  const actions = await actionCount(owner, world);
  const aiRunId = await aiRunFor(owner, runId);

  // The Member's edit holds the Role's lock; the run's rewrite of the same persona waits for it.
  const winner = await holdAs<Edited>(
    first,
    "provena_web",
    editSql,
    editValues(
      world,
      world.memberA,
      target.id,
      1,
      "Payments engineers (member)",
      "Senior Payments Engineer",
    ),
  );
  assert.equal(winner.rows[0]?.outcome, "edited");
  assert.equal(winner.rows[0]?.lockVersion, "2");
  const contender = await startBlocked<Completed>(
    owner,
    second,
    "provena_worker",
    completeSql,
    completeValues(runId, aiRunId, [
      write(world, target.id, "Payments engineers (agent)"),
    ]),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "member_held");

  const after = await personas(owner, world);
  const persona = byLabel(after, "Payments engineers (member)");
  assert.equal(persona.versions, 2);
  assert.equal(persona.held, true);
  assert.equal(persona.lock, "2");
  assert.equal(after.length, before.length);
  assert.equal(await runStatus(owner, runId), "writing");
  assert.equal(await actionCount(owner, world), actions + 1);
}

async function completionBeforeEdit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
  runId: string,
) {
  const before = await personas(owner, world);
  const target = byLabel(before, "Cards engineers");
  const actions = await actionCount(owner, world);
  const aiRunId = await aiRunFor(owner, runId);

  // The completion holds the Role's lock; the Member's edit of the persona it rewrites waits for it.
  await first.query("begin");
  await first.query("set local role provena_worker");
  const winner = await first.query<Completed>(
    completeSql,
    completeValues(runId, aiRunId, [
      write(world, target.id, "Cards engineers (agent)", "Cards Engineer"),
    ]),
  );
  assert.equal(winner.rows[0]?.outcome, "completed");
  const contender = await startBlocked<Edited>(
    owner,
    second,
    "provena_web",
    editSql,
    editValues(
      world,
      world.memberB,
      target.id,
      1,
      "Cards engineers (member)",
      "Cards Engineer",
    ),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "stale");
  assert.equal(loser.rows[0]?.lockVersion, "2");

  const after = await personas(owner, world);
  const persona = byLabel(after, "Cards engineers (agent)");
  assert.equal(persona.versions, 2);
  assert.equal(persona.held, false);
  assert.equal(persona.lock, "2");
  assert.equal(
    after.some((row) => row.label === "Cards engineers (member)"),
    false,
  );
  assert.equal(await actionCount(owner, world), actions);
}

async function editAgainstRetirement(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const before = await personas(owner, world);
  const target = byLabel(before, "Lending engineers");
  const actions = await actionCount(owner, world);

  const winner = await holdAs<Edited>(
    first,
    "provena_web",
    editSql,
    editValues(
      world,
      world.memberA,
      target.id,
      1,
      "Lending engineers (member)",
      "Lending Engineer",
    ),
  );
  assert.equal(winner.rows[0]?.outcome, "edited");
  const contender = await startBlocked<
    Outcome & { status: string | null; lockVersion: string | null }
  >(
    owner,
    second,
    "provena_web",
    retireSql,
    retireValues(world, world.memberB, target.id, 1),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "stale");
  assert.equal(loser.rows[0]?.status, "active");
  assert.equal(loser.rows[0]?.lockVersion, "2");

  const after = await personas(owner, world);
  const persona = byLabel(after, "Lending engineers (member)");
  assert.equal(persona.status, "active");
  assert.equal(persona.held, true);
  assert.equal(await actionCount(owner, world), actions + 1);
}

/** Adds personas through the Member door until `count` of the Role's personas are active. */
async function fillTo(owner: Client, world: World, count: number) {
  for (
    let index = (await personas(owner, world)).length;
    index < count;
    index += 1
  ) {
    const added = await as<Outcome>(
      owner,
      "provena_web",
      addSql,
      addValues(world, world.memberA, `Filler ${String(index)}`),
    );
    assert.equal(added.rows[0]?.outcome, "added");
  }
}

async function addAtTheMaximum(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  await fillTo(owner, world, 14);
  const runId = await openRun(owner, world);
  const aiRunId = await aiRunFor(owner, runId);
  const before = await personas(owner, world);
  assert.equal(before.filter((row) => row.status === "active").length, 14);

  // The Member's add takes the fifteenth place first; the run's new persona waits and is refused.
  const winner = await holdAs<Outcome>(
    first,
    "provena_web",
    addSql,
    addValues(world, world.memberA, "Fifteenth by a Member"),
  );
  assert.equal(winner.rows[0]?.outcome, "added");
  const contender = await startBlocked<Completed>(
    owner,
    second,
    "provena_worker",
    completeSql,
    completeValues(runId, aiRunId, [
      write(world, null, "Fifteenth by the run"),
    ]),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const refused = await contender.pending;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "persona_count");
  let after = await personas(owner, world);
  assert.equal(after.length, 15);
  assert.equal(await runStatus(owner, runId), "writing");

  // A retirement makes room; now the run's completion holds the lock and the Member's add waits.
  const spare = byLabel(after, "Filler 3");
  const retired = await as<Outcome>(
    owner,
    "provena_web",
    retireSql,
    retireValues(world, world.memberA, spare.id, Number(spare.lock)),
  );
  assert.equal(retired.rows[0]?.outcome, "retired");
  const actions = await actionCount(owner, world);
  await first.query("begin");
  await first.query("set local role provena_worker");
  const run = await first.query<Completed>(
    completeSql,
    completeValues(runId, aiRunId, [
      write(world, null, "Fifteenth by the run"),
    ]),
  );
  assert.equal(run.rows[0]?.outcome, "completed");
  const lateContender = await startBlocked<
    Outcome & { personaId: string | null }
  >(
    owner,
    second,
    "provena_web",
    addSql,
    addValues(world, world.memberB, "Sixteenth by a Member"),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const answer = await lateContender.pending;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "persona_count");
  assert.equal(answer.rows[0]?.personaId, null);
  after = await personas(owner, world);
  assert.equal(after.filter((row) => row.status === "active").length, 15);
  assert.equal(
    after.some((row) => row.label === "Sixteenth by a Member"),
    false,
  );
  assert.equal(await actionCount(owner, world), actions);
}

const defaultPolicyId = "a5000000-0000-4000-8000-000000000001";

type Cycle = Readonly<{ id: string; number: number }>;

/** A role_personas cycle written by hand, on the brief of the world and the default policy. */
async function createCycle(
  owner: Client,
  world: World,
  number: number,
  status: "completed" | "planning",
): Promise<Cycle> {
  const cycleId = randomUUID();
  const jobId = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `with job as (
       insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
         idempotency_key,input_json,correlation_id)
       values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'pending',1,$1::text,'{}'::jsonb,
         pg_catalog.gen_random_uuid()))
     insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,
       role_brain_version_id,job_run_id,completed_at,persona_mode,brief_id)
     select $2::uuid,$3::uuid,$4,$5,'manual',$6::uuid,brain.latest_approved_version_id,$1::uuid,
       case when $5 = 'completed' then pg_catalog.now() end,'role_personas',$7::uuid
     from app.role_brains as brain where brain.role_id = $3::uuid`,
    [
      jobId,
      cycleId,
      world.roleId,
      number,
      status,
      defaultPolicyId,
      world.briefId,
    ],
  );
  return { id: cycleId, number };
}

async function endCycle(owner: Client, cycle: Cycle) {
  await as(
    owner,
    "provena_migrator",
    "update app.autonomous_sourcing_cycles set status='completed', completed_at=pg_catalog.now() where id=$1::uuid",
    [cycle.id],
  );
}

/**
 * Gives the persona a persisted search in the closed cycle and fifteen results of its current
 * version that the Members rejected, so it is under the default bar of fifteen decisions and five
 * percent approved. All of it goes through the owner, as the later tickets' doors will.
 */
async function rejectedFifteenTimes(
  owner: Client,
  world: World,
  history: Cycle,
  personaId: string,
  rank: number,
) {
  const searchId = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `do $seed$
     declare
       version_ref uuid;
       person_ref uuid;
       snapshot_ref uuid;
       result_ref uuid;
       batch_ref uuid;
       judgement_ref uuid;
       step integer;
     begin
       select persona_row.current_version_id into version_ref
       from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = '${personaId}'::uuid;
       insert into app.autonomous_sourcing_cycle_role_personas(cycle_id,role_id,persona_id,persona_version_id,
         plan_rank,plan_status,company_searches_planned)
       values('${history.id}'::uuid,'${world.roleId}'::uuid,'${personaId}'::uuid,version_ref,${String(rank)},'planned',1);
       insert into app.autonomous_sourcing_persona_searches(id,role_id,cycle_id,persona_id,persona_version_id,
         plan_ordinal,scope,target_company_id,variant_kind,variant_index,fingerprint,query_text,num_results,
         reserve_micro_usd,status,cost_micro_usd,cost_reported,dispatched_at,settled_at,returned_count,
         drop_counts_json,profiles_found)
       values('${searchId}'::uuid,'${world.roleId}'::uuid,'${history.id}'::uuid,'${personaId}'::uuid,version_ref,
         ${String(rank)},'company','${world.companies[0]}'::uuid,'all_titles',0,
         pg_catalog.md5('${searchId}') || pg_catalog.md5('x${searchId}'),'lane query',50,47000,'persisted',47000,true,
         pg_catalog.now(),pg_catalog.now(),15,
         '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb,
         15);
       for step in 1 .. 15 loop
         person_ref := pg_catalog.gen_random_uuid();
         snapshot_ref := pg_catalog.gen_random_uuid();
         result_ref := pg_catalog.gen_random_uuid();
         batch_ref := pg_catalog.gen_random_uuid();
         judgement_ref := pg_catalog.gen_random_uuid();
         insert into app.people(id,full_name) values(person_ref,'Synthetic lane person');
         insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
           content_checksum,observed_at)
         values(snapshot_ref,person_ref,5,'Synthetic lane person',
           '{"schemaVersion":5,"profileText":"Led card payment systems."}'::jsonb,
           'lane-' || snapshot_ref::text,pg_catalog.now());
         insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,
           persona_search_id,role_persona_version_id,status)
         values(result_ref,'${world.roleId}'::uuid,person_ref,snapshot_ref,'${history.id}'::uuid,
           '${searchId}'::uuid,version_ref,'queued');
         insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,
           attempt_count,settled_at)
         values(batch_ref,'${world.roleId}'::uuid,'${history.id}'::uuid,
           (select coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1
            from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = '${history.id}'::uuid),
           'persisted',array[result_ref],1,pg_catalog.now());
         insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,verdict,
           model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,
           profile_snapshot_id,projection_version,seniority_level,seniority_fit)
         select judgement_ref,'${world.roleId}'::uuid,result_ref,'${history.id}'::uuid,batch_ref,1,'judged','strong',
           'strong','[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":"Led card payment systems."}]'::jsonb,
           '[]'::jsonb,'The profile fits the role.',
           (select prompt_row.id from app.ai_prompt_versions as prompt_row
            where prompt_row.capability = 'autonomous_sourcing_judgement'),
           brain_row.latest_approved_version_id,snapshot_ref,1,'mid','within'
         from app.role_brains as brain_row where brain_row.role_id = '${world.roleId}'::uuid;
         insert into app.autonomous_sourcing_review_decisions(role_id,result_id,person_id,cycle_id,decision,quick_picks,
           judge_verdict,decided_by_member_id,judgement_id)
         values('${world.roleId}'::uuid,result_ref,person_ref,'${history.id}'::uuid,'rejected',
           array['wrong_company_type'],'strong','${world.memberA.id}'::uuid,judgement_ref);
       end loop;
     end
     $seed$`,
  );
}

const upkeepSql = `select outcome, retired_count as "retired", flagged_count as "flagged"
  from private.apply_autonomous_sourcing_role_persona_upkeep($1::uuid, $2::uuid)`;

type Upkeep = Outcome & { retired: number | null; flagged: number | null };

async function personaState(owner: Client, personaId: string) {
  const result = await as<{
    status: string;
    reason: string | null;
    held: boolean;
    versions: number;
  }>(
    owner,
    "provena_migrator",
    `select persona_row.status, persona_row.retired_reason as reason,
       persona_row.held_by_member_id is not null as held,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_role_persona_versions as count_row
        where count_row.persona_id = persona_row.id) as versions
     from app.autonomous_sourcing_role_personas as persona_row where persona_row.id = $1::uuid`,
    [personaId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

/**
 * Two personas of the writer, each rejected fifteen times and so below the default approval bar. The
 * upkeep of a round and a Member's edit of the same persona meet on the Role's lock: an edit that
 * wins gives the persona a version with no decisions, so the upkeep that waits keeps it; an upkeep
 * that wins retires the persona, so the edit that waits answers persona_retired.
 */
async function upkeepAgainstEdit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const rows = await personas(owner, world);
  const editedFirst = byLabel(rows, "Cards engineers (agent)");
  const upkeepFirst = byLabel(rows, "Fifteenth by the run");
  assert.equal(editedFirst.held, false);
  assert.equal(upkeepFirst.held, false);
  const history = await createCycle(owner, world, 1, "completed");
  await rejectedFifteenTimes(owner, world, history, editedFirst.id, 0);

  // The Member's edit holds the Role's lock; the round's upkeep waits, then finds a new version.
  const open = await createCycle(owner, world, 2, "planning");
  const edit = await holdAs<Edited>(
    first,
    "provena_web",
    editSql,
    editValues(
      world,
      world.memberA,
      editedFirst.id,
      Number(editedFirst.lock),
      "Cards engineers (edited under upkeep)",
      "Cards Engineer",
    ),
  );
  assert.equal(edit.rows[0]?.outcome, "edited");
  const waiting = await startBlocked<Upkeep>(
    owner,
    second,
    "provena_worker",
    upkeepSql,
    [open.id, randomUUID()],
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const kept = await waiting.pending;
  await second.query("commit");
  assert.equal(kept.rows[0]?.outcome, "applied");
  assert.equal(kept.rows[0]?.retired, 0);
  assert.equal(kept.rows[0]?.flagged, 0);
  const editedState = await personaState(owner, editedFirst.id);
  assert.equal(editedState.status, "active");
  assert.equal(editedState.held, true);
  assert.equal(editedState.versions, editedFirst.versions + 1);

  // The upkeep of the next round holds the lock and retires the second persona; the Member's edit
  // of it waits and is answered that the persona is retired.
  await endCycle(owner, open);
  await rejectedFifteenTimes(owner, world, history, upkeepFirst.id, 1);
  const next = await createCycle(owner, world, 3, "planning");
  const retiring = await holdAs<Upkeep>(first, "provena_worker", upkeepSql, [
    next.id,
    randomUUID(),
  ]);
  assert.equal(retiring.rows[0]?.outcome, "applied");
  assert.equal(retiring.rows[0]?.retired, 1);
  const lateEdit = await startBlocked<Edited>(
    owner,
    second,
    "provena_web",
    editSql,
    editValues(
      world,
      world.memberB,
      upkeepFirst.id,
      Number(upkeepFirst.lock),
      "Fifteenth edited too late",
      "Payments Engineer",
    ),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const refused = await lateEdit.pending;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "persona_retired");
  const retiredState = await personaState(owner, upkeepFirst.id);
  assert.equal(retiredState.status, "retired");
  assert.equal(retiredState.reason, "low_approval");
  assert.equal(retiredState.held, false);
  assert.equal(retiredState.versions, upkeepFirst.versions);
}

async function main() {
  if (
    !parseAutonomousSourcingRolePersonaEditConcurrencyArguments(
      process.argv.slice(2),
    )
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
    await seed(owner, world);
    // One run stays open through the first two scenarios: the first refuses its write of a held
    // persona and leaves it writing, the second completes it.
    const runId = await openRun(owner, world);
    await editBeforeCompletion(owner, first, second, world, runId);
    await completionBeforeEdit(owner, first, second, world, runId);
    assert.equal(await runStatus(owner, runId), "completed");
    await editAgainstRetirement(owner, first, second, world);
    await addAtTheMaximum(owner, first, second, world);
    await upkeepAgainstEdit(owner, first, second, world);
    console.log("Autonomous sourcing role persona edit concurrency passed.");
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
    console.error("Autonomous sourcing role persona edit concurrency failed.");
    process.exitCode = 1;
  });
}
