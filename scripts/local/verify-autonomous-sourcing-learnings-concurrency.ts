import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with two real sessions, how two Members saving a Role's learnings meet.
 * Both save from the version they read: the one that holds the pointer first
 * stores a version, and the other waits on the pointer and then answers stale
 * without writing. Two first saves of a Role with no pointer meet on the pointer's
 * insert, and the second finds the first's version. The same save sent twice waits
 * and then replays the first answer. PRO-647 adds the learning agent's side: a
 * Member's save against the agent's completion in both orders, two cron ticks that
 * meet on one Role, and a completion against a dead letter. PRO-650 adds the Role
 * Brain suggestions: a Member's resolution against the sweep in both orders, two
 * resolutions of one suggestion, two sweeps that meet on one Role, and the sweep and
 * the cron's visit, which skip each other's locks instead of waiting for them.
 * Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingLearningsConcurrencyArguments(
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
    application_name: `provena_learnings_${name}`,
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
  company: string;
  memberA: Member;
  memberB: Member;
}>;
type Member = Readonly<{ auth: string; id: string }>;

async function createMember(owner: Client): Promise<Member> {
  const auth = randomUUID();
  const id = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [id, auth, `learnings-${id}@example.test`],
  );
  await owner.query("commit");
  return { auth, id };
}

async function createWorld(owner: Client): Promise<World> {
  const memberA = await createMember(owner);
  const memberB = await createMember(owner);
  const company = randomUUID();
  await as(
    owner,
    "provena_migrator",
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic learnings company',$2,'UTC',$3::uuid)",
    [company, `learnings-${company}`, memberA.id],
  );
  return { company, memberA, memberB };
}

async function createRole(owner: Client, world: World): Promise<string> {
  const roleId = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,'Synthetic learnings role','active','UTC',pg_catalog.now(),$3::uuid)`,
    [roleId, world.company, world.memberA.id],
  );
  return roleId;
}

const editSql = `select outcome, version_id as "versionId", version_number as "versionNumber",
    lock_version::text as "lockVersion", was_replayed as "wasReplayed"
  from private.edit_autonomous_sourcing_learnings(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int8, $6::jsonb, $7::uuid, $8::uuid)`;

type Answer = Readonly<{
  outcome: string;
  versionId: string | null;
  versionNumber: number | null;
  lockVersion: string | null;
  wasReplayed: boolean;
}>;

function editValues(
  member: Member,
  roleId: string,
  expectedVersion: string | null,
  expectedLock: number,
  lines: readonly { sourceLineId: string | null; text: string }[],
  key: string,
) {
  return [
    member.id,
    member.auth,
    roleId,
    expectedVersion,
    expectedLock,
    JSON.stringify(lines),
    key,
    randomUUID(),
  ];
}

async function edit(
  connection: Client,
  member: Member,
  roleId: string,
  expectedVersion: string | null,
  expectedLock: number,
  lines: readonly { sourceLineId: string | null; text: string }[],
  key: string = randomUUID(),
): Promise<Answer> {
  const result = await as<Answer>(
    connection,
    "provena_web",
    editSql,
    editValues(member, roleId, expectedVersion, expectedLock, lines, key),
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

type RoleState = Readonly<{
  pointers: number;
  versions: number;
  lines: number;
  audits: number;
  records: number;
  current: string | null;
  lock: string | null;
}>;

async function state(owner: Client, roleId: string): Promise<RoleState> {
  const result = await as<{
    pointers: string;
    versions: string;
    lines: string;
    audits: string;
    records: string;
    current: string | null;
    lock: string | null;
  }>(
    owner,
    "provena_migrator",
    `select
       (select pg_catalog.count(*) from app.autonomous_sourcing_learnings where role_id=$1::uuid)::text as pointers,
       (select pg_catalog.count(*) from app.autonomous_sourcing_learning_versions where role_id=$1::uuid)::text as versions,
       (select pg_catalog.count(*) from app.autonomous_sourcing_learning_lines where role_id=$1::uuid)::text as lines,
       (select pg_catalog.count(*) from app.audit_events where action='autonomous_sourcing.learnings_edited' and after_json->>'roleId'=$1::text)::text as audits,
       (select pg_catalog.count(*) from app.idempotency_records where scope='autonomous_sourcing.learnings:'||$1::text)::text as records,
       (select current_version_id::text from app.autonomous_sourcing_learnings where role_id=$1::uuid) as current,
       (select lock_version::text from app.autonomous_sourcing_learnings where role_id=$1::uuid) as lock`,
    [roleId],
  );
  const row = result.rows[0];
  assert.ok(row);
  return {
    audits: Number(row.audits),
    current: row.current,
    lines: Number(row.lines),
    lock: row.lock,
    pointers: Number(row.pointers),
    records: Number(row.records),
    versions: Number(row.versions),
  };
}

/** Starts a save in an open transaction and answers when it is blocked on a lock. */
async function startBlocked(
  owner: Client,
  connection: Client,
  member: Member,
  roleId: string,
  expectedVersion: string | null,
  expectedLock: number,
  lines: readonly { sourceLineId: string | null; text: string }[],
  key: string = randomUUID(),
) {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  await connection.query("begin");
  await connection.query("set local role provena_web");
  const waiting = connection.query<Answer>(
    editSql,
    editValues(member, roleId, expectedVersion, expectedLock, lines, key),
  );
  waiting.catch(() => undefined);
  await blocked(owner, pid.rows[0].pid);
  return { pending: waiting };
}

async function sameVersion(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const roleId = await createRole(owner, world);
  const seeded = await edit(owner, world.memberA, roleId, null, 0, [
    { sourceLineId: null, text: "Prefers founders who ran a payments team" },
  ]);
  assert.equal(seeded.outcome, "edited");
  assert.ok(seeded.versionId);
  const line = await as<{ id: string }>(
    owner,
    "provena_migrator",
    "select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id=$1::uuid",
    [seeded.versionId],
  );
  const lineId = line.rows[0]?.id;
  assert.ok(lineId);

  await first.query("begin");
  await first.query("set local role provena_web");
  const winner = await first.query<Answer>(
    editSql,
    editValues(
      world.memberA,
      roleId,
      seeded.versionId,
      1,
      [
        {
          sourceLineId: lineId,
          text: "Prefers founders who ran a payments team",
        },
        { sourceLineId: null, text: "Likes a stretch of consulting" },
      ],
      randomUUID(),
    ),
  );
  assert.equal(winner.rows[0]?.outcome, "edited");
  const winnerVersion = winner.rows[0]?.versionId;
  assert.ok(winnerVersion);

  const loserKey = randomUUID();
  let contender: Awaited<ReturnType<typeof startBlocked>>;
  try {
    contender = await startBlocked(
      owner,
      second,
      world.memberB,
      roleId,
      seeded.versionId,
      1,
      [
        {
          sourceLineId: lineId,
          text: "Prefers founders who ran a payments team",
        },
        { sourceLineId: null, text: "Dislikes agency-only careers" },
      ],
      loserKey,
    );
    // The contender blocks on the pointer, which the first save holds.
  } catch (error) {
    await first.query("rollback");
    throw error;
  }
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "stale");
  assert.equal(loser.rows[0]?.versionId, winnerVersion);
  assert.equal(loser.rows[0]?.lockVersion, "2");

  const after = await state(owner, roleId);
  assert.deepEqual(
    [
      after.pointers,
      after.versions,
      after.lines,
      after.audits,
      after.records,
      after.current,
      after.lock,
    ],
    [1, 2, 3, 2, 2, winnerVersion, "2"],
  );
  const lost = await as<{ n: string }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::text as n from app.autonomous_sourcing_learning_lines where role_id=$1::uuid and display_text='Dislikes agency-only careers'",
    [roleId],
  );
  assert.equal(lost.rows[0]?.n, "0");
}

async function firstSaves(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const roleId = await createRole(owner, world);
  assert.equal((await state(owner, roleId)).pointers, 0);

  await first.query("begin");
  await first.query("set local role provena_web");
  const winner = await first.query<Answer>(
    editSql,
    editValues(
      world.memberA,
      roleId,
      null,
      0,
      [{ sourceLineId: null, text: "Prefers founders" }],
      randomUUID(),
    ),
  );
  assert.equal(winner.rows[0]?.outcome, "edited");
  const winnerVersion = winner.rows[0]?.versionId;
  assert.ok(winnerVersion);

  let contender: Awaited<ReturnType<typeof startBlocked>>;
  try {
    // With no pointer row to lock, the contender meets the first save on the
    // pointer's insert and waits for it to commit.
    contender = await startBlocked(
      owner,
      second,
      world.memberB,
      roleId,
      null,
      0,
      [{ sourceLineId: null, text: "Dislikes agencies" }],
    );
  } catch (error) {
    await first.query("rollback");
    throw error;
  }
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "stale");
  assert.equal(loser.rows[0]?.versionId, winnerVersion);
  assert.equal(loser.rows[0]?.lockVersion, "1");

  const after = await state(owner, roleId);
  assert.deepEqual(
    [
      after.pointers,
      after.versions,
      after.lines,
      after.audits,
      after.records,
      after.current,
      after.lock,
    ],
    [1, 1, 1, 1, 1, winnerVersion, "1"],
  );
}

async function sameSaveTwice(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const roleId = await createRole(owner, world);
  const seeded = await edit(owner, world.memberA, roleId, null, 0, [
    { sourceLineId: null, text: "Has run a payments team" },
  ]);
  assert.ok(seeded.versionId);
  const line = await as<{ id: string }>(
    owner,
    "provena_migrator",
    "select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id=$1::uuid",
    [seeded.versionId],
  );
  const lineId = line.rows[0]?.id;
  assert.ok(lineId);
  const lines = [
    { sourceLineId: lineId, text: "Has run a payments team" },
    { sourceLineId: null, text: "Likes people who have been on call" },
  ];
  const key = randomUUID();

  await first.query("begin");
  await first.query("set local role provena_web");
  const winner = await first.query<Answer>(
    editSql,
    editValues(world.memberA, roleId, seeded.versionId, 1, lines, key),
  );
  assert.equal(winner.rows[0]?.outcome, "edited");
  const winnerVersion = winner.rows[0]?.versionId;
  assert.ok(winnerVersion);

  let contender: Awaited<ReturnType<typeof startBlocked>>;
  try {
    contender = await startBlocked(
      owner,
      second,
      world.memberA,
      roleId,
      seeded.versionId,
      1,
      lines,
      key,
    );
  } catch (error) {
    await first.query("rollback");
    throw error;
  }
  await first.query("commit");
  const repeat = await contender.pending;
  await second.query("commit");
  assert.equal(repeat.rows[0]?.outcome, "replayed");
  assert.equal(repeat.rows[0]?.wasReplayed, true);
  assert.equal(repeat.rows[0]?.versionId, winnerVersion);
  assert.equal(repeat.rows[0]?.lockVersion, "2");

  const after = await state(owner, roleId);
  assert.deepEqual(
    [after.versions, after.audits, after.records, after.lock],
    [2, 2, 2, "2"],
  );
}

// ---------------------------------------------------------------------------
// PRO-647: the learning agent's runs
// ---------------------------------------------------------------------------

/** Several statements as one role in one transaction. */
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

async function ensureCompanyBrain(owner: Client, world: World) {
  const brain = randomUUID();
  const version = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.company_brains(id,company_id) values('${brain}','${world.company}');
     insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values('${version}','${brain}',1,'human_edit',1,'lane-${version}','{}'::jsonb,'${world.memberA.id}');
     update app.company_brains set current_version_id='${version}' where id='${brain}';
     insert into app.client_company_stages(company_id,headcount,source,observed_at)
       values('${world.company}',50,'provider',pg_catalog.now());`,
  );
}

/**
 * Sets the learning prompts' lifecycle, with the immutability trigger lifted for one statement.
 * `active` is the persona-aware second version, which production runs once it is switched on;
 * `migrated` gives the first version the stamp the activation migration gave it and leaves the
 * second inactive, so the pgTAP suites that run after this lane still find the database as migrated.
 */
async function setLearningPrompt(
  owner: Client,
  state: "active" | "inactive" | "migrated",
) {
  const stamps = {
    active: { first: "null::timestamptz", second: "pg_catalog.now()" },
    inactive: { first: "null::timestamptz", second: "null::timestamptz" },
    migrated: {
      first:
        "(select applied_at from app.schema_revisions where revision='20261123161238')",
      second: "null::timestamptz",
    },
  }[state];
  await script(
    owner,
    "provena_migrator",
    `alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
     update app.ai_prompt_versions
       set activated_at = case version_number when 1 then ${stamps.first} else ${stamps.second} end
       where capability = 'autonomous_sourcing_learning';
     alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;`,
  );
}

async function disableRole(owner: Client, roleId: string, member: Member) {
  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_settings set enabled=false,
       enabled_changed_by_member_id='${member.id}', enabled_changed_at=pg_catalog.now()
     where role_id='${roleId}';`,
  );
}

const rejectSql = `select outcome, decision_id::text as "decisionId"
  from private.reject_autonomous_sourcing_result(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, array['wrong_level']::text[], null, 4200, $5::uuid, $6::uuid)`;

/**
 * A Role with an approved Role Brain, an enabled switch and a cycle up to its judge
 * stage, which is where results are judged and decided. Nothing is decided yet.
 */
async function createCycleRole(
  owner: Client,
  world: World,
): Promise<Readonly<{ approved: string; cycleId: string; roleId: string }>> {
  const member = world.memberA;
  const roleId = randomUUID();
  const brain = randomUUID();
  const approved = randomUUID();
  const item = (key: string, section: string, text: string, ordinal: number) =>
    `('${approved}','${key}','${section}','${text}',${ordinal},'human_authored','${member.id}')`;
  await script(
    owner,
    "provena_migrator",
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values('${roleId}','${world.company}','Synthetic learning agent role','active','UTC',pg_catalog.now(),'${member.id}');
     insert into app.role_brains(id,role_id) values('${brain}','${roleId}');
     insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values('${approved}','${brain}',1,'human_edit',1,'lane-${approved}','{}'::jsonb,'${member.id}','{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb);
     insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id) values
       ${item("must_have:1", "must_have", "Five years running payment systems", 0)},
       ${item("must_have:2", "must_have", "Has led a team of engineers", 1)},
       ${item("anti_pattern:1", "anti_pattern", "Hops jobs every year", 0)},
       ${item("target:1", "target_company", "Aurora Pay", 0)};
     update app.role_brains set current_version_id='${approved}', latest_approved_version_id='${approved}' where id='${brain}';
     insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
       values('${roleId}',true,'${member.id}',pg_catalog.now());`,
  );

  const requested = await as<{ outcome: string; cycleId: string }>(
    owner,
    "provena_web",
    `select outcome, cycle_id::text as "cycleId"
       from private.request_autonomous_sourcing_cycle($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
    [member.id, member.auth, roleId, randomUUID(), randomUUID()],
  );
  assert.equal(requested.rows[0]?.outcome, "requested");
  const cycleId = requested.rows[0]?.cycleId;
  assert.ok(cycleId);
  const claimed = await as<{ claimToken: string }>(
    owner,
    "provena_worker",
    `select claim_token::text as "claimToken" from private.claim_autonomous_sourcing_cycle($1::uuid)`,
    [cycleId],
  );
  const claimToken = claimed.rows[0]?.claimToken;
  assert.ok(claimToken);
  await as(
    owner,
    "provena_worker",
    "select outcome from private.release_autonomous_sourcing_cycle($1::uuid,$2::uuid)",
    [cycleId, claimToken],
  );

  await script(
    owner,
    "provena_migrator",
    `update app.autonomous_sourcing_target_companies as target_update set
       status='queued',
       provider_company_id='exa-lane-'||target_update.rank::text,
       domain='company-'||target_update.rank::text||'.example.test'
     where target_update.role_id='${roleId}' and target_update.status='pending_lookup';
     insert into app.autonomous_sourcing_company_stages(provider_company_id,lookup_status,headcount,facts_observed_at)
       select target_row.provider_company_id, 'found', 10, pg_catalog.now()
         from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id='${roleId}' and target_row.provider_company_id is not null
       on conflict do nothing;`,
  );
  const target = await as<{ id: string; providerCompanyId: string }>(
    owner,
    "provena_migrator",
    `select id::text, provider_company_id as "providerCompanyId"
       from app.autonomous_sourcing_target_companies where role_id=$1::uuid and rank=1`,
    [roleId],
  );
  const targetId = target.rows[0]?.id;
  assert.ok(targetId);
  const persona = JSON.stringify({
    company: {
      providerCompanyId: target.rows[0]?.providerCompanyId,
      targetCompanyId: targetId,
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
  const personaId = randomUUID();
  await as(
    owner,
    "provena_migrator",
    `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,$4::jsonb,'Senior engineers who run payment systems at scale.',$5::uuid,$6::uuid)`,
    [personaId, roleId, targetId, persona, member.id, approved],
  );
  await script(
    owner,
    "provena_migrator",
    `insert into app.autonomous_sourcing_searches(role_id,cycle_id,target_company_id,persona_version_id)
       values('${roleId}','${cycleId}','${targetId}','${personaId}');
     update app.autonomous_sourcing_cycles set personas_planned_at=pg_catalog.now(),
       searches_planned_at=pg_catalog.now(), status='searching' where id='${cycleId}';`,
  );

  return { approved, cycleId, roleId };
}

/**
 * A Role the way production holds one once its Members have decided ten results:
 * an approved Role Brain, an enabled switch, a cycle up to its judge stage and ten
 * rejections of results the judge answered maybe.
 */
async function createDecidedRole(owner: Client, world: World): Promise<string> {
  const member = world.memberA;
  const { approved, cycleId, roleId } = await createCycleRole(owner, world);
  for (let index = 0; index < 10; index += 1) {
    const person = randomUUID();
    const snapshot = randomUUID();
    const result = randomUUID();
    const batch = randomUUID();
    await script(
      owner,
      "provena_migrator",
      `insert into app.people(id,full_name) values('${person}','Synthetic Person ${index}');
       insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
         values('${snapshot}','${person}',5,'Synthetic Person ${index}',
           '{"schemaVersion":5,"profileText":"Led card payment systems."}'::jsonb,'lane-${snapshot}',pg_catalog.now());
       insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status)
         select '${result}',search_row.role_id,'${person}','${snapshot}',search_row.cycle_id,search_row.id,search_row.target_company_id,'awaiting_judgement'
         from app.autonomous_sourcing_searches as search_row where search_row.cycle_id='${cycleId}';
       insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
         values('${batch}','${roleId}','${cycleId}',${index},'persisted',array['${result}']::uuid[],1,pg_catalog.now());
       insert into app.autonomous_sourcing_judgements(role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit)
         select '${roleId}','${result}','${cycleId}','${batch}',1,'judged','maybe','maybe',
           '[{"stableKey":"must_have:1","modelReading":"met","reading":"met","evidence":"Led card payment systems."},{"stableKey":"must_have:2","modelReading":"cant_tell","reading":"cant_tell","evidence":null}]'::jsonb,
           '[]'::jsonb,'The profile fits the role as the Role Brain describes it.',
           (select prompt_row.id from app.ai_prompt_versions as prompt_row where prompt_row.capability='autonomous_sourcing_judgement'),
           '${approved}','${snapshot}',1,'unknown';
       update app.autonomous_sourcing_cycles set judgement_prompt_version_id=(select prompt_row.id from app.ai_prompt_versions as prompt_row where prompt_row.capability='autonomous_sourcing_judgement' and prompt_row.version_number=1) where id='${cycleId}' and judgement_prompt_version_id is null;
       update app.autonomous_sourcing_results set status='queued' where id='${result}';`,
    );
    const rejected = await as<{ outcome: string }>(
      owner,
      "provena_web",
      rejectSql,
      [member.id, member.auth, roleId, result, randomUUID(), randomUUID()],
    );
    assert.equal(rejected.rows[0]?.outcome, "rejected");
  }
  return roleId;
}

type Run = Readonly<{ runId: string; claimToken: string; aiRunId: string }>;

const enqueueSql = `select run_id::text as "runId", role_id::text as "roleId",
    outbox_event_id::text as "eventId", trigger_kind as "triggerKind"
  from private.enqueue_due_autonomous_sourcing_learning_runs(100, $1::uuid)`;

type Enqueued = Readonly<{
  runId: string;
  roleId: string;
  eventId: string;
  triggerKind: string;
}>;

/** Queues, claims and begins the run for a Role that has just become due. */
async function beginRun(owner: Client, roleId: string): Promise<Run> {
  const queued = await as<Enqueued>(owner, "provena_worker", enqueueSql, [
    randomUUID(),
  ]);
  const mine = queued.rows.filter((row) => row.roleId === roleId);
  assert.equal(mine.length, 1);
  assert.equal(mine[0]?.triggerKind, "decision_batch");
  const runId = mine[0]?.runId;
  assert.ok(runId);
  const claimed = await as<{ outcome: string; claimToken: string }>(
    owner,
    "provena_worker",
    `select outcome, claim_token::text as "claimToken" from private.claim_autonomous_sourcing_learning_run($1::uuid)`,
    [runId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const claimToken = claimed.rows[0]?.claimToken;
  assert.ok(claimToken);
  const begun = await as<{ outcome: string; aiRunId: string }>(
    owner,
    "provena_worker",
    `select outcome, ai_run_id::text as "aiRunId" from private.begin_autonomous_sourcing_learning_attempt_v4($1::uuid,$2::uuid)`,
    [runId, claimToken],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  const aiRunId = begun.rows[0]?.aiRunId;
  assert.ok(aiRunId);
  return { aiRunId, claimToken, runId };
}

const completeSql = `select outcome, version_id::text as "versionId"
  from private.complete_autonomous_sourcing_learning_run_v2(
    $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::jsonb, 20000, 3000, 70000::int8, 'calculated')`;

const answer = JSON.stringify({
  lines: [
    {
      basedOnLine: null,
      decisions: [1, 2, 3],
      persona: null,
      text: "Candidates who were rejected as the wrong level keep being rejected.",
    },
  ],
});
const counts = JSON.stringify({
  droppedDismissed: 0,
  droppedDuplicate: 0,
  droppedMixedOutcome: 0,
  droppedOverLimit: 0,
  droppedPersonaMismatch: 0,
  droppedPersonalData: 0,
  droppedProtected: 0,
  droppedUncited: 0,
});

function completeValues(run: Run) {
  return [run.runId, run.claimToken, run.aiRunId, answer, counts];
}

const deadLetterSql = `select outcome from private.dead_letter_autonomous_sourcing_learning_run($1::uuid)`;

/** Holds a door's transaction open, as the given role, and answers its row. */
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

/** Starts a door in an open transaction and answers when it is blocked on a lock. */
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

async function lineIds(owner: Client, versionId: string) {
  const lines = await as<{ id: string }>(
    owner,
    "provena_migrator",
    "select id::text from app.autonomous_sourcing_learning_lines where learnings_version_id=$1::uuid order by ordinal",
    [versionId],
  );
  return lines.rows.map((row) => row.id);
}

/** A Role with a Member's saved learnings and a run begun against them. */
async function seededRun(owner: Client, world: World) {
  const roleId = await createDecidedRole(owner, world);
  const seeded = await edit(owner, world.memberA, roleId, null, 0, [
    { sourceLineId: null, text: "Prefers people who ran a payments team" },
  ]);
  assert.equal(seeded.outcome, "edited");
  assert.ok(seeded.versionId);
  const run = await beginRun(owner, roleId);
  const [lineId] = await lineIds(owner, seeded.versionId);
  assert.ok(lineId);
  return { lineId, roleId, run, seeded: seeded.versionId };
}

async function runState(owner: Client, run: Run) {
  const result = await as<{ run: string; job: string; ai: string }>(
    owner,
    "provena_migrator",
    `select run_row.status || ':' || coalesce(run_row.error_code, '-') as run,
       job_row.status::text || ':' || coalesce(job_row.error_code, '-') as job,
       ai_row.status::text || ':' || coalesce(ai_row.error_code, '-') || ':'
         || coalesce(ai_row.cost_calculation_status, '-') || ':' || coalesce(ai_row.cost_micro_usd::text, '-') as ai
     from app.autonomous_sourcing_learning_runs as run_row
     join app.job_runs as job_row on job_row.id = run_row.job_run_id
     join app.ai_runs as ai_row on ai_row.id = $2::uuid
     where run_row.id = $1::uuid`,
    [run.runId, run.aiRunId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

async function versionCount(owner: Client, roleId: string) {
  return (await state(owner, roleId)).versions;
}

/**
 * The agent's completion holds the pointer first: a Member's save from the version
 * the agent began on waits on it, then answers stale, and the agent's version stands.
 */
async function completionThenEdit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const { lineId, roleId, run, seeded } = await seededRun(owner, world);

  const completed = await holdAs<{ outcome: string; versionId: string }>(
    first,
    "provena_worker",
    completeSql,
    completeValues(run),
  );
  assert.equal(completed.outcome, "completed");
  const agentVersion = completed.versionId;
  assert.ok(agentVersion);

  let contender: Awaited<ReturnType<typeof startBlockedAs<Answer>>>;
  try {
    contender = await startBlockedAs<Answer>(
      owner,
      second,
      "provena_web",
      editSql,
      editValues(
        world.memberB,
        roleId,
        seeded,
        1,
        [
          {
            sourceLineId: lineId,
            text: "Prefers people who ran a payments team",
          },
          { sourceLineId: null, text: "Likes a stretch of consulting" },
        ],
        randomUUID(),
      ),
    );
  } catch (error) {
    await first.query("rollback");
    throw error;
  }
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "stale");
  assert.equal(loser.rows[0]?.versionId, agentVersion);

  const after = await state(owner, roleId);
  assert.deepEqual(
    [after.versions, after.current, after.lock],
    [2, agentVersion, "2"],
  );
  const ended = await runState(owner, run);
  assert.deepEqual(
    [ended.run, ended.job, ended.ai],
    ["completed:-", "succeeded:-", "succeeded:-:calculated:70000"],
  );
  await disableRole(owner, roleId, world.memberA);
}

/**
 * A Member's save holds the pointer first: the agent's completion waits on it and
 * is discarded as superseded. No agent version is written and the paid attempt's
 * cost is kept.
 */
async function editThenCompletion(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const { lineId, roleId, run, seeded } = await seededRun(owner, world);

  const edited = await holdAs<Answer>(
    first,
    "provena_web",
    editSql,
    editValues(
      world.memberB,
      roleId,
      seeded,
      1,
      [
        {
          sourceLineId: lineId,
          text: "Prefers people who ran a payments team",
        },
        { sourceLineId: null, text: "Likes a stretch of consulting" },
      ],
      randomUUID(),
    ),
  );
  assert.equal(edited.outcome, "edited");
  const memberVersion = edited.versionId;
  assert.ok(memberVersion);

  let contender: Awaited<
    ReturnType<
      typeof startBlockedAs<{ outcome: string; versionId: string | null }>
    >
  >;
  try {
    contender = await startBlockedAs(
      owner,
      second,
      "provena_worker",
      completeSql,
      completeValues(run),
    );
  } catch (error) {
    await first.query("rollback");
    throw error;
  }
  await first.query("commit");
  const discarded = await contender.pending;
  await second.query("commit");
  assert.equal(discarded.rows[0]?.outcome, "superseded");
  assert.equal(discarded.rows[0]?.versionId, null);

  const after = await state(owner, roleId);
  assert.deepEqual(
    [after.versions, after.current, after.lock],
    [2, memberVersion, "2"],
  );
  const ended = await runState(owner, run);
  assert.deepEqual(
    [ended.run, ended.job, ended.ai],
    [
      "superseded:-",
      "cancelled:stale_superseded",
      "cancelled:stale_superseded:calculated:70000",
    ],
  );
  await disableRole(owner, roleId, world.memberA);
}

/**
 * Two cron ticks meet on one due Role. The tick that holds the Role's settings row
 * queues the run; the other skips the locked row at once instead of waiting, so
 * the Role has one run, one event and one job run, and no orphan.
 */
async function twoTicks(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const roleId = await createDecidedRole(owner, world);

  const queued = await holdAs<Enqueued>(first, "provena_worker", enqueueSql, [
    randomUUID(),
  ]);
  assert.ok(queued.runId);
  // The first tick's transaction is still open and holds the Role's row; the
  // second answers without waiting and without the Role.
  await second.query("begin");
  await second.query("set local role provena_worker");
  const skipped = await second.query<Enqueued>(enqueueSql, [randomUUID()]);
  await second.query("commit");
  assert.equal(skipped.rows.filter((row) => row.roleId === roleId).length, 0);
  await first.query("commit");

  const after = await as<{
    runs: string;
    events: string;
    jobs: string;
    orphans: string;
  }>(
    owner,
    "provena_migrator",
    `select
       (select pg_catalog.count(*) from app.autonomous_sourcing_learning_runs where role_id=$1::uuid)::text as runs,
       (select pg_catalog.count(*) from app.outbox_events where event_type='provena/autonomous-sourcing-learnings.update.requested.v1'
          and aggregate_id in (select id from app.autonomous_sourcing_learning_runs where role_id=$1::uuid))::text as events,
       (select pg_catalog.count(*) from app.job_runs where job_type='update-autonomous-sourcing-learnings-v1'
          and subject_id in (select id from app.autonomous_sourcing_learning_runs where role_id=$1::uuid))::text as jobs,
       (select pg_catalog.count(*) from app.job_runs as job_row where job_row.job_type='update-autonomous-sourcing-learnings-v1'
          and job_row.subject_type='autonomous_sourcing_learning_run'
          and not exists (select 1 from app.autonomous_sourcing_learning_runs as run_row where run_row.job_run_id=job_row.id))::text as orphans`,
    [roleId],
  );
  assert.deepEqual(
    [
      after.rows[0]?.runs,
      after.rows[0]?.events,
      after.rows[0]?.jobs,
      after.rows[0]?.orphans,
    ],
    ["1", "1", "1", "0"],
  );

  // A tick after the first committed finds the Role with a run in flight.
  const later = await as<Enqueued>(owner, "provena_worker", enqueueSql, [
    randomUUID(),
  ]);
  assert.equal(later.rows.filter((row) => row.roleId === roleId).length, 0);
  await disableRole(owner, roleId, world.memberA);
}

async function lapseLease(owner: Client, run: Run) {
  await script(
    owner,
    "provena_migrator",
    `update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 second'
       where id = (select job_run_id from app.autonomous_sourcing_learning_runs where id = '${run.runId}');`,
  );
}

async function spend(owner: Client, roleId: string) {
  const result = await as<{ spend: string }>(
    owner,
    "provena_migrator",
    "select private.autonomous_sourcing_month_spend_micro_usd($1::uuid)::text as spend",
    [roleId],
  );
  return result.rows[0]?.spend;
}

/**
 * The workflow's last retry gives up while the last claimant is still finishing.
 * Whichever door takes the run's row first decides and the other waits on it, and
 * the run ends once: completed with one charge, or failed with the reserve and no
 * version. A completion that arrives after the lease lapsed is stale.
 */
async function completionAgainstDeadLetter(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // Completion first: the dead letter waits on the run's row and then finds it
  // completed.
  {
    const { roleId, run } = await seededRun(owner, world);
    const completed = await holdAs<{ outcome: string; versionId: string }>(
      first,
      "provena_worker",
      completeSql,
      completeValues(run),
    );
    assert.equal(completed.outcome, "completed");
    let contender: Awaited<
      ReturnType<typeof startBlockedAs<{ outcome: string }>>
    >;
    try {
      contender = await startBlockedAs(
        owner,
        second,
        "provena_worker",
        deadLetterSql,
        [run.runId],
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const repeat = await contender.pending;
    await second.query("commit");
    assert.equal(repeat.rows[0]?.outcome, "replayed");
    const ended = await runState(owner, run);
    assert.deepEqual(
      [ended.run, ended.job, ended.ai],
      ["completed:-", "succeeded:-", "succeeded:-:calculated:70000"],
    );
    assert.equal(await spend(owner, roleId), "70000");
    assert.equal(await versionCount(owner, roleId), 2);
    await disableRole(owner, roleId, world.memberA);
  }

  // Dead letter first, once the lease has lapsed.
  {
    const { roleId, run } = await seededRun(owner, world);
    await lapseLease(owner, run);
    const dead = await holdAs<{ outcome: string }>(
      first,
      "provena_worker",
      deadLetterSql,
      [run.runId],
    );
    assert.equal(dead.outcome, "dead_lettered");
    let contender: Awaited<
      ReturnType<
        typeof startBlockedAs<{ outcome: string; versionId: string | null }>
      >
    >;
    try {
      contender = await startBlockedAs(
        owner,
        second,
        "provena_worker",
        completeSql,
        completeValues(run),
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const late = await contender.pending;
    await second.query("commit");
    // The dead letter closed the AI run as interrupted and left it on the run, so
    // the late completion finds the attempt already settled.
    assert.equal(late.rows[0]?.outcome, "replayed");
    assert.equal(late.rows[0]?.versionId, null);
    const ended = await runState(owner, run);
    assert.deepEqual(
      [ended.run, ended.job],
      [
        "failed:workflow_retries_exhausted",
        "dead_lettered:workflow_retries_exhausted",
      ],
    );
    // The interrupted attempt holds no cost of its own: the run is charged the
    // reserve, once, and the late completion did not charge it again.
    assert.equal(ended.ai, "failed:workflow_interrupted:unknown:-");
    assert.equal(await spend(owner, roleId), "250000");
    assert.equal(await versionCount(owner, roleId), 1);
    await disableRole(owner, roleId, world.memberA);
  }
}

// ---------------------------------------------------------------------------
// PRO-650: Role Brain suggestions
// ---------------------------------------------------------------------------

const sweepSql = `select role_id::text as "roleId", raised_count as "raisedCount",
    evidence_added_count as "evidenceAdded", out_of_date_count as "outOfDate"
  from private.raise_autonomous_sourcing_role_brain_suggestions(100, $1::uuid)`;

type Swept = Readonly<{
  roleId: string;
  raisedCount: number;
  evidenceAdded: number;
  outOfDate: number;
}>;

const resolveSuggestionSql = `select outcome, status, lock_version::text as "lockVersion",
    was_replayed as "wasReplayed"
  from private.resolve_autonomous_sourcing_role_brain_suggestion(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::int8, $7::uuid, $8::uuid)`;

type Resolved = Readonly<{
  outcome: string;
  status: string | null;
  lockVersion: string | null;
  wasReplayed: boolean;
}>;

const visitSql = `select outcome from private.advance_autonomous_sourcing_role($1::uuid, $2::uuid)`;

/** What one sweep answered for one Role: raised, evidence added and out of date, or none. */
function sweptFor(rows: readonly Swept[], roleId: string): string {
  const mine = rows.filter((row) => row.roleId === roleId);
  assert.ok(mine.length <= 1);
  const row = mine[0];
  return row === undefined
    ? "none"
    : `${row.raisedCount}:${row.evidenceAdded}:${row.outOfDate}`;
}

async function sweep(owner: Client): Promise<readonly Swept[]> {
  const result = await as<Swept>(owner, "provena_worker", sweepSql, [
    randomUUID(),
  ]);
  return result.rows;
}

/**
 * Sweeps until nothing is due, so every Role the lane has made so far has been looked
 * at and the next Role made is the only one that is.
 */
async function drainSweeps(owner: Client) {
  for (let round = 0; round < 50; round += 1) {
    if ((await sweep(owner)).length === 0) return;
  }
  throw new Error("The sweep never ran out of Roles.");
}

/** A person the judge turned away, drawn into the sample, and a Member's approval of them. */
async function addSampledApproval(
  owner: Client,
  world: World,
  role: Readonly<{ approved: string; cycleId: string; roleId: string }>,
  label: string,
) {
  const member = world.memberA;
  const person = randomUUID();
  const snapshot = randomUUID();
  const result = randomUUID();
  const batch = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.people(id,full_name) values('${person}','Synthetic Sample ${label}');
     insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
       values('${snapshot}','${person}',5,'Synthetic Sample ${label}',
         '{"schemaVersion":5,"profileText":"Led card payment systems."}'::jsonb,'lane-${snapshot}',pg_catalog.now());
     insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status)
       select '${result}',search_row.role_id,'${person}','${snapshot}',search_row.cycle_id,search_row.id,search_row.target_company_id,'awaiting_judgement'
       from app.autonomous_sourcing_searches as search_row where search_row.cycle_id='${role.cycleId}';
     insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
       select '${batch}','${role.roleId}','${role.cycleId}',coalesce(max(batch_row.batch_index),-1)+1,'persisted',array['${result}']::uuid[],1,pg_catalog.now()
       from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id='${role.cycleId}';
     insert into app.autonomous_sourcing_judgements(role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit)
       select '${role.roleId}','${result}','${role.cycleId}','${batch}',1,'judged','no','no',
         '[{"stableKey":"must_have:1","modelReading":"not_met","reading":"not_met","evidence":"Led card payment systems."},{"stableKey":"must_have:2","modelReading":"cant_tell","reading":"cant_tell","evidence":null}]'::jsonb,
         '[]'::jsonb,'The profile shows no payment systems work.',
         (select prompt_row.id from app.ai_prompt_versions as prompt_row where prompt_row.capability='autonomous_sourcing_judgement'),
         '${role.approved}','${snapshot}',1,'unknown';
     update app.autonomous_sourcing_cycles set judgement_prompt_version_id=(select prompt_row.id from app.ai_prompt_versions as prompt_row where prompt_row.capability='autonomous_sourcing_judgement' and prompt_row.version_number=1) where id='${role.cycleId}' and judgement_prompt_version_id is null;
     update app.autonomous_sourcing_results set status='hidden', reject_sample=true where id='${result}';`,
  );
  const approved = await as<{ outcome: string }>(
    owner,
    "provena_web",
    `select outcome from private.approve_autonomous_sourcing_result(
       $1::uuid,$2::uuid,$3::uuid,$4::uuid,null::uuid,array[]::text[],null,4200,$5::uuid,$6::uuid)`,
    [member.id, member.auth, role.roleId, result, randomUUID(), randomUUID()],
  );
  assert.equal(approved.rows[0]?.outcome, "approved");
}

/** A Role with `count` sampled approvals the sweep has not yet read. */
async function createSampledRole(owner: Client, world: World, count: number) {
  const role = await createCycleRole(owner, world);
  for (let index = 0; index < count; index += 1) {
    await addSampledApproval(owner, world, role, `${index}`);
  }
  return role;
}

/** A Role with an open suggestion for its first must-have, raised by the sweep. */
async function createSuggestedRole(owner: Client, world: World) {
  const role = await createSampledRole(owner, world, 5);
  let raised = "none";
  for (let round = 0; round < 50 && raised === "none"; round += 1) {
    const rows = await sweep(owner);
    raised = sweptFor(rows, role.roleId);
    if (rows.length === 0) break;
  }
  assert.equal(raised, "1:0:0");
  const found = await as<{ id: string }>(
    owner,
    "provena_migrator",
    `select id::text from app.autonomous_sourcing_role_brain_suggestions
      where role_id=$1::uuid and status='open'`,
    [role.roleId],
  );
  assert.equal(found.rows.length, 1);
  const suggestionId = found.rows[0]?.id;
  assert.ok(suggestionId);
  return { ...role, suggestionId };
}

/** A newer Role Brain version is approved, as an edit and an approval would leave it. */
async function approveNewBrainVersion(
  owner: Client,
  world: World,
  roleId: string,
) {
  const version = randomUUID();
  await script(
    owner,
    "provena_migrator",
    `insert into app.role_brain_versions(id,role_brain_id,version_number,parent_version_id,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       select '${version}',brain_row.id,2,brain_row.current_version_id,'human_edit',1,'lane-${version}','{}'::jsonb,'${world.memberA.id}','{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb
       from app.role_brains as brain_row where brain_row.role_id='${roleId}';
     update app.role_brains set current_version_id='${version}', latest_approved_version_id='${version}'
       where role_id='${roleId}';`,
  );
}

type SuggestionState = Readonly<{
  rows: readonly string[];
  audits: Readonly<Record<string, number>>;
  records: number;
}>;

async function suggestionState(
  owner: Client,
  roleId: string,
): Promise<SuggestionState> {
  const rows = await as<{ row: string }>(
    owner,
    "provena_migrator",
    `select suggestion_row.kind||'/'||suggestion_row.subject_key||'/'||suggestion_row.status||'/'||suggestion_row.lock_version::text||'/'
         ||(select pg_catalog.count(*) from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
             where evidence_row.suggestion_id=suggestion_row.id)::text as row
       from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
      where suggestion_row.role_id=$1::uuid
      order by suggestion_row.kind, suggestion_row.subject_key, suggestion_row.status`,
    [roleId],
  );
  const audits = await as<{ action: string; actor: string; n: string }>(
    owner,
    "provena_migrator",
    `select action, actor_kind::text as actor, pg_catalog.count(*)::text as n
       from app.audit_events
      where action like 'autonomous_sourcing.role_brain_suggestion_%'
        and after_json->>'roleId'=$1::text
      group by action, actor_kind order by action, actor_kind`,
    [roleId],
  );
  const records = await as<{ n: string }>(
    owner,
    "provena_migrator",
    `select pg_catalog.count(*)::text as n from app.idempotency_records
      where scope like 'autonomous_sourcing.role_brain_suggestion:%'
        and resource_id in (select id from app.autonomous_sourcing_role_brain_suggestions where role_id=$1::uuid)`,
    [roleId],
  );
  return {
    audits: Object.fromEntries(
      audits.rows.map((row) => [
        `${row.action.replace("autonomous_sourcing.role_brain_suggestion_", "")}:${row.actor}`,
        Number(row.n),
      ]),
    ),
    records: Number(records.rows[0]?.n ?? 0),
    rows: rows.rows.map((row) => row.row),
  };
}

function resolveValues(
  world: World,
  roleId: string,
  suggestionId: string,
  resolution: "dismissed" | "done",
  lock: number,
  key: string = randomUUID(),
) {
  return [
    world.memberA.id,
    world.memberA.auth,
    roleId,
    suggestionId,
    resolution,
    lock,
    key,
    randomUUID(),
  ];
}

/** A sweep held open in its own transaction, answering every Role it looked at. */
async function holdSweep(connection: Client): Promise<readonly Swept[]> {
  await connection.query("begin");
  await connection.query("set local role provena_worker");
  const held = await connection.query<Swept>(sweepSql, [randomUUID()]);
  return held.rows;
}

async function resolveAgainstSweep(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // The Member's resolution holds the suggestion first. The approved Role Brain has
  // moved on, so the door closes it as out of date. The sweep meets the same row and
  // skips it, without waiting, and leaves the Role to be looked at again.
  {
    const { roleId, suggestionId } = await createSuggestedRole(owner, world);
    await approveNewBrainVersion(owner, world, roleId);
    const held = await holdAs<Resolved>(
      first,
      "provena_web",
      resolveSuggestionSql,
      resolveValues(world, roleId, suggestionId, "done", 0),
    );
    assert.deepEqual(
      [held.outcome, held.status, held.lockVersion],
      ["out_of_date", "out_of_date", "1"],
    );
    const meanwhile = await as<Swept>(second, "provena_worker", sweepSql, [
      randomUUID(),
    ]);
    assert.equal(sweptFor(meanwhile.rows, roleId), "0:0:0");
    await first.query("commit");
    const closed = await suggestionState(owner, roleId);
    assert.deepEqual(closed.rows, [
      "approved_missing_must_have/must_have:1/out_of_date/1/5",
    ]);
    assert.deepEqual(closed.audits, {
      "raised:system": 1,
      "out_of_date:member": 1,
    });
    // The Role is still due, because the sweep had to skip its suggestion; the next
    // sweep finds nothing left to close and writes no second audit row.
    assert.equal(sweptFor(await sweep(owner), roleId), "0:0:0");
    assert.deepEqual((await suggestionState(owner, roleId)).audits, {
      "raised:system": 1,
      "out_of_date:member": 1,
    });
    assert.equal(sweptFor(await sweep(owner), roleId), "none");
    await disableRole(owner, roleId, world.memberA);
  }

  // The sweep holds the suggestion first and closes it as out of date. The Member's
  // resolution waits on the row, then finds it closed.
  {
    const { roleId, suggestionId } = await createSuggestedRole(owner, world);
    await approveNewBrainVersion(owner, world, roleId);
    const held = await holdSweep(first);
    assert.equal(sweptFor(held, roleId), "0:0:1");
    let contender: Awaited<ReturnType<typeof startBlockedAs<Resolved>>>;
    try {
      contender = await startBlockedAs<Resolved>(
        owner,
        second,
        "provena_web",
        resolveSuggestionSql,
        resolveValues(world, roleId, suggestionId, "done", 0),
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const late = await contender.pending;
    await second.query("commit");
    assert.deepEqual(
      [late.rows[0]?.outcome, late.rows[0]?.status, late.rows[0]?.lockVersion],
      ["already_resolved", "out_of_date", "1"],
    );
    const closed = await suggestionState(owner, roleId);
    assert.deepEqual(closed.rows, [
      "approved_missing_must_have/must_have:1/out_of_date/1/5",
    ]);
    assert.deepEqual(closed.audits, {
      "raised:system": 1,
      "out_of_date:system": 1,
    });
    assert.equal(closed.records, 0);
    await disableRole(owner, roleId, world.memberA);
  }

  // The sweep holds the suggestion first and adds a sixth decision to it. The Member's
  // dismissal waits on the row and then closes it with all six.
  {
    const role = await createSuggestedRole(owner, world);
    await addSampledApproval(owner, world, role, "sixth");
    const held = await holdSweep(first);
    assert.equal(sweptFor(held, role.roleId), "0:1:0");
    let contender: Awaited<ReturnType<typeof startBlockedAs<Resolved>>>;
    try {
      contender = await startBlockedAs<Resolved>(
        owner,
        second,
        "provena_web",
        resolveSuggestionSql,
        resolveValues(world, role.roleId, role.suggestionId, "dismissed", 0),
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const late = await contender.pending;
    await second.query("commit");
    assert.deepEqual(
      [late.rows[0]?.outcome, late.rows[0]?.status, late.rows[0]?.lockVersion],
      ["resolved", "dismissed", "1"],
    );
    const closed = await suggestionState(owner, role.roleId);
    assert.deepEqual(closed.rows, [
      "approved_missing_must_have/must_have:1/dismissed/1/6",
    ]);
    assert.deepEqual(closed.audits, {
      "raised:system": 1,
      "resolved:member": 1,
    });
    await disableRole(owner, role.roleId, world.memberA);
  }

  // The Member's dismissal holds the suggestion first while the sweep has a sixth
  // decision to add: the sweep skips it, adds nothing and leaves the Role due.
  {
    const role = await createSuggestedRole(owner, world);
    await addSampledApproval(owner, world, role, "sixth");
    const held = await holdAs<Resolved>(
      first,
      "provena_web",
      resolveSuggestionSql,
      resolveValues(world, role.roleId, role.suggestionId, "dismissed", 0),
    );
    assert.equal(held.outcome, "resolved");
    const meanwhile = await as<Swept>(second, "provena_worker", sweepSql, [
      randomUUID(),
    ]);
    assert.equal(sweptFor(meanwhile.rows, role.roleId), "0:0:0");
    await first.query("commit");
    assert.deepEqual((await suggestionState(owner, role.roleId)).rows, [
      "approved_missing_must_have/must_have:1/dismissed/1/5",
    ]);
    // The sixth decision stays uncited, so it counts toward a later suggestion.
    assert.equal(sweptFor(await sweep(owner), role.roleId), "0:0:0");
    await disableRole(owner, role.roleId, world.memberA);
  }
}

async function twoResolves(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // Two Members close the same suggestion differently: the second waits for the first
  // and finds it closed, with what the first made it.
  {
    const { roleId, suggestionId } = await createSuggestedRole(owner, world);
    const winner = await holdAs<Resolved>(
      first,
      "provena_web",
      resolveSuggestionSql,
      resolveValues(world, roleId, suggestionId, "dismissed", 0),
    );
    assert.deepEqual(
      [winner.outcome, winner.status, winner.lockVersion],
      ["resolved", "dismissed", "1"],
    );
    let contender: Awaited<ReturnType<typeof startBlockedAs<Resolved>>>;
    try {
      contender = await startBlockedAs<Resolved>(
        owner,
        second,
        "provena_web",
        resolveSuggestionSql,
        resolveValues(world, roleId, suggestionId, "done", 0),
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const loser = await contender.pending;
    await second.query("commit");
    assert.deepEqual(
      [
        loser.rows[0]?.outcome,
        loser.rows[0]?.status,
        loser.rows[0]?.lockVersion,
        loser.rows[0]?.wasReplayed,
      ],
      ["already_resolved", "dismissed", "1", false],
    );
    const after = await suggestionState(owner, roleId);
    assert.deepEqual(after.rows, [
      "approved_missing_must_have/must_have:1/dismissed/1/5",
    ]);
    assert.deepEqual(after.audits, {
      "raised:system": 1,
      "resolved:member": 1,
    });
    assert.equal(after.records, 1);
    await disableRole(owner, roleId, world.memberA);
  }

  // The same request sent twice: the second waits and replays the first's answer.
  {
    const { roleId, suggestionId } = await createSuggestedRole(owner, world);
    const key = randomUUID();
    const winner = await holdAs<Resolved>(
      first,
      "provena_web",
      resolveSuggestionSql,
      resolveValues(world, roleId, suggestionId, "done", 0, key),
    );
    assert.equal(winner.outcome, "resolved");
    let contender: Awaited<ReturnType<typeof startBlockedAs<Resolved>>>;
    try {
      contender = await startBlockedAs<Resolved>(
        owner,
        second,
        "provena_web",
        resolveSuggestionSql,
        resolveValues(world, roleId, suggestionId, "done", 0, key),
      );
    } catch (error) {
      await first.query("rollback");
      throw error;
    }
    await first.query("commit");
    const repeat = await contender.pending;
    await second.query("commit");
    assert.deepEqual(
      [
        repeat.rows[0]?.outcome,
        repeat.rows[0]?.status,
        repeat.rows[0]?.lockVersion,
        repeat.rows[0]?.wasReplayed,
      ],
      ["replayed", "done", "1", true],
    );
    const after = await suggestionState(owner, roleId);
    assert.deepEqual(after.rows, [
      "approved_missing_must_have/must_have:1/done/1/5",
    ]);
    assert.deepEqual(after.audits, {
      "raised:system": 1,
      "resolved:member": 1,
    });
    assert.equal(after.records, 1);
    await disableRole(owner, roleId, world.memberA);
  }
}

async function twoSweeps(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  // Every Role looked at so far is settled, so the Role made next is the only one due.
  await drainSweeps(owner);
  const role = await createSampledRole(owner, world, 5);
  const held = await holdSweep(first);
  assert.equal(sweptFor(held, role.roleId), "1:0:0");
  // The second sweep meets the first's locks on the Role and goes past it without
  // waiting for them, and so raises nothing for it.
  const meanwhile = await as<Swept>(second, "provena_worker", sweepSql, [
    randomUUID(),
  ]);
  assert.equal(sweptFor(meanwhile.rows, role.roleId), "none");
  await first.query("commit");
  const after = await suggestionState(owner, role.roleId);
  assert.deepEqual(after.rows, [
    "approved_missing_must_have/must_have:1/open/0/5",
  ]);
  assert.deepEqual(after.audits, { "raised:system": 1 });
  // Nothing is due any more, so a third sweep neither adds nor repeats anything.
  assert.equal(sweptFor(await sweep(owner), role.roleId), "none");
  const settled = await suggestionState(owner, role.roleId);
  assert.deepEqual(settled.rows, after.rows);
  assert.deepEqual(settled.audits, after.audits);
  await disableRole(owner, role.roleId, world.memberA);
}

async function sweepAgainstVisit(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const role = await createSuggestedRole(owner, world);

  // The cron's visit holds the Role's locks first. The sweep does not wait for them,
  // so the visit is not held up by it, and the Role is looked at once the visit ends.
  await addSampledApproval(owner, world, role, "after-visit");
  const visited = await holdAs<{ outcome: string }>(
    first,
    "provena_worker",
    visitSql,
    [role.roleId, randomUUID()],
  );
  assert.equal(visited.outcome, "waiting");
  const meanwhile = await as<Swept>(second, "provena_worker", sweepSql, [
    randomUUID(),
  ]);
  assert.equal(sweptFor(meanwhile.rows, role.roleId), "none");
  await first.query("commit");
  assert.equal(sweptFor(await sweep(owner), role.roleId), "0:1:0");

  // The sweep holds the Role's locks first. The visit does not wait for them either:
  // it answers busy and the next tick visits the Role again.
  await addSampledApproval(owner, world, role, "after-sweep");
  const held = await holdSweep(first);
  assert.equal(sweptFor(held, role.roleId), "0:1:0");
  const busy = await as<{ outcome: string }>(
    second,
    "provena_worker",
    visitSql,
    [role.roleId, randomUUID()],
  );
  assert.equal(busy.rows[0]?.outcome, "busy");
  await first.query("commit");
  const after = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    visitSql,
    [role.roleId, randomUUID()],
  );
  assert.equal(after.rows[0]?.outcome, "waiting");
  assert.deepEqual((await suggestionState(owner, role.roleId)).rows, [
    "approved_missing_must_have/must_have:1/open/0/7",
  ]);
  await disableRole(owner, role.roleId, world.memberA);
}

async function main() {
  if (
    !parseAutonomousSourcingLearningsConcurrencyArguments(process.argv.slice(2))
  )
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    // The activation migration left the learning prompt active. The scenarios below start from
    // the lifecycle their story proves, and the row goes back as migrated in the cleanup.
    await setLearningPrompt(owner, "inactive");
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    await sameVersion(owner, first, second, world);
    await firstSaves(owner, first, second, world);
    await sameSaveTwice(owner, first, second, world);
    await ensureCompanyBrain(owner, world);
    await setLearningPrompt(owner, "active");
    try {
      await completionThenEdit(owner, first, second, world);
      await editThenCompletion(owner, first, second, world);
      await twoTicks(owner, first, second, world);
      await completionAgainstDeadLetter(owner, first, second, world);
    } finally {
      await setLearningPrompt(owner, "inactive");
    }
    // The Role Brain suggestions read decisions and judgements and no prompt, so
    // they are proven with the learning prompt off.
    await resolveAgainstSweep(owner, first, second, world);
    await twoResolves(owner, first, second, world);
    await twoSweeps(owner, first, second, world);
    await sweepAgainstVisit(owner, first, second, world);
    console.log("Autonomous sourcing learnings concurrency passed.");
  } finally {
    await setLearningPrompt(owner, "migrated").catch(() => undefined);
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
    console.error("Autonomous sourcing learnings concurrency failed.");
    process.exitCode = 1;
  });
}
