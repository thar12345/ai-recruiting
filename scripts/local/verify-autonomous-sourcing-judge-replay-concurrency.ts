import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how the judge replay's writes meet. A dry run runs in a read only
 * transaction and writes nothing. The same request sent twice waits on the idempotency record and then
 * replays the first answer, with one replay and one event. Two different requests meet on the one
 * active replay: the second waits on the unique active key and then answers replay_active, with
 * nothing of it left behind. Two claims meet on the replay's row and the second answers busy. After a
 * lease lapses, a settle and a dead letter meet in both orders and leave one terminal state and one
 * charge. Every block is proven with pg_blocking_pids, never with a sleep. The replays the lane makes
 * run only against fixtures of its own, never replace or activate a prompt row (the active judge
 * prompt is replayed), call no provider and are all ended before the lane returns.
 */

export function parseAutonomousSourcingJudgeReplayConcurrencyArguments(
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
    application_name: `provena_judge_replay_${name}`,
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

type Role = "provena_migrator" | "provena_release_operator" | "provena_worker";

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

const judgePromptId = "a7000000-0000-4000-8000-000000000001";
const policyVersionId = "a5000000-0000-4000-8000-000000000001";

type World = Readonly<{
  auth: string;
  member: string;
  results: readonly string[];
  role: string;
}>;

/**
 * A Company that allowed training use, a Role with an approved Role Brain and two results the engine
 * judged and a Member decided, built as the table owner. Everything carries random identifiers.
 */
async function createWorld(owner: Client): Promise<World> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const role = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  const cycle = randomUUID();
  const job = randomUUID();
  const target = randomUUID();
  const persona = randomUUID();
  const search = randomUUID();
  const results = [randomUUID(), randomUUID()] as const;
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
      [member, auth, `judge-replay-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic replay company',$2,'UTC',$3::uuid)",
      [company, `judge-replay-${company}`, member],
    );
    await owner.query(
      `insert into app.company_data_use_policies(company_id,training_use,basis_code,effective_from,recorded_by_member_id,recorded_at)
       values($1::uuid,'allowed','onboarding_clause',pg_catalog.now() - interval '30 days',$2::uuid,pg_catalog.now() - interval '30 days')`,
      [company, member],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values($1::uuid,$2::uuid,'Synthetic replay role','active','UTC',pg_catalog.now(),$3::uuid)`,
      [role, company, member],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [brain, role],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid)`,
      [version, brain, `replay-lane-${version}`, member],
    );
    await owner.query(
      `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
       values($1::uuid,'must_have:1','must_have','Runs payment systems',0,'human_authored',$2::uuid),
         ($1::uuid,'must_have:2','must_have','Has led engineers',1,'human_authored',$2::uuid)`,
      [version, member],
    );
    await owner.query(
      `update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid`,
      [version, brain],
    );
    await owner.query(
      `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,completed_at)
       values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'succeeded',1,$3,'{}'::jsonb,$4::uuid,pg_catalog.now() - interval '10 days')`,
      [job, cycle, `replay-lane-${cycle}`, randomUUID()],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,role_brain_version_id,job_run_id,judgement_prompt_version_id,queued_count,judged_count,created_at,started_at,completed_at)
       values($1::uuid,$2::uuid,1,'completed','manual',$3::uuid,$4::uuid,$5::uuid,$6::uuid,2,2,pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days')`,
      [cycle, role, policyVersionId, version, job, judgePromptId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,provider_company_id,name,domain,source_group,status,rank,source_text,source_key,mentioned_in_role_brain_version_id)
       values($1::uuid,$2::uuid,'exa',$3,'Synthetic Target',$4,'mentioned','queued',1,'Synthetic Target',repeat('b',64),$5::uuid)`,
      [target, role, `exa-${target}`, `${target}.example.test`, version],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
         jsonb_build_object('schemaVersion',1,'company',jsonb_build_object('targetCompanyId',$3::text,'providerCompanyId',$4::text),
           'employment','current','titles',jsonb_build_array('Staff Engineer'),'locations',jsonb_build_array('London'),
           'experienceYears',jsonb_build_object('min',5,'max',12),'minTenureMonths',12,'education',null,
           'sourceGroup','mentioned','rationale','Senior engineers.'),
         'Senior engineers.',$5::uuid,$6::uuid)`,
      [persona, role, target, `exa-${target}`, member, version],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
      [search, role, cycle, target, persona],
    );
    for (const [index, result] of results.entries()) {
      const person = randomUUID();
      const snapshot = randomUUID();
      const batch = randomUUID();
      const judgement = randomUUID();
      const decision = randomUUID();
      await owner.query(
        "insert into app.people(id,full_name) values($1::uuid,$2)",
        [person, `Synthetic Person ${String(index)}`],
      );
      await owner.query(
        `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
         values($1::uuid,$2::uuid,5,$3,jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),$4,pg_catalog.now() - interval '10 days')`,
        [
          snapshot,
          person,
          `Synthetic Person ${String(index)}`,
          `lane-${snapshot}`,
        ],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status,created_at,updated_at)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'queued',pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days')`,
        [result, role, person, snapshot, cycle, search, target],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
         values($1::uuid,$2::uuid,$3::uuid,$4,'persisted',array[$5::uuid],1,pg_catalog.now() - interval '10 days')`,
        [batch, role, cycle, index, result],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,created_at)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,'judged','strong','strong',
           jsonb_build_array(
             jsonb_build_object('stableKey','must_have:1','modelReading','met','reading','met','evidence','Led card payment systems.'),
             jsonb_build_object('stableKey','must_have:2','modelReading','met','reading','met','evidence','Led card payment systems.')),
           '[]'::jsonb,'Synthetic reason.',$6::uuid,$7::uuid,$8::uuid,1,pg_catalog.now() - interval '10 days')`,
        [
          judgement,
          role,
          result,
          cycle,
          batch,
          judgePromptId,
          version,
          snapshot,
        ],
      );
      const opened = await owner.query<{ candidacy_id: string }>(
        `select opened.candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'replay-lane',null,pg_catalog.now() - interval '5 days',null,null) as opened`,
        [role, person],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_review_decisions(id,role_id,result_id,person_id,cycle_id,decision,quick_picks,note,judge_verdict,reject_sample,candidacy_id,decided_by_member_id,decided_at,judgement_id)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'approved',array['great_fit'],'Synthetic note','strong',false,$6::uuid,$7::uuid,pg_catalog.now() - interval '5 days',$8::uuid)`,
        [
          decision,
          role,
          result,
          person,
          cycle,
          opened.rows[0]?.candidacy_id,
          member,
          judgement,
        ],
      );
      await owner.query(
        "update app.autonomous_sourcing_results set status='approved' where id=$1::uuid",
        [result],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { auth, member, results, role };
}

const requestSql = `select outcome, replay_id as "replayId", was_replayed as "wasReplayed",
    selected_count as "selectedCount"
  from private.request_autonomous_sourcing_judge_replay(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::uuid, $8::uuid, $9::boolean)`;

type Requested = Readonly<{
  outcome: string;
  replayId: string | null;
  selectedCount: number | null;
  wasReplayed: boolean;
}>;

function requestValues(
  world: World,
  key: string,
  maxDecisions: number,
  dryRun: boolean,
) {
  return [
    world.member,
    world.auth,
    judgePromptId,
    world.role,
    maxDecisions,
    2_000_000,
    key,
    randomUUID(),
    dryRun,
  ];
}

async function count(owner: Client, sql: string): Promise<number> {
  const result = await as<{ n: string }>(owner, "provena_migrator", sql);
  return Number(result.rows[0]?.n);
}

const replayCount =
  "select count(*)::text as n from app.autonomous_sourcing_judge_replays";
const eventCount =
  "select count(*)::text as n from app.outbox_events where event_type = 'provena/autonomous-sourcing-judge-replay.requested.v1'";
const activeCount =
  "select count(*)::text as n from app.autonomous_sourcing_judge_replays where status in ('queued','judging')";

/** Ends a replay the lane made, so the next scenario may ask for one: claim it and finalize it. */
async function endReplay(owner: Client, replayId: string) {
  const claimed = await as<{ outcome: string; token: string | null }>(
    owner,
    "provena_worker",
    `select outcome, claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)`,
    [replayId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const finalized = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.finalize_autonomous_sourcing_judge_replay($1::uuid, $2::uuid, null)",
    [replayId, claimed.rows[0]?.token],
  );
  assert.equal(finalized.rows[0]?.outcome, "finalized");
}

/** A new replay for the world, claimed, with its first batch begun: its AI run is open. */
async function startedReplay(owner: Client, world: World) {
  const asked = await as<Requested>(
    owner,
    "provena_release_operator",
    requestSql,
    requestValues(world, randomUUID(), 100, false),
  );
  assert.equal(asked.rows[0]?.outcome, "requested");
  const replayId = asked.rows[0]?.replayId as string;
  const claimed = await as<{
    outcome: string;
    token: string;
    pending: readonly { batchId: string }[];
  }>(
    owner,
    "provena_worker",
    `select outcome, claim_token as token, pending_json as pending
     from private.claim_autonomous_sourcing_judge_replay($1::uuid)`,
    [replayId],
  );
  const claim = claimed.rows[0];
  assert.equal(claim?.outcome, "claimed");
  assert.equal(claim?.pending.length, 1);
  const begun = await as<{
    outcome: string;
    batchToken: string;
    runId: string;
    rows: readonly { resultId: string }[];
  }>(
    owner,
    "provena_worker",
    `select outcome, batch_claim_token as "batchToken", ai_run_id as "runId", rows_json as rows
     from private.begin_autonomous_sourcing_judge_replay_batch($1::uuid, $2::uuid, $3::uuid)`,
    [replayId, claim?.token, claim?.pending[0]?.batchId],
  );
  const attempt = begun.rows[0];
  assert.equal(attempt?.outcome, "admitted");
  return {
    batchId: claim?.pending[0]?.batchId as string,
    batchToken: attempt?.batchToken as string,
    claimToken: claim?.token as string,
    replayId,
    rows: attempt?.rows.map((row) => row.resultId) ?? [],
    runId: attempt?.runId as string,
  };
}

function settleRows(resultIds: readonly string[]) {
  return JSON.stringify(
    resultIds.map((resultId) => ({
      antiPatternKeys: [],
      invalidReason: null,
      modelVerdict: "strong",
      readings: [
        { reading: "met", stableKey: "must_have:1" },
        { reading: "met", stableKey: "must_have:2" },
      ],
      resultId,
      status: "judged",
      verdict: "strong",
    })),
  );
}

const settleSql = `select outcome from private.settle_autonomous_sourcing_judge_replay_batch(
  $1::uuid, $2::uuid, $3::uuid, 'answered', $4::jsonb, null, 9000, 1500, 40000, 'calculated')`;
const deadLetterSql =
  "select outcome from private.dead_letter_autonomous_sourcing_judge_replay($1::uuid)";

async function lapse(owner: Client, replayId: string) {
  await as(
    owner,
    "provena_migrator",
    `update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
     where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = $1::uuid)`,
    [replayId],
  );
}

async function replayState(owner: Client, replayId: string) {
  const state = await as<{ state: string }>(
    owner,
    "provena_migrator",
    `select replay_row.status || ':' || coalesce(replay_row.error_code, '-') || ':' || replay_row.cost_micro_usd::text
       || ':' || job_row.status::text
     as state
     from app.autonomous_sourcing_judge_replays as replay_row
     join app.job_runs as job_row on job_row.id = replay_row.job_run_id
     where replay_row.id = $1::uuid`,
    [replayId],
  );
  return state.rows[0]?.state;
}

async function main() {
  if (
    !parseAutonomousSourcingJudgeReplayConcurrencyArguments(
      process.argv.slice(2),
    )
  ) {
    throw new Error("Refusing without the disposable local confirmation.");
  }
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  await Promise.all([owner.connect(), first.connect(), second.connect()]);
  try {
    await owner.query(
      "grant provena_release_operator, provena_worker to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    const [baselineReplays, baselineEvents] = [
      await count(owner, replayCount),
      await count(owner, eventCount),
    ];
    assert.equal(
      await count(owner, activeCount),
      0,
      "no replay is active before the lane",
    );

    // A dry run is a read only transaction and writes nothing.
    await first.query("begin read only");
    await first.query("set local role provena_release_operator");
    const dry = await first.query<Requested>(
      requestSql,
      requestValues(world, randomUUID(), 100, true),
    );
    await first.query("rollback");
    assert.equal(dry.rows[0]?.outcome, "estimated");
    assert.equal(dry.rows[0]?.selectedCount, 2);
    assert.equal(await count(owner, replayCount), baselineReplays);
    assert.equal(await count(owner, eventCount), baselineEvents);

    // The same request, sent twice, meets on the idempotency record.
    const key = randomUUID();
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const winner = await first.query<Requested>(
      requestSql,
      requestValues(world, key, 100, false),
    );
    assert.equal(winner.rows[0]?.outcome, "requested");
    const replayId = winner.rows[0]?.replayId as string;
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const secondPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const duplicate = second.query<Requested>(requestSql, [
      world.member,
      world.auth,
      judgePromptId,
      world.role,
      100,
      2_000_000,
      key,
      randomUUID(),
      false,
    ]);
    await blocked(owner, secondPid.rows[0]?.pid as number);
    await first.query("commit");
    const replayed = await duplicate;
    await second.query("commit");
    assert.equal(replayed.rows[0]?.outcome, "replayed");
    assert.equal(replayed.rows[0]?.replayId, replayId);
    assert.equal(replayed.rows[0]?.wasReplayed, true);
    assert.equal(await count(owner, replayCount), baselineReplays + 1);
    assert.equal(await count(owner, eventCount), baselineEvents + 1);
    await endReplay(owner, replayId);

    // Two different requests meet on the one active replay.
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const firstAsk = await first.query<Requested>(
      requestSql,
      requestValues(world, randomUUID(), 10, false),
    );
    assert.equal(firstAsk.rows[0]?.outcome, "requested");
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const racerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const loserKey = randomUUID();
    const loser = second.query<Requested>(
      requestSql,
      requestValues(world, loserKey, 20, false),
    );
    await blocked(owner, racerPid.rows[0]?.pid as number);
    await first.query("commit");
    const refused = await loser;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "replay_active");
    assert.equal(await count(owner, activeCount), 1);
    assert.equal(await count(owner, replayCount), baselineReplays + 2);
    assert.equal(await count(owner, eventCount), baselineEvents + 2);
    const recorded = await as<{ state: string }>(
      owner,
      "provena_migrator",
      `select status || ':' || (response_json ->> 'outcome') as state from app.idempotency_records
       where scope = 'autonomous_sourcing.judge_replay' and idempotency_key = $1`,
      [loserKey],
    );
    assert.equal(recorded.rows[0]?.state, "failed:replay_active");
    await endReplay(owner, firstAsk.rows[0]?.replayId as string);

    // Two claims meet on the replay's row.
    const claimedReplay = await as<Requested>(
      owner,
      "provena_release_operator",
      requestSql,
      requestValues(world, randomUUID(), 100, false),
    );
    const claimTarget = claimedReplay.rows[0]?.replayId as string;
    const claimSql =
      "select outcome, claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)";
    await first.query("begin");
    await first.query("set local role provena_worker");
    const claim = await first.query<{ outcome: string; token: string | null }>(
      claimSql,
      [claimTarget],
    );
    assert.equal(claim.rows[0]?.outcome, "claimed");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const claimerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const contender = second.query<{ outcome: string }>(claimSql, [
      claimTarget,
    ]);
    await blocked(owner, claimerPid.rows[0]?.pid as number);
    await first.query("commit");
    const busy = await contender;
    await second.query("commit");
    assert.equal(busy.rows[0]?.outcome, "busy");
    const holder = await as<{ held: boolean }>(
      owner,
      "provena_migrator",
      `select job_row.claim_token = $2::uuid as held from app.autonomous_sourcing_judge_replays as replay_row
       join app.job_runs as job_row on job_row.id = replay_row.job_run_id where replay_row.id = $1::uuid`,
      [claimTarget, claim.rows[0]?.token],
    );
    assert.equal(holder.rows[0]?.held, true, "the first claim holds the job");
    await lapse(owner, claimTarget);
    assert.equal(
      (
        await as<{ outcome: string }>(owner, "provena_worker", deadLetterSql, [
          claimTarget,
        ])
      ).rows[0]?.outcome,
      "dead_lettered",
    );

    // A settle that gets the replay first, then the dead letter after the lease lapsed: one charge.
    const settleFirst = await startedReplay(owner, world);
    await lapse(owner, settleFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const settled = await first.query<{ outcome: string }>(settleSql, [
      settleFirst.batchId,
      settleFirst.batchToken,
      settleFirst.runId,
      settleRows(settleFirst.rows),
    ]);
    assert.equal(settled.rows[0]?.outcome, "settled");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateDeadLetterPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateDeadLetter = second.query<{ outcome: string }>(deadLetterSql, [
      settleFirst.replayId,
    ]);
    await blocked(owner, lateDeadLetterPid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateDeadLetter).rows[0]?.outcome, "dead_lettered");
    await second.query("commit");
    assert.equal(
      await replayState(owner, settleFirst.replayId),
      "failed:workflow_retries_exhausted:40000:dead_lettered",
      "one terminal state, and the one call that was paid for is charged once",
    );

    // A dead letter that gets the replay first, then the settle of the attempt it interrupted: one charge.
    const deadFirst = await startedReplay(owner, world);
    await lapse(owner, deadFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const dead = await first.query<{ outcome: string }>(deadLetterSql, [
      deadFirst.replayId,
    ]);
    assert.equal(dead.rows[0]?.outcome, "dead_lettered");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateSettlePid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateSettle = second.query<{ outcome: string }>(settleSql, [
      deadFirst.batchId,
      deadFirst.batchToken,
      deadFirst.runId,
      settleRows(deadFirst.rows),
    ]);
    await blocked(owner, lateSettlePid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateSettle).rows[0]?.outcome, "stale");
    await second.query("commit");
    assert.equal(
      await replayState(owner, deadFirst.replayId),
      "failed:workflow_retries_exhausted:200000:dead_lettered",
      "one terminal state, and the interrupted call is charged one reserve and never settled again",
    );
    assert.equal(
      await count(owner, activeCount),
      0,
      "every replay the lane made is ended",
    );
    console.log("Autonomous sourcing judge replay concurrency verified.");
  } finally {
    await Promise.allSettled([owner.end(), first.end(), second.end()]);
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error && error.message !== ""
        ? error.message
        : "Judge replay concurrency verification failed.",
    );
    process.exitCode = 1;
  });
}
