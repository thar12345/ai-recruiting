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
 * and then replays the first answer. Every block is proven with pg_blocking_pids,
 * never with a sleep.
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

type Role = "provena_migrator" | "provena_web";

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
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    await sameVersion(owner, first, second, world);
    await firstSaves(owner, first, second, world);
    await sameSaveTwice(owner, first, second, world);
    console.log("Autonomous sourcing learnings concurrency passed.");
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
    console.error("Autonomous sourcing learnings concurrency failed.");
    process.exitCode = 1;
  });
}
