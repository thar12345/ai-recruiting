import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

const databasePortArgument = "--database-port=54322";
const confirmationArgument = "--confirm-disposable-local";
const failureMessage =
  "PRO-349 candidate stage concurrency verification failed.";

export function parseCandidateStageConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    arguments_.includes(databasePortArgument) &&
    arguments_.includes(confirmationArgument)
  );
}

function client(applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

const introducedHistory = [
  "surfaced",
  "cpl_approved",
  "published",
  "replied",
  "submitted",
  "client_approved",
  "introduced",
] as const;
const offerHistory = [
  ...introducedHistory,
  "scheduled",
  "interviewing",
  "offer",
] as const;

async function seedCandidacy(owner: Client, history: readonly string[]) {
  const ids = {
    auth: randomUUID(),
    candidacy: randomUUID(),
    company: randomUUID(),
    member: randomUUID(),
    person: randomUUID(),
    role: randomUUID(),
  };
  const eventIds = history.map(() => randomUUID());
  await owner.query("begin");
  await owner.query("set constraints all deferred");
  await owner.query("insert into auth.users(id) values ($1)", [ids.auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.members(id,auth_user_id,email,display_name)
     values($1,$2,$3,'PRO-349 concurrency')`,
    [ids.member, ids.auth, `pro349-${ids.member}@example.test`],
  );
  await owner.query(
    `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
     values($1,'PRO-349 concurrency',$2,'UTC',$3)`,
    [ids.company, `pro349-${ids.company}`, ids.member],
  );
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
     values($1,$2,'PRO-349 concurrency','active','UTC',$3)`,
    [ids.role, ids.company, ids.member],
  );
  await owner.query("insert into app.people(id,full_name) values($1,$2)", [
    ids.person,
    "PRO-349 synthetic person",
  ]);
  await owner.query(
    `insert into app.candidacies(id,role_id,person_id,current_pipeline_state,
       current_state_event_id,surfaced_at)
     values($1,$2,$3,$5::app.candidate_pipeline_state,$4,now() - interval '2 days')`,
    [ids.candidacy, ids.role, ids.person, eventIds.at(-1), history.at(-1)],
  );
  for (const [index, state] of history.entries()) {
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,
         role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,$3::integer,$4,$5,$6,$7,'system','pro349_concurrency',
         now() - interval '2 days' + $3::integer * interval '1 minute')`,
      [
        eventIds[index],
        ids.candidacy,
        index + 1,
        ids.role,
        ids.company,
        index === 0 ? null : history[index - 1],
        state,
      ],
    );
  }
  await owner.query("commit");
  return ids;
}

const recordSql = `select outcome, lock_version::text as lock_version
  from private.record_candidate_stage($1,$2,$3,$6,0,now(),null,$4,$5)`;

type StageRace = Readonly<{
  firstTarget: string;
  history: readonly string[];
  resultingState: string;
  secondTarget: string;
}>;

// Two Members race for the same candidacy at the same version: the stage that
// follows the introduction, and the two final outcomes that follow an offer.
const stageRaces: readonly StageRace[] = [
  {
    firstTarget: "scheduled",
    history: introducedHistory,
    resultingState: "scheduled",
    secondTarget: "scheduled",
  },
  {
    firstTarget: "hired",
    history: offerHistory,
    resultingState: "hired",
    secondTarget: "offer_declined",
  },
];

async function verifyStageRace(
  owner: Client,
  first: Client,
  second: Client,
  race: StageRace,
): Promise<void> {
  const ids = await seedCandidacy(owner, race.history);
  try {
    await first.query("begin");
    const winner = await first.query<{ outcome: string }>(recordSql, [
      ids.member,
      ids.auth,
      ids.candidacy,
      randomUUID(),
      randomUUID(),
      race.firstTarget,
    ]);
    assert.equal(winner.rows[0]?.outcome, "recorded");

    const secondPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const loserPromise = second.query<{
      lock_version: string;
      outcome: string;
    }>(recordSql, [
      ids.member,
      ids.auth,
      ids.candidacy,
      randomUUID(),
      randomUUID(),
      race.secondTarget,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const blocked = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
      [secondPid.rows[0]?.pid],
    );
    assert.equal(blocked.rows[0]?.blocked, true);
    await first.query("commit");

    const loser = await loserPromise;
    assert.equal(loser.rows[0]?.outcome, "state_conflict");
    assert.equal(loser.rows[0]?.lock_version, "1");

    const state = await owner.query<{
      events: string;
      lock_version: string;
      state: string;
    }>(
      `select
         (select count(*) from app.candidate_state_events
           where candidacy_id = $1 and source_type = 'stage_update')::text as events,
         candidacy.lock_version::text as lock_version,
         candidacy.current_pipeline_state::text as state
       from app.candidacies as candidacy where candidacy.id = $1`,
      [ids.candidacy],
    );
    assert.deepEqual(state.rows[0], {
      events: "1",
      lock_version: "1",
      state: race.resultingState,
    });
  } finally {
    await first.query("rollback").catch(() => undefined);
  }
}

async function verifyCandidateStageConcurrency(): Promise<void> {
  const owner = client("pro349-concurrency-owner");
  const first = client("pro349-concurrency-first");
  const second = client("pro349-concurrency-second");
  const clients = [owner, first, second];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await Promise.all([
      first.query("set role provena_web"),
      second.query("set role provena_web"),
    ]);
    for (const race of stageRaces) {
      await verifyStageRace(owner, first, second, race);
    }
  } finally {
    await Promise.allSettled(clients.map((target) => target.end()));
  }
}

export async function runCandidateStageConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseCandidateStageConcurrencyArguments(arguments_)) {
    console.error(
      `Usage: pnpm test:candidate-stage-concurrency ${databasePortArgument} ${confirmationArgument}`,
    );
    return 2;
  }
  try {
    await verifyCandidateStageConcurrency();
    console.log(
      "PRO-349 candidate stage concurrency verification passed: each competing record blocked on the candidacy row, then returned state_conflict; one stage event was written per candidacy, and a hire and a declined offer cannot both be recorded.",
    );
    return 0;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "unknown failure";
    console.error(`${failureMessage} ${detail}`);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runCandidateStageConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
