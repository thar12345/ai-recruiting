import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

const failureMessage = "Talent intelligence outcome events concurrency failed.";
const sourceKind = "candidate_state_event";
const restampKind = "training_use_restamp";

export function parseTalentIntelligenceOutcomeEventsConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

interface ProjectAnswer {
  readonly outcome: string;
  readonly projected_count: number | null;
  readonly lap_done: boolean | null;
}

interface RestampAnswer {
  readonly outcome: string;
  readonly restamped_count: number | null;
  readonly skipped_count: number | null;
  readonly lap_done: boolean | null;
}

interface CursorRow {
  readonly source_kind: string;
  readonly after_id: string | null;
  readonly laps_completed: string;
  readonly last_lap_completed_at: Date | null;
  readonly scanned_total: string;
  readonly projected_total: string;
}

const projectSql = `select outcome, projected_count, lap_done
  from private.project_outcome_events($1::text, 2000::integer)`;
const restampSql = `select outcome, restamped_count, skipped_count, lap_done
  from private.restamp_outcome_events($1::text, 5000::integer)`;
const detachSql =
  "select private.detach_person_from_outcome_events($1::uuid) as detached";

function client(name: string): Client {
  return new Client({
    application_name: `provena_outcome_events_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

/** Waits until the session is queued behind a lock, which is what proves it waits for the other. */
async function blocked(owner: Client, pid: number): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("contender did not block");
}

async function backendPid(connection: Client): Promise<number> {
  const result = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(result.rows[0]);
  return result.rows[0].pid;
}

async function main(): Promise<void> {
  if (
    !parseTalentIntelligenceOutcomeEventsConcurrencyArguments(
      process.argv.slice(2),
    )
  ) {
    throw new Error("arguments");
  }
  const owner = client("owner");
  const worker = client("worker");
  const windowSession = client("window");
  const holder = client("holder");
  const detacher = client("detacher");
  const personId = randomUUID();
  const candidacyId = randomUUID();
  const roleId = randomUUID();
  const companyId = randomUUID();
  const staleSourceId = randomUUID();
  let step = "connect";
  let cursors: readonly CursorRow[] | null = null;
  let fixtureWritten = false;
  let cleanupFailed = false;

  /** A statement as the table owner, in a transaction of its own, with the source tables' triggers and keys off. */
  const asOwner = async <Row extends object>(
    sql: string,
    values: readonly unknown[] = [],
    replica = false,
  ): Promise<Row[]> => {
    await owner.query("begin");
    try {
      if (replica)
        await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      const result = await owner.query<Row>(sql, [...values]);
      await owner.query("commit");
      return result.rows;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  };
  const resetCursor = (kind: string) =>
    asOwner(
      "update app.outcome_projection_cursors set after_id = null where source_kind = $1::text",
      [kind],
    );
  const eventsOfCandidacy = async () =>
    asOwner<{ person_id: string | null; detached: boolean }>(
      `select event_row.person_id, event_row.person_detached_at is not null as detached
       from app.outcome_events as event_row where event_row.candidacy_id = $1::uuid`,
      [candidacyId],
    );
  /** Projects a table to the end of a lap on the given connection and sums what it projected. */
  const lap = async (
    connection: Client,
  ): Promise<{ projected: number; busy: boolean }> => {
    let projected = 0;
    for (let window = 0; window < 200; window += 1) {
      const result = await connection.query<ProjectAnswer>(projectSql, [
        sourceKind,
      ]);
      const row = result.rows[0];
      assert.ok(row);
      if (row.outcome === "busy") return { projected, busy: true };
      assert.equal(row.outcome, "projected");
      projected += row.projected_count ?? 0;
      if (row.lap_done) return { projected, busy: false };
    }
    throw new Error("lap did not end");
  };
  const restampLap = async (): Promise<{
    restamped: number;
    skipped: number;
  }> => {
    let restamped = 0;
    let skipped = 0;
    for (let window = 0; window < 200; window += 1) {
      const result = await worker.query<RestampAnswer>(restampSql, [
        restampKind,
      ]);
      const row = result.rows[0];
      assert.ok(row);
      assert.equal(row.outcome, "restamped");
      restamped += row.restamped_count ?? 0;
      skipped += row.skipped_count ?? 0;
      if (row.lap_done) return { restamped, skipped };
    }
    throw new Error("restamp lap did not end");
  };

  try {
    await Promise.all([
      owner.connect(),
      worker.connect(),
      windowSession.connect(),
      holder.connect(),
      detacher.connect(),
    ]);
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    await worker.query("set role provena_worker");
    await windowSession.query("set role provena_worker");
    const detacherPid = await backendPid(detacher);

    step = "setup";
    cursors = await asOwner<CursorRow>(
      `select source_kind, after_id, laps_completed::text, last_lap_completed_at,
         scanned_total::text, projected_total::text
       from app.outcome_projection_cursors order by source_kind`,
    );
    assert.equal(cursors.length, 11);
    // A candidacy with the two states a source window projects, and a stale event of its own to restamp. The
    // keys of the source tables are off: these rows are history the doors never write, and nothing is shared.
    fixtureWritten = true;
    await asOwner(
      `with candidacy as (
         insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
           current_state_event_id, surfaced_at, origin)
         values ($1::uuid, $2::uuid, $3::uuid, 'published', $4::uuid,
           pg_catalog.transaction_timestamp(), 'sourcing')),
       states as (
         insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id,
           from_state, to_state, actor_kind, source_type, reason, occurred_at)
         values
           ($4::uuid, $1::uuid, 1, $2::uuid, $5::uuid, null, 'surfaced', 'system', 'concurrency-lane', null,
             pg_catalog.transaction_timestamp()),
           (pg_catalog.gen_random_uuid(), $1::uuid, 2, $2::uuid, $5::uuid, 'surfaced', 'published', 'system',
             'concurrency-lane', null, pg_catalog.transaction_timestamp()))
       insert into app.outcome_events (source_kind, source_id, projection_version, person_id, role_id,
         company_id, occurred_at, stage, outcome, employer_status, found_path, training_use)
       values ('candidate_state_event', $6::uuid, 1, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
         pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(), 'hired', 'hired',
         'no_career_facts', 'unknown', 'allowed')`,
      [candidacyId, roleId, personId, randomUUID(), companyId, staleSourceId],
      true,
    );
    await resetCursor(sourceKind);
    assert.equal((await eventsOfCandidacy()).length, 0);

    step = "A busy";
    // A held cursor row answers busy and writes nothing, though the window would have projected.
    await holder.query("begin");
    await holder.query("set local role provena_migrator");
    await holder.query(
      "select 1 from app.outcome_projection_cursors where source_kind = $1::text for update",
      [sourceKind],
    );
    const busyAnswer = await worker.query<ProjectAnswer>(projectSql, [
      sourceKind,
    ]);
    assert.equal(busyAnswer.rows[0]?.outcome, "busy");
    assert.equal(busyAnswer.rows[0]?.projected_count, null);
    assert.equal((await eventsOfCandidacy()).length, 0);
    const heldCursor = (
      await asOwner<CursorRow>(
        `select source_kind, after_id, laps_completed::text, last_lap_completed_at, scanned_total::text,
           projected_total::text from app.outcome_projection_cursors where source_kind = $1::text`,
        [sourceKind],
      )
    )[0];
    const startCursor = cursors.find((row) => row.source_kind === sourceKind);
    assert.ok(heldCursor && startCursor);
    assert.equal(heldCursor.scanned_total, startCursor.scanned_total);
    assert.equal(heldCursor.projected_total, startCursor.projected_total);
    await holder.query("rollback");
    // Once the row is free the same window projects.
    const free = await lap(worker);
    assert.equal(free.busy, false);
    assert.equal((await eventsOfCandidacy()).length, 1);

    step = "B skipped";
    // A restamp skips a row another session holds, reports it as skipped and leaves it as it was.
    await resetCursor(restampKind);
    await holder.query("begin");
    await holder.query("set local role provena_migrator");
    await holder.query(
      "select 1 from app.outcome_events where source_id = $1::uuid for update",
      [staleSourceId],
    );
    const skipped = await restampLap();
    assert.equal(skipped.skipped, 1);
    const stillStale = await asOwner<{ training_use: string }>(
      "select training_use from app.outcome_events where source_id = $1::uuid",
      [staleSourceId],
    );
    assert.equal(stillStale[0]?.training_use, "allowed");
    await holder.query("rollback");
    const restamped = await restampLap();
    assert.equal(restamped.skipped, 0);
    assert.ok(restamped.restamped >= 1);
    const fresh = await asOwner<{ training_use: string }>(
      "select training_use from app.outcome_events where source_id = $1::uuid",
      [staleSourceId],
    );
    assert.equal(fresh[0]?.training_use, "unknown");

    step = "C detach first";
    // A detach that holds the cursor rows makes a window that starts after it answer busy and write nothing.
    await asOwner(
      "update app.outcome_projection_cursors set after_id = null where source_kind = $1::text",
      [sourceKind],
    );
    await asOwner(
      `delete from app.outcome_events where candidacy_id = $1::uuid`,
      [candidacyId],
      true,
    );
    await detacher.query("begin");
    await detacher.query("set local role provena_migrator");
    const first = await detacher.query<{ detached: number }>(detachSql, [
      personId,
    ]);
    assert.equal(first.rows[0]?.detached, 0);
    const lateWindow = await worker.query<ProjectAnswer>(projectSql, [
      sourceKind,
    ]);
    assert.equal(lateWindow.rows[0]?.outcome, "busy");
    assert.equal((await eventsOfCandidacy()).length, 0);
    await detacher.query("commit");

    step = "C window first";
    // A detach that starts while a window is projecting the person waits for it, then detaches what it wrote.
    await asOwner(
      "update app.outcome_projection_cursors set after_id = null where source_kind = $1::text",
      [sourceKind],
    );
    await windowSession.query("begin");
    const inWindow = await lap(windowSession);
    assert.equal(inWindow.busy, false);
    assert.ok(inWindow.projected >= 1);
    await detacher.query("begin");
    await detacher.query("set local role provena_migrator");
    const detaching = detacher.query<{ detached: number }>(detachSql, [
      personId,
    ]);
    await blocked(owner, detacherPid);
    await windowSession.query("commit");
    const detached = await detaching;
    assert.ok((detached.rows[0]?.detached ?? 0) >= 1);
    await detacher.query("commit");
    const after = await eventsOfCandidacy();
    assert.ok(after.length >= 1);
    assert.ok(after.every((row) => row.person_id === null && row.detached));
    const linked = await asOwner<{ count: string }>(
      "select pg_catalog.count(*)::text as count from app.outcome_events where person_id = $1::uuid",
      [personId],
    );
    assert.equal(linked[0]?.count, "0");
    step = "done";
    console.log("Talent intelligence outcome events concurrency passed.");
  } catch (error) {
    console.error(`${failureMessage} Step: ${step}.`);
    if (error instanceof assert.AssertionError) {
      console.error(String(error.message).split("\n")[0]);
    }
    process.exitCode = 1;
  } finally {
    for (const connection of [holder, detacher, windowSession, worker]) {
      await connection.query("rollback").catch(() => undefined);
    }
    if (fixtureWritten) {
      try {
        await asOwner(
          `with gone_events as (
             delete from app.outcome_events
             where candidacy_id = $1::uuid or source_id = $2::uuid),
           gone_states as (
             delete from app.candidate_state_events where candidacy_id = $1::uuid)
           delete from app.candidacies where id = $1::uuid`,
          [candidacyId, staleSourceId],
          true,
        );
      } catch {
        cleanupFailed = true;
      }
    }
    if (cursors !== null) {
      try {
        for (const row of cursors) {
          await asOwner(
            `update app.outcome_projection_cursors
             set after_id = $2::uuid, laps_completed = $3::bigint, last_lap_completed_at = $4::timestamptz,
               scanned_total = $5::bigint, projected_total = $6::bigint
             where source_kind = $1::text`,
            [
              row.source_kind,
              row.after_id,
              row.laps_completed,
              row.last_lap_completed_at,
              row.scanned_total,
              row.projected_total,
            ],
          );
        }
      } catch {
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) {
      console.error(`${failureMessage} Step: cleanup.`);
      process.exitCode = 1;
    }
    for (const connection of [worker, windowSession, holder, detacher, owner]) {
      await connection.end().catch(() => undefined);
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error(failureMessage);
    process.exitCode = 1;
  });
}
