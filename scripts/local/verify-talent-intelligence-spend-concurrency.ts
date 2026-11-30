import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

const failureMessage = "Talent intelligence spend concurrency failed.";
const purpose = "role_study";
const oneDollar = 1_000_000;
const millisecondsPerMinute = 60_000;

export function parseTalentIntelligenceSpendConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

interface ReserveRow {
  readonly outcome: string;
  readonly reservation_id: string | null;
  readonly reserved_micro_usd: string | null;
  readonly remaining_micro_usd: string | null;
  readonly was_replayed: boolean;
}

const reserveSql = `select outcome, reservation_id, reserved_micro_usd, remaining_micro_usd,
    was_replayed
  from private.reserve_talent_intelligence_spend($1::text, $2::text, $3::bigint)`;
const settleSql = `select outcome
  from private.settle_talent_intelligence_spend($1::uuid, 'not_sent', 0, true)`;
const settleCostSql = `select outcome
  from private.settle_talent_intelligence_spend($1::uuid, 'settled', $2::bigint, true)`;
const sweepSql = `select outcome, released_count
  from private.release_stale_talent_intelligence_reservations(1000)`;
const beginEnrichmentSql = `select outcome, fetch_id
  from private.begin_market_company_enrichment($1::uuid, 'enrich', $2::text)`;
const requestRefreshSql = `select outcome, refresh_json
  from private.request_person_profile_refresh(
    $1::uuid, $2::uuid, $3::uuid, null::uuid, $4::text, $5::uuid)`;
const beginRefreshSql = `select outcome
  from private.begin_person_profile_refresh($1::uuid)`;
const refreshEventType = "provena/person-profile-refresh.requested.v1";

function client(name: string): Client {
  return new Client({
    application_name: `provena_talent_intelligence_spend_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

/** Waits until the session is queued behind a lock, which is what proves the two calls serialize. */
async function blocked(owner: Client, pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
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

/** A day boundary in the middle of the run would split one day's figures, so wait it out. */
async function waitOutUtcMidnight(): Promise<void> {
  const now = Date.now();
  const nextMidnight = Math.floor(now / 86_400_000 + 1) * 86_400_000;
  if (nextMidnight - now < millisecondsPerMinute) {
    await new Promise((resolve) =>
      setTimeout(resolve, nextMidnight - now + 1_000),
    );
  }
}

async function main(): Promise<void> {
  if (
    !parseTalentIntelligenceSpendConcurrencyArguments(process.argv.slice(2))
  ) {
    throw new Error("arguments");
  }
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  const run = randomUUID();
  const created: string[] = [];
  let step = "connect";
  let cleanupFailed = false;
  // The synthetic company the enrichment scenario writes as the table owner, taken back at the end.
  let enrichmentCompanyId: string | null = null;
  // The synthetic Member and person of the profile refresh scenarios, taken back at the end.
  let refreshFixture: {
    readonly authUserId: string;
    readonly memberId: string;
    readonly personId: string;
  } | null = null;
  try {
    await waitOutUtcMidnight();
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    await first.query("set role provena_worker");
    await second.query("set role provena_worker");
    const secondPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    assert.ok(secondPid.rows[0]);

    const reserve = async (
      connection: Client,
      key: string,
      amount: number,
    ): Promise<ReserveRow> => {
      const result = await connection.query<ReserveRow>(reserveSql, [
        key,
        purpose,
        amount,
      ]);
      const row = result.rows[0];
      assert.ok(row);
      if (
        row.reservation_id !== null &&
        !created.includes(row.reservation_id)
      ) {
        created.push(row.reservation_id);
      }
      return row;
    };
    const rowsFor = async (...keys: readonly string[]): Promise<number[]> => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const counts = await owner.query<{ count: string }>(
          `select (select count(*) from app.talent_intelligence_spend_reservations
              where idempotency_key = key) as count
            from unnest($1::text[]) as key`,
          [keys],
        );
        return counts.rows.map((row) => Number(row.count));
      } finally {
        await owner.query("rollback");
      }
    };

    // The room left today: the day's own figures, or the policy's cap when the day has no row yet.
    step = "read remaining";
    await owner.query("begin");
    let remaining: number;
    try {
      await owner.query("set local role provena_migrator");
      const left = await owner.query<{ remaining: string }>(
        `select coalesce(
            (select day_row.daily_cap_micro_usd - day_row.spent_micro_usd - day_row.held_micro_usd
              from app.talent_intelligence_spend_days as day_row
              where day_row.spend_date = (pg_catalog.now() at time zone 'utc')::date),
            (select policy_row.daily_cap_micro_usd
              from private.current_talent_intelligence_policy() as policy_row)
          )::bigint as remaining`,
      );
      remaining = Number(left.rows[0]?.remaining);
    } finally {
      await owner.query("rollback");
    }
    assert.ok(Number.isSafeInteger(remaining));
    assert.ok(
      remaining > 2 * oneDollar && remaining - oneDollar <= 1_000_000_000,
    );

    // A. Two reservations race for the last dollar: exactly one wins.
    step = "A filler";
    const filler = await reserve(
      first,
      `tiv-${run}-filler`,
      remaining - oneDollar,
    );
    assert.equal(filler.outcome, "admitted");
    assert.equal(Number(filler.remaining_micro_usd), oneDollar);

    step = "A winner";
    const keyB = `tiv-${run}-b`;
    const keyC = `tiv-${run}-c`;
    await first.query("begin");
    const winner = await reserve(first, keyB, oneDollar);
    assert.equal(winner.outcome, "admitted");
    assert.equal(Number(winner.remaining_micro_usd), 0);

    step = "A loser";
    const waiting = reserve(second, keyC, oneDollar).then(
      (row) => ({ row }),
      (error: unknown) => ({ error }),
    );
    try {
      await blocked(owner, secondPid.rows[0].pid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await waiting;
      throw error;
    }
    const loser = await waiting;
    assert.ok("row" in loser);
    assert.equal(loser.row.outcome, "cap_reached");
    assert.equal(Number(loser.row.remaining_micro_usd), 0);
    assert.deepEqual(await rowsFor(keyB, keyC), [1, 0]);

    // B. Two calls with one key: one row, and the second answers as a replay.
    step = "B free";
    const freed = await first.query<{ outcome: string }>(settleSql, [
      filler.reservation_id,
    ]);
    assert.equal(freed.rows[0]?.outcome, "not_sent");

    step = "B first";
    const keyD = `tiv-${run}-d`;
    await first.query("begin");
    const original = await reserve(first, keyD, oneDollar);
    assert.equal(original.outcome, "admitted");
    assert.equal(original.was_replayed, false);

    step = "B second";
    const replaying = reserve(second, keyD, oneDollar).then(
      (row) => ({ row }),
      (error: unknown) => ({ error }),
    );
    try {
      await blocked(owner, secondPid.rows[0].pid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await replaying;
      throw error;
    }
    const replay = await replaying;
    assert.ok("row" in replay);
    assert.equal(replay.row.outcome, "admitted");
    assert.equal(replay.row.was_replayed, true);
    assert.equal(replay.row.reservation_id, original.reservation_id);
    assert.deepEqual(await rowsFor(keyD), [1]);
    // The day's figures and a reservation's status, read as the table owner.
    const ownerRead = async <Row extends object>(
      sql: string,
      values: readonly unknown[] = [],
    ): Promise<Row> => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const result = await owner.query<Row>(sql, [...values]);
        assert.equal(result.rows.length, 1);
        return result.rows[0]!;
      } finally {
        await owner.query("rollback");
      }
    };
    const figures = async (): Promise<{ held: number; spent: number }> => {
      const row = await ownerRead<{ held: string; spent: string }>(
        `select held_micro_usd as held, spent_micro_usd as spent
         from app.talent_intelligence_spend_days
         where spend_date = (pg_catalog.now() at time zone 'utc')::date`,
      );
      return { held: Number(row.held), spent: Number(row.spent) };
    };
    const statusOf = async (reservationId: string): Promise<string> =>
      (
        await ownerRead<{ status: string }>(
          "select status from app.talent_intelligence_spend_reservations where id = $1::uuid",
          [reservationId],
        )
      ).status;
    // Past its release time with nothing yet to release it: the caller is slow or has crashed.
    const makeStale = async (reservationId: string): Promise<void> => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `update app.talent_intelligence_spend_reservations set
             reserved_at = pg_catalog.now() - interval '3 hours',
             release_after = pg_catalog.now() - interval '2 hours'
           where id = $1::uuid`,
          [reservationId],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
    };
    // The first session holds the day's lock inside an open transaction, the second queues behind it,
    // and pg_blocking_pids proves that before the first commits.
    const race = async <Held, Contended>(
      hold: () => Promise<Held>,
      contend: () => Promise<Contended>,
    ): Promise<{ held: Held; contended: Contended }> => {
      await first.query("begin");
      let held: Held;
      try {
        held = await hold();
      } catch (error) {
        await first.query("rollback");
        throw error;
      }
      const waiting = contend().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      try {
        await blocked(owner, secondPid.rows[0]!.pid);
        await first.query("commit");
      } catch (error) {
        await first.query("rollback");
        await waiting;
        throw error;
      }
      const contended = await waiting;
      assert.ok("value" in contended);
      return { held, contended: contended.value };
    };
    const settleCost = async (
      connection: Client,
      reservationId: string,
      cost: number,
    ): Promise<string> =>
      (
        await connection.query<{ outcome: string }>(settleCostSql, [
          reservationId,
          cost,
        ])
      ).rows[0]!.outcome;
    const sweep = async (connection: Client): Promise<number> => {
      const result = await connection.query<{
        outcome: string;
        released_count: number;
      }>(sweepSql);
      assert.equal(result.rows[0]?.outcome, "released");
      return Number(result.rows[0]?.released_count);
    };
    const reserveId = async (key: string): Promise<string> => {
      const row = await reserve(first, key, oneDollar);
      assert.equal(row.outcome, "admitted");
      assert.ok(row.reservation_id);
      return row.reservation_id;
    };

    // C. A sweep holds the day while a settle of the same reservation queues: the settle then arrives
    // after the release, so it is charged late and the hold is freed once.
    step = "C setup";
    const baseC = await figures();
    const staleC = await reserveId(`tiv-${run}-c-stale`);
    assert.deepEqual(await figures(), {
      held: baseC.held + oneDollar,
      spent: baseC.spent,
    });
    await makeStale(staleC);
    step = "C race";
    const raceC = await race(
      () => sweep(first),
      () => settleCost(second, staleC, 700_000),
    );
    assert.ok(raceC.held >= 1);
    assert.equal(raceC.contended, "late_settled");
    assert.equal(await statusOf(staleC), "settled");
    assert.deepEqual(await figures(), {
      held: baseC.held,
      spent: baseC.spent + 700_000,
    });

    // D. A settle holds the day while a sweep queues: the settle wins, and the sweep finds the
    // reservation settled and releases nothing.
    step = "D setup";
    const baseD = await figures();
    const staleD = await reserveId(`tiv-${run}-d-stale`);
    await makeStale(staleD);
    step = "D race";
    const raceD = await race(
      () => settleCost(first, staleD, 600_000),
      () => sweep(second),
    );
    assert.equal(raceD.held, "settled");
    assert.equal(raceD.contended, 0);
    assert.equal(await statusOf(staleD), "settled");
    assert.deepEqual(await figures(), {
      held: baseD.held,
      spent: baseD.spent + 600_000,
    });

    // E. A sweep holds the day while a reserve of the same day queues: the stale hold is released
    // once and the new reservation is admitted on top.
    step = "E setup";
    const baseE = await figures();
    const staleE = await reserveId(`tiv-${run}-e-stale`);
    await makeStale(staleE);
    step = "E race";
    const keyH = `tiv-${run}-e-new`;
    const raceE = await race(
      () => sweep(first),
      () => reserve(second, keyH, oneDollar),
    );
    assert.ok(raceE.held >= 1);
    assert.equal(raceE.contended.outcome, "admitted");
    assert.equal(raceE.contended.was_replayed, false);
    assert.equal(await statusOf(staleE), "released");
    assert.equal(await statusOf(raceE.contended.reservation_id!), "reserved");
    assert.deepEqual(await figures(), {
      held: baseE.held + oneDollar,
      spent: baseE.spent,
    });

    // F. The reverse: a reserve holds the day and releases the stale hold itself, so the sweep that
    // queued behind it finds nothing left to release.
    step = "F setup";
    const baseF = await figures();
    const staleF = await reserveId(`tiv-${run}-f-stale`);
    await makeStale(staleF);
    step = "F race";
    const raceF = await race(
      () => reserve(first, `tiv-${run}-f-new`, oneDollar),
      () => sweep(second),
    );
    assert.equal(raceF.held.outcome, "admitted");
    assert.equal(raceF.contended, 0);
    assert.equal(await statusOf(staleF), "released");
    assert.equal(await statusOf(raceF.held.reservation_id!), "reserved");
    assert.deepEqual(await figures(), {
      held: baseF.held + oneDollar,
      spent: baseF.spent,
    });

    // G. Two begins of one company's monthly enrichment race. The company's advisory key serializes
    // them, so the first writes the fetch row and its reservation and the second, which waits behind
    // the first's open transaction, finds the company already fetched this month and writes nothing.
    step = "G setup";
    const exaId = `tiv-${run}-enrich`;
    const crustId = String(
      900_000_000_000 + Math.floor(Math.random() * 99_000_000_000),
    );
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const tracked = await owner.query<{ id: string }>(
        `select market_company_id as id
         from private.track_market_company($1::text, $2::text, $3::text, 'role_target')`,
        [exaId, `Name of ${exaId}`, `${exaId}.example.test`],
      );
      enrichmentCompanyId = tracked.rows[0]?.id ?? null;
      assert.ok(enrichmentCompanyId);
      await owner.query(
        `update app.market_companies
         set crust_company_id = $2::text, crust_match_confidence = 0.9
         where id = $1::uuid`,
        [enrichmentCompanyId, crustId],
      );
      await owner.query(
        `insert into app.crust_token_rate_gate (singleton) values (true)
         on conflict (singleton) do nothing`,
      );
      await owner.query(
        `update app.crust_token_rate_gate
         set next_allowed_at = '-infinity', cooldown_until = null
         where singleton`,
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
    const companyId = enrichmentCompanyId;
    const beginEnrichment = async (
      connection: Client,
    ): Promise<{ outcome: string; fetch_id: string | null }> => {
      const result = await connection.query<{
        outcome: string;
        fetch_id: string | null;
      }>(beginEnrichmentSql, [companyId, crustId]);
      const row = result.rows[0];
      assert.ok(row);
      return row;
    };
    step = "G race";
    const raceG = await race(
      () => beginEnrichment(first),
      () => beginEnrichment(second),
    );
    assert.equal(raceG.held.outcome, "admitted");
    assert.ok(raceG.held.fetch_id);
    assert.equal(raceG.contended.outcome, "not_eligible");
    assert.equal(raceG.contended.fetch_id, null);
    step = "G rows";
    const written = await ownerRead<{
      fetches: string;
      reservations: string;
      reserved: string;
      reservation_id: string;
      held_amount: string;
      reserve: string;
    }>(
      `select
         (select count(*) from app.market_company_enrichment_fetches
           where market_company_id = $1::uuid) as fetches,
         (select count(*) from app.talent_intelligence_spend_reservations
           where idempotency_key = 'market-company-enrichment:' || $2::text) as reservations,
         (select reservation_row.status from app.talent_intelligence_spend_reservations
           as reservation_row where reservation_row.idempotency_key
             = 'market-company-enrichment:' || $2::text) as reserved,
         (select fetch_row.reservation_id::text from app.market_company_enrichment_fetches
           as fetch_row where fetch_row.id = $2::uuid) as reservation_id,
         (select reservation_row.reserved_micro_usd::text
           from app.talent_intelligence_spend_reservations as reservation_row
           where reservation_row.idempotency_key = 'market-company-enrichment:' || $2::text)
           as held_amount,
         (select policy_row.company_enrichment_reserve_micro_usd::text
           from private.current_talent_intelligence_policy() as policy_row) as reserve`,
      [companyId, raceG.held.fetch_id],
    );
    assert.equal(written.fetches, "1");
    assert.equal(written.reservations, "1");
    assert.equal(written.reserved, "reserved");
    assert.equal(written.held_amount, written.reserve);
    created.push(written.reservation_id);

    // H. Two Member requests to refresh one person's profile race under different keys. The person's
    // advisory key serializes them, so the first writes the request and its event and the second, which
    // waits behind the first's open transaction, finds the request open and writes nothing.
    // The earlier scenarios' holds are given back first so the day has room for a refresh's reserve.
    step = "H setup";
    for (const reservationId of created) {
      await first.query(settleSql, [reservationId]);
    }
    const refreshAuthUserId = randomUUID();
    const refreshMemberId = randomUUID();
    const refreshPersonId = randomUUID();
    const refreshSnapshotId = randomUUID();
    refreshFixture = {
      authUserId: refreshAuthUserId,
      memberId: refreshMemberId,
      personId: refreshPersonId,
    };
    await owner.query("begin");
    try {
      await owner.query("insert into auth.users (id) values ($1::uuid)", [
        refreshAuthUserId,
      ]);
      await owner.query("set local role provena_migrator");
      await owner.query(
        `insert into app.members (id, auth_user_id, email, display_name, status)
         values ($1::uuid, $2::uuid, $3::text, 'Synthetic Refresh Member', 'active')`,
        [
          refreshMemberId,
          refreshAuthUserId,
          `profile-refresh-${refreshMemberId}@example.test`,
        ],
      );
      await owner.query(
        "insert into app.people (id, full_name) values ($1::uuid, 'Synthetic Refresh Person')",
        [refreshPersonId],
      );
      await owner.query(
        `insert into app.person_profile_snapshots (
           id, person_id, provider_connection_id, external_profile_id,
           profile_schema_version, provider, full_name, profile_json, content_checksum,
           observed_at)
         values ($1::uuid, $2::uuid, private.ensure_global_provider_connection_id('crust'),
           $3::text, 4, 'crust', 'Synthetic Refresh Person', $4::jsonb, $5::text,
           pg_catalog.now() - interval '130 days')`,
        [
          refreshSnapshotId,
          refreshPersonId,
          `refresh-${run}`,
          JSON.stringify({
            schemaVersion: 4,
            fullName: "Synthetic Refresh Person",
            headline: null,
            currentTitle: "Engineer",
            currentCompanyName: "Synthetic Origin",
            location: null,
            photoUrl: null,
            linkedinUrl: null,
            schools: [],
            collectionEvidence: {
              employmentTruncated: false,
              currentEmployment: {
                omittedByLimitCount: 0,
                receivedCount: 1,
                invalidWithinLimitCount: 0,
              },
              pastEmployment: {
                omittedByLimitCount: 0,
                receivedCount: 0,
                invalidWithinLimitCount: 0,
              },
              schools: {
                omittedByLimitCount: 0,
                receivedCount: 0,
                invalidWithinLimitCount: 0,
              },
            },
            currentEmployment: [
              {
                companyId: 222,
                employerName: "Synthetic Origin",
                title: "Engineer",
                startDate: { precision: "month", value: "2022-03" },
                endDate: null,
              },
            ],
            pastEmployment: [],
          }),
          createHash("sha256").update(run).digest("hex"),
        ],
      );
      await owner.query(
        "update app.people set current_profile_snapshot_id = $2::uuid where id = $1::uuid",
        [refreshPersonId, refreshSnapshotId],
      );
      await owner.query(
        `insert into app.person_identifiers (person_id, kind, provider_connection_id, raw_value,
           normalized_value, is_primary, first_seen_at, last_seen_at)
         values ($1::uuid, 'linkedin_url', null, $2::text, $2::text, true,
           pg_catalog.now(), pg_catalog.now())`,
        [refreshPersonId, `https://www.linkedin.com/in/refresh-${run}`],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
    const useRole = async (role: "provena_web" | "provena_worker") => {
      for (const connection of [first, second]) {
        await connection.query("reset role");
        await connection.query(`set role ${role}`);
      }
    };
    const requestRefresh = async (
      connection: Client,
      key: string,
    ): Promise<{ outcome: string; refreshId: string | null }> => {
      const result = await connection.query<{
        outcome: string;
        refresh_json: { refreshId: string } | null;
      }>(requestRefreshSql, [
        refreshMemberId,
        refreshAuthUserId,
        refreshPersonId,
        key,
        randomUUID(),
      ]);
      const row = result.rows[0];
      assert.ok(row);
      return {
        outcome: row.outcome,
        refreshId: row.refresh_json?.refreshId ?? null,
      };
    };
    step = "H race";
    await useRole("provena_web");
    const raceH = await race(
      () => requestRefresh(first, `tiv-${run}-h1`),
      () => requestRefresh(second, `tiv-${run}-h2`),
    );
    assert.equal(raceH.held.outcome, "requested");
    assert.ok(raceH.held.refreshId);
    assert.equal(raceH.contended.outcome, "already_requested");
    assert.equal(raceH.contended.refreshId, raceH.held.refreshId);
    step = "H rows";
    const requested = await ownerRead<{ refreshes: string; events: string }>(
      `select
         (select count(*) from app.person_profile_refreshes
           where person_id = $1::uuid) as refreshes,
         (select count(*) from app.outbox_events
           where event_type = $3::text and aggregate_id = $2::uuid) as events`,
      [refreshPersonId, raceH.held.refreshId, refreshEventType],
    );
    assert.equal(requested.refreshes, "1");
    assert.equal(requested.events, "1");

    // I. Two begins of that pending refresh race. The refresh row's lock serializes them, so the first
    // admits the paid call with one reservation and the dispatching row and the second, which waits
    // behind the first's open transaction, finds the request no longer pending and reserves nothing.
    step = "I setup";
    await useRole("provena_worker");
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        `insert into app.crust_token_rate_gate (singleton) values (true)
         on conflict (singleton) do nothing`,
      );
      await owner.query(
        `update app.crust_token_rate_gate
         set next_allowed_at = '-infinity', cooldown_until = null
         where singleton`,
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
    const beginRefresh = async (connection: Client): Promise<string> => {
      const result = await connection.query<{ outcome: string }>(
        beginRefreshSql,
        [raceH.held.refreshId],
      );
      assert.ok(result.rows[0]);
      return result.rows[0].outcome;
    };
    step = "I race";
    const raceI = await race(
      () => beginRefresh(first),
      () => beginRefresh(second),
    );
    assert.equal(raceI.held, "admitted");
    assert.equal(raceI.contended, "not_eligible");
    step = "I rows";
    const begun = await ownerRead<{
      status: string;
      attempts: number;
      reservation_id: string;
      reservations: string;
    }>(
      `select refresh_row.status, refresh_row.attempts, refresh_row.reservation_id::text,
         (select count(*) from app.talent_intelligence_spend_reservations
           where idempotency_key like 'person-profile-refresh:' || refresh_row.id::text || ':%')
           as reservations
       from app.person_profile_refreshes as refresh_row
       where refresh_row.id = $1::uuid`,
      [raceH.held.refreshId],
    );
    assert.equal(begun.status, "dispatching");
    assert.equal(begun.attempts, 1);
    assert.equal(begun.reservations, "1");
    created.push(begun.reservation_id);

    step = "done";
    console.log("Talent intelligence spend concurrency passed.");
  } catch {
    console.error(`${failureMessage} Step: ${step}.`);
    process.exitCode = 1;
  } finally {
    for (const connection of [first, second]) {
      await connection.query("rollback").catch(() => undefined);
    }
    // The holds go back as the worker, the role the earlier scenarios ran as.
    await first
      .query("reset role")
      .then(() => first.query("set role provena_worker"))
      .catch(() => {
        cleanupFailed = true;
      });
    // Give every hold the script took back, so the day is as it was found.
    for (const reservationId of created) {
      await first.query(settleSql, [reservationId]).catch(() => {
        cleanupFailed = true;
      });
    }
    // The synthetic company and its fetch row go too, the fetch first because it refers to the company.
    if (enrichmentCompanyId !== null) {
      try {
        await owner.query("begin");
        await owner.query("set local role provena_migrator");
        await owner.query(
          "delete from app.market_company_enrichment_fetches where market_company_id = $1::uuid",
          [enrichmentCompanyId],
        );
        await owner.query(
          "delete from app.market_companies where id = $1::uuid",
          [enrichmentCompanyId],
        );
        await owner.query("commit");
      } catch {
        await owner.query("rollback").catch(() => undefined);
        cleanupFailed = true;
      }
    }
    // The synthetic Member and person go last. Profile snapshots are immutable, so the trigger that says
    // so is off for the one transaction that takes the person's snapshot back.
    if (refreshFixture !== null) {
      const { authUserId, memberId, personId } = refreshFixture;
      try {
        await owner.query("begin");
        await owner.query("set local role provena_migrator");
        await owner.query(
          `delete from app.outbox_events
           where event_type = $2::text and aggregate_id in (
             select refresh_row.id from app.person_profile_refreshes as refresh_row
             where refresh_row.person_id = $1::uuid)`,
          [personId, refreshEventType],
        );
        await owner.query(
          "delete from app.person_moves where person_id = $1::uuid",
          [personId],
        );
        await owner.query(
          "delete from app.person_profile_refreshes where person_id = $1::uuid",
          [personId],
        );
        await owner.query(
          "update app.people set current_profile_snapshot_id = null where id = $1::uuid",
          [personId],
        );
        await owner.query(
          "alter table app.person_profile_snapshots disable trigger person_profile_snapshots_immutable",
        );
        await owner.query(
          "delete from app.person_profile_snapshots where person_id = $1::uuid",
          [personId],
        );
        await owner.query(
          "alter table app.person_profile_snapshots enable trigger person_profile_snapshots_immutable",
        );
        await owner.query(
          "delete from app.person_identifiers where person_id = $1::uuid",
          [personId],
        );
        await owner.query("delete from app.people where id = $1::uuid", [
          personId,
        ]);
        await owner.query("delete from app.members where id = $1::uuid", [
          memberId,
        ]);
        await owner.query("commit");
        await owner.query("delete from auth.users where id = $1::uuid", [
          authUserId,
        ]);
      } catch {
        await owner.query("rollback").catch(() => undefined);
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) {
      console.error(`${failureMessage} Step: cleanup.`);
      process.exitCode = 1;
    }
    for (const connection of [first, second, owner]) {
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
