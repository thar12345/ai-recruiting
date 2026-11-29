import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  try {
    await waitOutUtcMidnight();
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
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
    step = "done";
    console.log("Talent intelligence spend concurrency passed.");
  } catch {
    console.error(`${failureMessage} Step: ${step}.`);
    process.exitCode = 1;
  } finally {
    for (const connection of [first, second]) {
      await connection.query("rollback").catch(() => undefined);
    }
    // Give every hold the script took back, so the day is as it was found.
    for (const reservationId of created) {
      await first.query(settleSql, [reservationId]).catch(() => {
        cleanupFailed = true;
      });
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
