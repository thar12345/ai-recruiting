import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import type { Client } from "pg";

export async function benchmarkFootprint(owner: Client) {
  const result = await owner.query<{
    jobs: number;
    outbox: number;
    attempts: number;
    campaigns: number;
    messages: number;
  }>(
    `select (select count(*)::int from app.job_runs) as jobs,(select count(*)::int from app.outbox_events) as outbox,(select count(*)::int from app.sourcing_provider_attempts) as attempts,(select count(*)::int from app.provider_campaigns) as campaigns,(select count(*)::int from app.messages) as messages`,
  );
  return result.rows[0]!;
}
export async function benchmarkDatabaseCounters(owner: Client) {
  const result = await owner.query<{
    calls: string;
    sqlMs: number;
    tempBytes: string;
  }>(
    `select coalesce(sum(calls),0)::text as calls,coalesce(sum(total_exec_time),0)::float8 as "sqlMs",coalesce(sum(temp_blks_written)*current_setting('block_size')::bigint,0)::text as "tempBytes" from extensions.pg_stat_statements where userid=(select oid from pg_roles where rolname='provena_web_login')`,
  );
  return result.rows[0]!;
}
const planKeys = new Set([
  "Node Type",
  "Actual Startup Time",
  "Actual Total Time",
  "Actual Rows",
  "Actual Loops",
  "Shared Hit Blocks",
  "Shared Read Blocks",
  "Temp Read Blocks",
  "Temp Written Blocks",
  "Planning Time",
  "Execution Time",
]);
function safePlan(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safePlan);
  if (typeof value !== "object" || value === null) return null;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      key === "Plan" || key === "Plans"
        ? [[key, safePlan(item)]]
        : planKeys.has(key) &&
            (typeof item === "number" ||
              (key === "Node Type" && typeof item === "string"))
          ? [[key, item]]
          : [],
    ),
  );
}
const percentile = (values: number[], p: number) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]!;

/** Direct component measurements explain opaque protected-function totals. */
export async function benchmarkSqlComponents(
  owner: Client,
  actor: { memberId: string; authUserId: string },
  fixture: { roleId: string; runId: string; size: number },
) {
  const version = (
    await owner.query<{ id: string }>(
      "select strategy_version_id as id from app.sourcing_runs where id=$1::uuid",
      [fixture.runId],
    )
  ).rows[0]!.id;
  await owner.query("select private.validate_strategy_v2_version($1::uuid)", [
    version,
  ]);
  const actorArgs = [actor.memberId, actor.authUserId, fixture.roleId];
  const queries = [
    {
      name: "results",
      sql: "select private.load_sourcing_run_results_page($1::uuid,$2::uuid,$3::uuid,$4::uuid,1,'fit') as result",
      values: [...actorArgs, fixture.runId],
    },
    {
      name: "readiness",
      sql: "select private.load_strategy_execution_readiness($1::uuid,$2::uuid,$3::uuid) as result",
      values: actorArgs,
    },
    {
      name: "preparation",
      sql: "select private.load_sourcing_run_preparation($1::uuid,$2::uuid,$3::uuid) as result",
      values: actorArgs,
    },
    {
      name: "capability_context",
      sql: "select private.current_strategy_capability_context(now()) as result",
      values: [],
    },
    {
      name: "indexed_checks",
      sql: "select private.load_strategy_indexed_checks($1::uuid) as result",
      values: [version],
    },
    {
      name: "feedback_readiness",
      sql: "select private.sourcing_feedback_readiness($1::uuid,$2::uuid) as result",
      values: [fixture.roleId, version],
    },
    {
      name: "supported_content_validation",
      sql: "select private.strategy_supported_content_is_valid(v.filters_json,private.strategy_criteria_json_from_rows(v.id),v.filters_schema_version,v.criteria_schema_version,v.mapping_contract_id) as result from app.strategy_versions v where v.id=$1::uuid",
      values: [version],
    },
    {
      name: "grounding_validation",
      sql: "select private.strategy_grounding_v1_is_valid(private.strategy_grounding_json_from_rows(v.id),v.filters_json,private.strategy_criteria_json_from_rows(v.id)) as result from app.strategy_versions v where v.id=$1::uuid",
      values: [version],
    },
    {
      name: "v3_to_v2_translation",
      sql: "select private.strategy_filters_v3_as_v2(filters_json) as result from app.strategy_versions where id=$1::uuid",
      values: [version],
    },
    {
      name: "v2_to_v1_translation",
      sql: "select private.strategy_filters_v2_as_v1(private.strategy_filters_v3_as_v2(filters_json)) as result from app.strategy_versions where id=$1::uuid",
      values: [version],
    },
    {
      name: "criteria_projection",
      sql: "select private.strategy_criteria_json_from_rows($1::uuid) as result",
      values: [version],
    },
    {
      name: "grounding_projection",
      sql: "select private.strategy_grounding_json_from_rows($1::uuid) as result",
      values: [version],
    },
    {
      name: "snapshot_validator",
      sql: "select private.strategy_v2_snapshot_is_supported($1::uuid) as result",
      values: [version],
    },
    {
      name: "strategy_snapshot",
      sql: "select private.sourcing_strategy_snapshot($1::uuid,true) as result",
      values: [fixture.roleId],
    },
  ];
  const output = [];
  for (const query of queries) {
    const elapsedMs: number[] = [];
    let bytes = 0;
    for (let ordinal = -2; ordinal < 30; ordinal += 1) {
      const start = performance.now();
      const result = await owner.query(query.sql, query.values);
      const elapsed = performance.now() - start;
      if (
        [
          "snapshot_validator",
          "supported_content_validation",
          "grounding_validation",
        ].includes(query.name) &&
        result.rows[0]?.result !== true
      )
        throw new Error("Synthetic benchmark Strategy validation failed.");
      if (
        query.name === "readiness" &&
        result.rows[0]?.result?.outcome !== "ready"
      )
        throw new Error("Synthetic benchmark readiness unavailable.");
      if (
        query.name === "preparation" &&
        result.rows[0]?.result?.outcome !== "ready"
      )
        throw new Error("Synthetic benchmark preparation unavailable.");
      if (
        query.name === "results" &&
        result.rows[0]?.result?.outcome !== "ready"
      )
        throw new Error("Synthetic benchmark results unavailable.");
      if (ordinal >= 0) elapsedMs.push(elapsed);
      bytes = Buffer.byteLength(JSON.stringify(result.rows));
    }
    const explained = await owner.query(
      `explain (analyze,buffers,format json) ${query.sql}`,
      query.values,
    );
    output.push({
      component: query.name,
      size: fixture.size,
      count: elapsedMs.length,
      p50Ms: percentile(elapsedMs, 0.5),
      p95Ms: percentile(elapsedMs, 0.95),
      maxMs: Math.max(...elapsedMs),
      jsonBytes: bytes,
      elapsedMs,
      plan: safePlan(explained.rows[0]?.["QUERY PLAN"]),
    });
  }
  return output;
}

export async function retainResultsSqlOracle(owner: Client): Promise<void> {
  const oracle = await owner.query<{ definition: string }>(
    "select pg_get_functiondef('private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure) as definition",
  );
  writeFileSync(
    "test-results/sourcing-evidence/results-query-oracle.sql",
    oracle.rows[0]!.definition,
  );
}

export async function benchmarkProjection(
  owner: Client,
  actor: { memberId: string; authUserId: string },
  fixture: { roleId: string; runId: string; size: number },
  page = 1,
  sort = "fit",
) {
  const value = (
    await owner.query(
      "select private.load_sourcing_run_results_page($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) as result",
      [
        actor.memberId,
        actor.authUserId,
        fixture.roleId,
        fixture.runId,
        page,
        sort,
      ],
    )
  ).rows[0]?.result;
  const projection = value?.page;
  if (
    value?.outcome !== "ready" ||
    projection?.run?.id !== fixture.runId ||
    projection?.role?.id !== fixture.roleId ||
    projection?.page?.totalRows !== fixture.size ||
    projection?.page?.number !== page ||
    projection?.sort !== sort ||
    projection?.rows?.length !==
      Math.min(50, Math.max(0, fixture.size - (page - 1) * 50))
  )
    throw new Error(
      "Frozen benchmark projection identity/cardinality precondition failed.",
    );
  return {
    runNumber: projection.run.runNumber,
    page: projection.page,
    rows: projection.rows.length,
    summary: projection.summary,
  };
}

export async function benchmarkNestedPlans(
  _owner: Client,
  actor: { memberId: string; authUserId: string },
  fixture: { roleId: string; runId: string },
  reader: "candidate" | "oracle" = "candidate",
) {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "../../scripts/performance/nested-sourcing-plan.mts",
      actor.memberId,
      actor.authUserId,
      fixture.roleId,
      fixture.runId,
      reader,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error("Local nested plan capture failed.");
  return JSON.parse(result.stdout) as unknown[];
}
