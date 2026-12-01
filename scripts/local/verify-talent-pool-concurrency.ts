import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

const failureMessage = "Talent pool concurrency failed.";
// The web gives up on a lock after 2 s and a Slack decision after 500 ms; the lane uses the shorter one.
const contenderLockTimeout = "500ms";
// The fixture people sort after every other person, so a page that starts below them reads only them.
const cursorBeforeFixture = "ffffffff-ffff-4000-8000-000000000000";
const fixturePeople = [
  "ffffffff-ffff-4000-8000-0000000000a1",
  "ffffffff-ffff-4000-8000-0000000000a2",
] as const;

export function parseTalentPoolConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

interface RefreshAnswer {
  readonly outcome: string;
  readonly read_count: number;
  readonly opened_count: number;
  readonly closed_count: number;
}

interface StateRow {
  readonly after_person_id: string | null;
  readonly pass_started_at: Date | null;
  readonly last_pass_completed_at: Date | null;
  readonly passes_completed: string;
  readonly updated_at: Date;
}

interface Unit {
  readonly personId: string;
  readonly roleId: string;
  readonly candidacyId: string;
}

const refreshSql = `select outcome, read_count, opened_count, closed_count
  from private.refresh_talent_pool_entries(2::integer)`;

function client(name: string): Client {
  return new Client({
    application_name: `provena_talent_pool_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

async function main(): Promise<void> {
  if (!parseTalentPoolConcurrencyArguments(process.argv.slice(2))) {
    throw new Error("arguments");
  }
  const owner = client("owner");
  const refresher = client("refresher");
  const contender = client("contender");
  const companyId = randomUUID();
  const memberId = randomUUID();
  const units: readonly Unit[] = fixturePeople.map((personId) => ({
    candidacyId: randomUUID(),
    personId,
    roleId: randomUUID(),
  }));
  const people = units.map((unit) => unit.personId);
  const roles = units.map((unit) => unit.roleId);
  const candidacies = units.map((unit) => unit.candidacyId);
  let step = "connect";
  let state: StateRow | null = null;
  let fixtureWritten = false;
  let cleanupFailed = false;

  /** A statement as the table owner in a transaction of its own, with the foreign keys and triggers of the source tables off. */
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
  const entryStates = async (): Promise<string> =>
    (
      await asOwner<{ states: string | null }>(
        `select pg_catalog.string_agg(entry_row.status, ',' order by entry_row.person_id) as states
         from app.talent_pool_entries as entry_row where entry_row.person_id = any($1::uuid[])`,
        [people],
      )
    )[0]?.states ?? "";
  /** Takes the entries away and starts the pass again from just below the fixture people. */
  const rewind = async (): Promise<void> => {
    await asOwner(
      "delete from app.talent_pool_entries where person_id = any($1::uuid[])",
      [people],
    );
    await asOwner(
      "update app.talent_pool_refresh_state set after_person_id = $1::uuid where singleton",
      [cursorBeforeFixture],
    );
  };
  /** One page of the pass over the two fixture people, in the transaction the caller has open. */
  const page = async (): Promise<RefreshAnswer> => {
    const result = await refresher.query<RefreshAnswer>(refreshSql);
    const row = result.rows[0];
    assert.ok(row);
    assert.equal(row.outcome, "refreshed");
    assert.equal(row.read_count, 2);
    assert.equal(row.opened_count, 2);
    return row;
  };
  /**
   * The locks the doors that lock a candidacy for update take, Company, Role, Person and candidacy, each set
   * in descending id order so they are the opposite of the order the pass writes in. A lock that waits fails
   * the lane after the shortest timeout a Member action has.
   */
  const lockLikeTriage = async (connection: Client): Promise<void> => {
    await connection.query("begin");
    await connection.query("set local role provena_migrator");
    await connection.query(
      `set local lock_timeout = '${contenderLockTimeout}'`,
    );
    await connection.query(
      "select id from app.companies where id = $1::uuid for update",
      [companyId],
    );
    await connection.query(
      "select id from app.roles where id = any($1::uuid[]) order by id desc for update",
      [roles],
    );
    await connection.query(
      "select id from app.people where id = any($1::uuid[]) order by id desc for update",
      [people],
    );
    await connection.query(
      "select id from app.candidacies where id = any($1::uuid[]) order by id desc for update",
      [candidacies],
    );
  };

  try {
    await Promise.all([
      owner.connect(),
      refresher.connect(),
      contender.connect(),
    ]);
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await refresher.query("set role provena_worker");

    step = "setup";
    state =
      (
        await asOwner<StateRow>(
          `select after_person_id, pass_started_at, last_pass_completed_at, passes_completed::text,
           updated_at from app.talent_pool_refresh_state where singleton`,
        )
      )[0] ?? null;
    assert.ok(state);
    // Two people who each have an approved search, a profile and a candidacy the client passed on, so a page
    // inserts one open entry for each. The keys and triggers of the source tables are off: these rows are
    // history the doors never write, and nothing here is shared.
    fixtureWritten = true;
    await asOwner(
      `with made_company as (
         insert into app.companies (id, name, slug, primary_domain, status, archived_at, created_by_member_id)
         values ($1::uuid, 'Talent pool lane ' || $1::uuid::text, 'tp-lane-' || $1::uuid::text,
           'tp-lane-' || $1::uuid::text || '.example', 'active', null, $2::uuid)),
       made_roles as (
         insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
           created_by_member_id)
         select role_id, $1::uuid, 'Talent pool lane role', 'active', 'America/Toronto',
           pg_catalog.transaction_timestamp(), null, $2::uuid
         from pg_catalog.unnest($4::uuid[]) as role_row (role_id)),
       made_people as (
         insert into app.people (id, full_name)
         select person_id, 'Talent pool lane person'
         from pg_catalog.unnest($3::uuid[]) as person_row (person_id)),
       made_snapshots as (
         insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
           profile_json, content_checksum, observed_at)
         select pg_catalog.gen_random_uuid(), person_id, 4, 'crust', 'Talent pool lane person',
           '{"schemaVersion": 4, "fullName": "Talent pool lane person"}'::pg_catalog.jsonb,
           'tp-lane-' || person_id::text, pg_catalog.transaction_timestamp()
         from pg_catalog.unnest($3::uuid[]) as person_row (person_id)),
       made_candidacies as (
         insert into app.candidacies (id, role_id, person_id, current_pipeline_state, current_state_event_id,
           surfaced_at, origin)
         select ($5::uuid[])[unit.n], ($4::uuid[])[unit.n], ($3::uuid[])[unit.n], 'client_passed',
           pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp() - interval '30 days',
           'autonomous_sourcing'
         from pg_catalog.generate_series(1, pg_catalog.cardinality($3::uuid[])) as unit (n))
       insert into app.outcome_events (source_kind, source_id, projection_version, person_id, role_id,
         company_id, occurred_at, stage, outcome, reason_list, reason_codes, employer_status, found_path,
         found_autonomous_result_id, found_search_id, training_use)
       select step_row.source_kind, pg_catalog.gen_random_uuid(), 1, ($3::uuid[])[unit.n], ($4::uuid[])[unit.n], $1::uuid,
         pg_catalog.transaction_timestamp() - step_row.days * interval '1 day', step_row.stage,
         step_row.outcome, step_row.reason_list, '{}'::pg_catalog.text[], 'no_career_facts',
         'autonomous_search', pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'allowed'
       from pg_catalog.generate_series(1, pg_catalog.cardinality($3::uuid[])) as unit (n)
       cross join (values
         ('autonomous_review_decision', 'cpl_reviewed', 'approved', 'autonomous_review_quick_picks', 60),
         ('submission_decision', 'client_decided', 'passed', null, 20))
         as step_row (source_kind, stage, outcome, reason_list, days)`,
      [companyId, memberId, people, roles, candidacies],
      true,
    );
    await asOwner(
      `update app.people as person_row
       set current_profile_snapshot_id = snapshot_row.id
       from app.person_profile_snapshots as snapshot_row
       where snapshot_row.person_id = person_row.id and person_row.id = any($1::uuid[])`,
      [people],
      true,
    );
    await rewind();
    assert.equal(await entryStates(), "");

    step = "A page first";
    // A page that has written its entries and not committed does not make a Member action wait: the locks of
    // Company, Role, Person and candidacy are all granted while its rows are uncommitted, in the opposite
    // order to the page's, and the page then commits.
    await refresher.query("begin");
    await page();
    await lockLikeTriage(contender);
    await contender.query("commit");
    await refresher.query("commit");
    assert.equal(await entryStates(), "open,open");

    step = "B action first";
    // The reverse: a Member action holds the same locks on the same rows and a page still writes its entries
    // without waiting for it, then both commit.
    await rewind();
    await lockLikeTriage(contender);
    await refresher.query("begin");
    await refresher.query(`set local lock_timeout = '${contenderLockTimeout}'`);
    await page();
    await refresher.query("commit");
    await contender.query("commit");
    assert.equal(await entryStates(), "open,open");

    step = "done";
    console.log("Talent pool concurrency passed.");
  } catch (error) {
    console.error(`${failureMessage} Step: ${step}.`);
    if (error instanceof assert.AssertionError) {
      console.error(String(error.message).split("\n")[0]);
    } else if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
    ) {
      // 55P03 is a lock that waited longer than a Member action may.
      console.error(`Database error code ${error.code}.`);
    }
    process.exitCode = 1;
  } finally {
    for (const connection of [contender, refresher]) {
      await connection.query("rollback").catch(() => undefined);
    }
    if (fixtureWritten) {
      try {
        await asOwner(
          `with gone_entries as (
             delete from app.talent_pool_entries where person_id = any($2::uuid[])),
           gone_events as (
             delete from app.outcome_events where person_id = any($2::uuid[])),
           gone_candidacies as (
             delete from app.candidacies where person_id = any($2::uuid[])),
           gone_snapshots as (
             delete from app.person_profile_snapshots where person_id = any($2::uuid[])),
           gone_roles as (
             delete from app.roles where id = any($3::uuid[])),
           gone_people as (
             delete from app.people where id = any($2::uuid[]))
           delete from app.companies where id = $1::uuid`,
          [companyId, people, roles],
          true,
        );
      } catch {
        cleanupFailed = true;
      }
    }
    if (state !== null) {
      try {
        await asOwner(
          `update app.talent_pool_refresh_state
           set after_person_id = $1::uuid, pass_started_at = $2::timestamptz,
             last_pass_completed_at = $3::timestamptz, passes_completed = $4::bigint, updated_at = $5::timestamptz
           where singleton`,
          [
            state.after_person_id,
            state.pass_started_at,
            state.last_pass_completed_at,
            state.passes_completed,
            state.updated_at,
          ],
        );
      } catch {
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) {
      console.error(`${failureMessage} Step: cleanup.`);
      process.exitCode = 1;
    }
    for (const connection of [contender, refresher, owner]) {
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
