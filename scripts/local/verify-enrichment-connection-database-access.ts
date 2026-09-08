import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { projectEnrichmentDiscoveryObservation } from "../../packages/application/src/enrichment-discovery-observation.ts";
import { createDatabase } from "../../packages/database/src/client.ts";
import { createEnrichmentDiscoveryProbeRepository } from "../../packages/database/src/enrichment-connection-repository.ts";
import type { EnrichmentQueryExecutor } from "../../packages/database/src/enrichment-repository-values.ts";
import { cleanUpWithoutOutranking } from "./cleanup-diagnostics.ts";

const requestFreshnessMs = 30_000;
const expiryQueryTimeoutMs = requestFreshnessMs + 15_000;

function client(url: string, name: string, queryTimeoutMs = 15_000) {
  return new Client({
    connectionString: url,
    application_name: name,
    connectionTimeoutMillis: 10_000,
    query_timeout: queryTimeoutMs,
  });
}
function execute(client: Client): EnrichmentQueryExecutor {
  return async (parts, ...values) =>
    (
      await client.query(
        parts.reduce(
          (sql, part, index) => sql + (index === 0 ? "" : `$${index}`) + part,
          "",
        ),
        [...values],
      )
    ).rows;
}
async function blocked(
  inspector: Client,
  waiter: number,
  blocker: number,
  deadline?: number,
) {
  for (
    let n = 0;
    deadline === undefined ? n < 200 : performance.now() < deadline;
    n++
  ) {
    if (
      (
        await inspector.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, waiter],
        )
      ).rows[0]?.blocked
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Synthetic discovery did not reach its connection lock.");
}
const observedSuccess = {
  outcome: "available",
  value: {
    personalEmailGranted: true,
    personalEmailStatusGranted: true,
    effectiveRateLimitRpm: null,
    tokenLimitRpm: null,
    creditsRemaining: null,
  },
  receipts: [
    {
      endpoint: "permissions",
      httpStatus: 200,
      metadata: {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      },
    },
    {
      endpoint: "credits",
      httpStatus: 200,
      metadata: {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      },
    },
  ],
};

/** Existing checked loopback foundation supplies all URLs; no CLI, env read or network adapter. */
export async function verifyEnrichmentConnectionDatabaseAccess(
  ownerUrl: string,
  webUrl: string,
  workerUrl: string,
): Promise<void> {
  const owner = client(ownerUrl, "provena_crust_probe_owner");
  const first = client(workerUrl, "provena_crust_probe_first");
  const second = client(workerUrl, "provena_crust_probe_second");
  const expiry = client(
    workerUrl,
    "provena_crust_probe_expiry",
    expiryQueryTimeoutMs,
  );
  const inspector = client(ownerUrl, "provena_crust_probe_inspector");
  const database = createDatabase(workerUrl, { runtime: "worker" });
  const web = createDatabase(webUrl, { runtime: "web" });
  const connectionId = randomUUID();
  const authId = randomUUID();
  const memberId = randomUUID();
  const correlationId = randomUUID();
  const pending: Promise<unknown>[] = [];
  let scenario = "initialize";
  let failureInFlight = false;
  try {
    const connected = await Promise.allSettled([
      owner.connect(),
      first.connect(),
      second.connect(),
      expiry.connect(),
      inspector.connect(),
    ]);
    assert(connected.every((value) => value.status === "fulfilled"));
    await owner.query("set role provena_migrator");
    assert.equal(
      (
        await owner.query<{ count: number }>(
          "select count(*)::integer as count from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'",
        )
      ).rows[0]?.count,
      0,
    );
    await owner.query("reset role");
    await owner.query("insert into auth.users(id) values($1::uuid)", [authId]);
    await owner.query("set role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1::uuid,$2::uuid,$3,'Synthetic Crust CPL')",
      [memberId, authId, `crust-${memberId}@example.test`],
    );
    await owner.query(
      "insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json) values($1::uuid,'crust','global','global','Synthetic Crust','pending','{\"webhookSubscriptions\":{\"keep\":true}}','{\"keep\":true}')",
      [connectionId],
    );
    const ownerPid = (
      await owner.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    const firstPid = (
      await first.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    assert.equal(typeof ownerPid, "number");
    assert.equal(typeof firstPid, "number");
    const firstPort = createEnrichmentDiscoveryProbeRepository(execute(first));
    const secondPort = createEnrichmentDiscoveryProbeRepository(
      execute(second),
    );
    const now = async () => {
      const at = (
        await owner.query<{ at: string }>(
          "select private.enrichment_timestamp(clock_timestamp()) as at",
        )
      ).rows[0]?.at;
      assert.equal(typeof at, "string");
      return at!;
    };
    scenario = "concurrent shared reservation";
    const requestedAt = await now();
    const reservations = await Promise.all([
      firstPort.reserveEnrichmentDiscoveryProbe({
        probeToken: randomUUID(),
        correlationId,
        requestedAt,
      }),
      secondPort.reserveEnrichmentDiscoveryProbe({
        probeToken: randomUUID(),
        correlationId,
        requestedAt,
      }),
    ]);
    const admitted = reservations.filter(
      (result) => result.outcome === "admitted",
    );
    assert.equal(admitted.length, 1);
    const lease = admitted[0]?.lease;
    assert(lease);
    assert.equal(
      reservations.filter(
        (result) => result.outcome === "stale" || result.outcome === "waiting",
      ).length,
      1,
    );
    scenario = "shared observation projection";
    const observation = projectEnrichmentDiscoveryObservation(
      observedSuccess,
      lease.startedAt,
    );
    assert(observation);
    const settlement = {
      connectionId,
      probeToken: lease.probeToken,
      correlationId,
      observation,
    };
    scenario = "shared settlement replay";
    assert.deepEqual(
      await database.settleEnrichmentDiscoveryProbe(settlement),
      { outcome: "recorded" },
    );
    assert.deepEqual(
      await database.settleEnrichmentDiscoveryProbe(settlement),
      { outcome: "recorded" },
    );
    scenario = "shared capability summary";
    const summary = await web.loadEnrichmentConnectionSummary({
      actorMemberId: memberId,
      actorAuthUserId: authId,
    });
    scenario = "shared capability summary health";
    assert.equal(summary?.health?.status, "connected");
    scenario = "shared capability summary credits";
    assert.deepEqual(summary?.credits, {
      outcome: "available",
      remaining: null,
    });
    // M7 supplied this reader. An empty ledger is complete zeroes, not an absent
    // figure: nothing here is unknown, so nothing is reported as unavailable.
    scenario = "shared capability summary figures";
    assert.equal(summary?.figures.outcome, "available");
    scenario = "shared capability summary attempt count";
    assert.equal(
      summary?.figures.outcome === "available"
        ? summary.figures.operands.counts.attemptCount
        : undefined,
      0,
    );
    scenario = "shared discovery audit";
    assert.equal(
      (
        await owner.query<{ count: number }>(
          "select count(*)::integer as count from app.audit_events where resource_id=$1::uuid and action='enrichment.discovery_observed'",
          [connectionId],
        )
      ).rows[0]?.count,
      1,
    );
    scenario = "shared config ownership";
    assert.equal(
      (
        await owner.query<{ kept: boolean }>(
          "select config_json->'webhookSubscriptions'='{\"keep\":true}'::jsonb and capabilities_json='{\"keep\":true}'::jsonb as kept from app.provider_connections where id=$1::uuid",
          [connectionId],
        )
      ).rows[0]?.kept,
      true,
    );

    scenario = "billing serializes against healthy replay";
    await owner.query("begin");
    await owner.query(
      "select id from app.provider_connections where id=$1::uuid for no key update",
      [connectionId],
    );
    const healthy = firstPort.settleEnrichmentDiscoveryProbe(settlement);
    pending.push(healthy);
    void healthy.catch(() => undefined);
    await blocked(inspector, firstPid!, ownerPid!);
    // Invoke the actual protected M5 latch while this session owns the row.
    const billed = await owner.query<{ result: { outcome: string } }>(
      "select private.latch_enrichment_discovery_billing($1::uuid,$2::uuid,'credits',1.25) as result",
      [connectionId, correlationId],
    );
    assert.equal(billed.rows[0]?.result.outcome, "latched");
    await owner.query("commit");
    assert.deepEqual(await healthy, { outcome: "billing_stopped" });
    assert.deepEqual(
      await database.reserveEnrichmentDiscoveryProbe({
        probeToken: randomUUID(),
        correlationId,
        requestedAt: await now(),
      }),
      { outcome: "refused", errorCode: "provider_discovery_billed" },
    );
    assert.equal(
      (
        await owner.query<{ clear: boolean }>(
          "select not(config_json ? 'contactEnrichmentAdmissionV1') as clear from app.provider_connections where id=$1::uuid",
          [connectionId],
        )
      ).rows[0]?.clear,
      true,
    );

    scenario = "late billing preserves revoked row";
    await owner.query("begin");
    await owner.query(
      "select id from app.provider_connections where id=$1::uuid for no key update",
      [connectionId],
    );
    const late = firstPort.latchEnrichmentDiscoveryBilling({
      connectionId,
      correlationId,
      discoveryStage: "permissions",
      creditsUsed: 2,
    });
    pending.push(late);
    void late.catch(() => undefined);
    await blocked(inspector, firstPid!, ownerPid!);
    await owner.query(
      "update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=$1::uuid",
      [connectionId],
    );
    const before = (
      await owner.query<{ row: unknown }>(
        "select to_jsonb(c) as row from app.provider_connections c where id=$1::uuid",
        [connectionId],
      )
    ).rows[0]?.row;
    await owner.query("commit");
    assert.deepEqual(await late, { outcome: "revoked" });
    assert.deepEqual(
      (
        await owner.query<{ row: unknown }>(
          "select to_jsonb(c) as row from app.provider_connections c where id=$1::uuid",
          [connectionId],
        )
      ).rows[0]?.row,
      before,
    );
    assert.equal(
      (
        await owner.query<{ count: number }>(
          "select count(*)::integer as count from app.audit_events where resource_id=$1::uuid and action='enrichment.discovery_billed_after_revocation'",
          [connectionId],
        )
      ).rows[0]?.count,
      1,
    );

    scenario = "request expires while waiting for connection";
    const expiryPid = (
      await expiry.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    assert.equal(typeof expiryPid, "number");
    const expiryPort = createEnrichmentDiscoveryProbeRepository(
      execute(expiry),
    );
    await owner.query(
      "update app.provider_connections set status='pending',revoked_at=null,last_error_code=null,config_json='{}' where id=$1::uuid",
      [connectionId],
    );
    await owner.query("begin");
    await owner.query(
      "select id from app.provider_connections where id=$1::uuid for no key update",
      [connectionId],
    );
    // Exercise the actual thirty-second policy window. Backdating by twenty-
    // eight seconds leaves only two seconds for CI to dispatch the query and
    // can turn this lock-expiry scenario into an already-stale request.
    const started = performance.now();
    const oldRequest = await now();
    const old = expiryPort.reserveEnrichmentDiscoveryProbe({
      probeToken: randomUUID(),
      correlationId,
      requestedAt: oldRequest,
    });
    pending.push(old);
    void old.catch(() => undefined);
    await blocked(
      inspector,
      expiryPid!,
      ownerPid!,
      started + requestFreshnessMs,
    );
    assert.equal(
      (
        await inspector.query<{ fresh: boolean }>(
          "select query_start <= $2::timestamptz + interval '30 seconds' and clock_timestamp() <= $2::timestamptz + interval '30 seconds' as fresh from pg_catalog.pg_stat_activity where pid=$1::integer",
          [expiryPid, oldRequest],
        )
      ).rows[0]?.fresh,
      true,
      "the worker query reached its lock while its requestedAt was still fresh",
    );
    let expired = false;
    while (performance.now() < started + expiryQueryTimeoutMs) {
      expired =
        (
          await owner.query<{ expired: boolean }>(
            "select date_trunc('milliseconds',clock_timestamp()) > $1::timestamptz + interval '30 seconds' as expired",
            [oldRequest],
          )
        ).rows[0]?.expired === true;
      if (expired) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(
      expired,
      true,
      "the request expired while blocked on the connection",
    );
    await owner.query("commit");
    assert.deepEqual(await old, { outcome: "stale" });
    assert.equal(
      (
        await owner.query<{ clear: boolean }>(
          "select not(config_json ? 'contactEnrichmentDiscoveryV1') as clear from app.provider_connections where id=$1::uuid",
          [connectionId],
        )
      ).rows[0]?.clear,
      true,
    );
  } catch (caught) {
    // Keep the real error reachable. The fixed message is what the lane asserts
    // on; the cause is what tells a reader which driver error produced it, and
    // discarding it here is why a failure could name a scenario and nothing else.
    failureInFlight = true;
    console.error(`Synthetic enrichment connection scenario: ${scenario}.`);
    throw new Error(
      `Synthetic enrichment connection verification failed: ${scenario}.`,
      { cause: caught },
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await Promise.allSettled(pending);
    await Promise.allSettled([
      database.close(),
      web.close(),
      first.end(),
      second.end(),
      expiry.end(),
      inspector.end(),
    ]);
    await cleanUpWithoutOutranking(
      async () => {
        try {
          await owner.query("reset role");
          await owner.query("begin");
          // Only this checked local fixture's random IDs: production audit
          // evidence is immutable, so match the M4 foundation cleanup.
          await owner.query("set local session_replication_role = replica");
          await owner.query("set local role provena_migrator");
          await owner.query(
            "delete from app.audit_events where resource_type='provider_connection' and resource_id=$1::uuid",
            [connectionId],
          );
          await owner.query(
            "delete from app.provider_connections where id=$1::uuid and provider='crust'",
            [connectionId],
          );
          await owner.query(
            "delete from app.crust_token_rate_gate where singleton",
          );
          await owner.query(
            "delete from app.members where id=$1::uuid and auth_user_id=$2::uuid",
            [memberId, authId],
          );
          await owner.query("reset role");
          await owner.query("delete from auth.users where id=$1::uuid", [
            authId,
          ]);
          await owner.query("commit");
          assert.equal(
            (
              await owner.query<{ empty: boolean }>(
                "select not exists(select 1 from auth.users where id=$1::uuid) as empty",
                [authId],
              )
            ).rows[0]?.empty,
            true,
          );
          await owner.query("set role provena_migrator");
          assert.equal(
            (
              await owner.query<{ empty: boolean }>(
                "select not exists(select 1 from app.provider_connections where id=$1::uuid) and not exists(select 1 from app.audit_events where resource_id=$1::uuid) and not exists(select 1 from app.members where id=$2::uuid) as empty",
                [connectionId, memberId],
              )
            ).rows[0]?.empty,
            true,
          );
        } finally {
          await owner.end();
        }
      },
      {
        failureInFlight,
        report: (described) =>
          console.error(
            `Synthetic enrichment connection cleanup failed after ${scenario}: ${described}.`,
          ),
      },
    );
  }
}
