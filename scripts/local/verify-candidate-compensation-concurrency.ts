import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  createAutonomousRedactionFixtureResult,
  createAutonomousRedactionFixtureWorld,
  parseAutonomousRejectRedactionConcurrencyArguments,
} from "./verify-autonomous-reject-redaction-concurrency.js";

export const parseCandidateCompensationConcurrencyArguments =
  parseAutonomousRejectRedactionConcurrencyArguments;

async function blocked(owner: Client, pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer))>0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked === true) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The compensation contender did not block.");
}

/** Two live sessions prove one paid claim and redaction fencing the late worker. */
export async function verifyCandidateCompensationConcurrency(
  owner: Client,
  first: Client,
  second: Client,
): Promise<void> {
  await owner.query(
    "grant provena_web,provena_worker to postgres with inherit false,set true",
  );
  const world = await createAutonomousRedactionFixtureWorld(owner);
  const result = await createAutonomousRedactionFixtureResult(
    owner,
    world,
    "compensation",
  );
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const initial = await owner.query<{
    id: string;
    cost: string;
    ai: string | null;
    cycle: string;
  }>(
    `select e.id,c.cost_micro_usd::text as cost,e.ai_run_id as ai,c.id as cycle
     from app.candidate_compensation_estimates e
     join app.autonomous_sourcing_cycles c on c.id=e.autonomous_cycle_id
     where e.profile_snapshot_id=$1::uuid and e.status='queued'`,
    [result.snapshotId],
  );
  await owner.query("commit");
  assert.equal(initial.rows.length, 1);
  const estimate = initial.rows[0]!;
  await first.query("set role provena_worker");
  const waiting = await first.query<{
    value: { outcome: string; retryAt: string };
  }>("select private.claim_candidate_compensation($1::uuid) as value", [
    estimate.id,
  ]);
  assert.equal(waiting.rows[0]?.value.outcome, "busy");
  assert.ok(Number.isFinite(Date.parse(waiting.rows[0]!.value.retryAt)));
  const waitingFailure = await first.query<{ value: { outcome: string } }>(
    "select private.dead_letter_candidate_compensation($1::uuid) as value",
    [estimate.id],
  );
  assert.equal(waitingFailure.rows[0]?.value.outcome, "busy");
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const uncharged = await owner.query<{
    status: string;
    cost: string;
    ai: string | null;
    charged: string;
  }>(
    `select e.status,c.cost_micro_usd::text as cost,e.ai_run_id as ai,e.charged_micro_usd::text as charged
       from app.candidate_compensation_estimates e
       join app.autonomous_sourcing_cycles c on c.id=e.autonomous_cycle_id where e.id=$1::uuid`,
    [estimate.id],
  );
  assert.deepEqual(uncharged.rows[0], {
    status: "queued",
    cost: estimate.cost,
    ai: null,
    charged: "0",
  });
  await owner.query(
    "update app.autonomous_sourcing_cycles set status='completed',completed_at=pg_catalog.transaction_timestamp() where id=$1::uuid",
    [estimate.cycle],
  );
  await owner.query("commit");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.equal(typeof pid.rows[0]?.pid, "number");
  const secondPid = pid.rows[0]!.pid;
  await first.query("begin");
  await first.query("set local role provena_worker");
  const claimed = await first.query<{
    value: { outcome: string; claimToken: string };
  }>("select private.claim_candidate_compensation($1::uuid) as value", [
    estimate.id,
  ]);
  assert.equal(claimed.rows[0]?.value.outcome, "claimed");
  const claimToken = claimed.rows[0]?.value.claimToken;
  assert.equal(typeof claimToken, "string");
  await second.query("set role provena_worker");
  const contender = second.query<{ value: { outcome: string } }>(
    "select private.claim_candidate_compensation($1::uuid) as value",
    [estimate.id],
  );
  void contender.catch(() => undefined);
  await blocked(owner, secondPid);
  await first.query("commit");
  assert.equal((await contender).rows[0]?.value.outcome, "busy");
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const charge = await owner.query<{
    charged: string;
    cost: string;
    runs: string;
  }>(
    `select e.charged_micro_usd::text as charged,c.cost_micro_usd::text as cost,
       (select count(*)::text from app.ai_runs a where a.id=e.ai_run_id) as runs
     from app.candidate_compensation_estimates e
     join app.autonomous_sourcing_cycles c on c.id=e.autonomous_cycle_id where e.id=$1::uuid`,
    [estimate.id],
  );
  await owner.query("commit");
  assert.equal(charge.rows[0]?.charged, "200000");
  assert.equal(BigInt(charge.rows[0]!.cost), BigInt(estimate.cost) + 200000n);
  assert.equal(charge.rows[0]?.runs, "1");

  await first.query("begin");
  await first.query("set local role provena_migrator");
  await first.query(
    `update app.person_profile_snapshots set profile_json='{"redacted":true}'::jsonb,
       profile_redacted_at=pg_catalog.transaction_timestamp() where id=$1::uuid`,
    [result.snapshotId],
  );
  const late = second.query<{ outcome: string }>(
    `select private.settle_candidate_compensation($1::uuid,$2::uuid,null,
       'provider_unavailable',0,0,null,'unknown') as outcome`,
    [estimate.id, claimToken],
  );
  void late.catch(() => undefined);
  await blocked(owner, secondPid);
  await first.query("commit");
  assert.equal((await late).rows[0]?.outcome, "stale");
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  const final = await owner.query<{
    status: string;
    absent: boolean;
    ai_status: string;
    charged: string;
  }>(
    `select e.status,e.estimate_json is null as absent,a.status::text as ai_status,
       e.charged_micro_usd::text as charged
     from app.candidate_compensation_estimates e join app.ai_runs a on a.id=e.ai_run_id
     where e.id=$1::uuid`,
    [estimate.id],
  );
  await owner.query("commit");
  assert.deepEqual(final.rows[0], {
    status: "redacted",
    absent: true,
    ai_status: "failed",
    charged: "200000",
  });
}

async function main(): Promise<void> {
  if (!parseCandidateCompensationConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const connections = ["owner", "first", "second"].map(
    (name) =>
      new Client({
        application_name: `provena_compensation_${name}`,
        connectionString: resolveLocalDatabaseConnectionUrl(),
        connectionTimeoutMillis: 10_000,
        query_timeout: 15_000,
      }),
  );
  const [owner, first, second] = connections;
  assert.ok(owner && first && second);
  try {
    await Promise.all(connections.map((connection) => connection.connect()));
    await verifyCandidateCompensationConcurrency(owner, first, second);
    console.log("Candidate compensation concurrency passed.");
  } finally {
    for (const connection of connections) {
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
    console.error("Candidate compensation concurrency failed.");
    process.exitCode = 1;
  });
}
